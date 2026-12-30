import { deriveTimezoneFromItinerary } from "@/lib/trip/timezone";
import { NextRequest } from "next/server";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { recordAnonymousGeneration, refundAnonymousGeneration } from "@/lib/anonymous/rate-limit";
import { generateItinerary } from "@/lib/gemini";
import { validateTripParams } from "@/lib/trips/request-validation";
import { DESTINATION_MAX_LENGTH, MAX_TRIP_DAYS, MAX_TRIP_DAYS_MULTI, ROUTE_NAME_MAX_LENGTH } from "@/lib/trips/request-limits";
import { bookingLinksFor } from "@/lib/ai/server-fields";
import { getModelForPurpose } from "@/lib/ai/model-router";
import { GeminiCostMeter } from "@/lib/ai/gemini-cost";
import { isAdmin } from "@/lib/admin";
import { blockedCall, logApiCall } from "@/lib/api-gateway";
import { isProbeSession } from "@/lib/analytics/telemetry-env";
import { incrementUsage } from "@/lib/usage-limits";
import { fetchActivityImages } from "@/lib/images/activity";
import { sanitizeItinerary } from "@/lib/utils/sanitize";
import type { TripCreationParams, GeneratedItinerary } from "@/types";
import { cacheItinerary, adjustItineraryDates } from "@/lib/ai/cache";
import { cachePolicy, mayCachePlan, servableCachedPlan } from "@/lib/ai/cache-policy";
import { generationQuotaReached, readGenerationPreflight } from "@/lib/ai/generation-preflight";
import { readGenerationCaller, tripParamsFromBody, withTypedPlace } from "@/lib/ai/generation-caller";
import { recordAiOutcome } from "@/lib/ai/observability";
import {
  generateMultiCityItinerary,
  validateLegs,
  type CityLeg,
  type TransfersReport,
} from "@/lib/ai/multi-city";
import { generateAnchoredItinerary, validateAnchors } from "@/lib/ai/anchored";
import { knownPlacesFor } from "@/lib/ai/known-places";
import { keepOffClosingDays, keepOffClosingDaysByCity, keepVisitsInHours, whyLeft, type SwapStuck } from "@/lib/ai/closing-days";
import { planChecks } from "@/lib/ai/plan-checks";
import { askForDinners, daysWithoutDinner, placesToEat, withDinners } from "@/lib/ai/dinners";
import { atLocalDinnerHour, eatsEarly } from "@/lib/ai/meal-hours";
import { askForReplacements, leftOut, mealsToReplace, withReplacements } from "@/lib/ai/repeated-meals";
import { askForSights, repeatedSights, sightNames, withSightReplacements } from "@/lib/ai/repeated-sights";
import { askForGapStops, longGaps, withGapsFilled } from "@/lib/ai/long-gaps";
import { atTheSunset, sunStopsLog } from "@/lib/ai/sun-stops";
import { askForLunches, daysWithoutLunch, fullEnds, lunchesLeftTogether, withLunches } from "@/lib/ai/lunches";
import { swapClosedStops } from "@/lib/ai/closed-swaps";
import { withoutLongClosures } from "@/lib/ai/long-closures";
import { stepTimes } from "@/lib/ai/step-times";
import { askedByName, keepMustDos } from "@/lib/ai/must-dos";
import { keepNamesInOneScript } from "@/lib/ai/one-script-names";
import { inPlanCurrency } from "@/lib/ai/plan-currency";
import type { TripAnchor } from "@/types";
import { generationIdOf, generationOwner, keepGeneration } from "@/lib/ai/generation-result";
import { tripSpanDays } from "@/lib/dates/iso-date";
import { fitTravelDays, travelDaysFit, travelHeldLog } from "@/lib/ai/travel-days";
import { isModelOutOfCredit } from "@/lib/ai/model-outage";

// Cache helpers live in lib/ai/cache.ts, shared with the streaming route. See
// that file for the unique-key shape + idempotency guarantees.

export async function POST(request: NextRequest) {
  // Sums every Gemini response this request pays for: a multi-city trip makes
  // one call per city, and a retry is billed like the first attempt.
  const geminiCost = new GeminiCostMeter();
  return geminiCost.run(() => generate(request, geminiCost));
}

async function generate(request: NextRequest, geminiCost: GeminiCostMeter) {
  const startTime = Date.now();
  // When each step after the writing was done (lib/ai/step-times.ts).
  const steps = stepTimes(startTime);
  // The wizard's id for this request: the plan is kept under it, for a
  // browser that loses the answer (lib/ai/generation-result.ts).
  const generationId = generationIdOf(request);
  // A live check's own plan (a tagged probe session) says so in every row it logs, so reads of travellers' plans
  // leave it out.
  const probe = isProbeSession(request.cookies.get("mt_session_id")?.value);
  const log = (row: Parameters<typeof logApiCall>[0]) => logApiCall(probe ? { ...row, metadata: { ...row.metadata, probe: true } } : row);

  try {
    // Who is asking and with what body: an anonymous visitor over a cap, or a
    // body that is not JSON, is refused (lib/ai/generation-caller.ts).
    const caller = await readGenerationCaller(request, generationId);
    if ("refused" in caller) return caller.refused;
    const { supabase, user, isAnonymous, body, access, profilePreferences, userLanguage } = caller;
    console.log(`[AI Generate] User language: ${userLanguage} (anonymous=${isAnonymous})`);

    // A place typed and not picked gets its point from the name it is typed as.
    const { params, point: placePoint } = await withTypedPlace(tripParamsFromBody(body, profilePreferences), body);

    // "Try Different Version": the traveller gets a new plan, not the one on
    // screen (lib/ai/cache-policy).
    const wantsFresh = body.fresh === true;


    // Multi-city: a `destinations` array of >1 leg routes to the per-city
    // PARALLEL generator (lib/ai/multi-city); requests without it take the
    // single-city path below. The client still sends destination/startDate/
    // endDate (combined label + whole-trip range), which usage limits,
    // validation, and logging read.
    let legs: CityLeg[] | null = null;
    if (Array.isArray(body.destinations) && body.destinations.length > 0) {
      legs = (body.destinations as Array<{ city?: unknown; nights?: unknown; country?: unknown }>).map((d) => ({
        city: String(d?.city ?? "").trim(),
        nights: Number(d?.nights),
        ...(typeof d?.country === "string" ? { country: d.country } : {}),
      }));
    }
    const isMultiCity = legs !== null && legs.length > 1;
    if (isMultiCity) {
      try {
        validateLegs(legs!);
      } catch (e) {
        return errors.badRequest(e instanceof Error ? e.message : "Invalid destinations");
      }
    }
    // A route step 1 offered for a place typed as a whole country, taken: the
    // place, for the log (lib/wizard/route-offer.ts).
    const routeFrom =
      isMultiCity && typeof body.routeFrom === "string" ? body.routeFrom.trim().slice(0, DESTINATION_MAX_LENGTH) : "";

    // Anchored trips (docs/CONSTRAINT_PLANNER_PLAN.md): fixed commitments the
    // plan must honour — a wedding, a flight, a night that must end in a
    // specific town. Not combinable with multi-city: the anchored planner
    // derives its own geography from the anchors themselves.
    if (Array.isArray(body.anchors) && body.anchors.length > 0) {
      if (isMultiCity) {
        return errors.badRequest("anchors cannot be combined with multi-city trips yet");
      }
      const anchors = body.anchors as TripAnchor[];
      try {
        validateAnchors(params.startDate, params.endDate, anchors);
      } catch (e) {
        return errors.badRequest(e instanceof Error ? e.message : "Invalid anchors");
      }
      params.anchors = anchors;
    }
    const isAnchored = Boolean(params.anchors && params.anchors.length > 0);

    // Validate input — the whole-trip date ceiling depends on the trip shape:
    // single-city stays at 14 days, multi-city may span up to 21 (per-city
    // parallel generation keeps each leg small).
    // A route's name is its cities joined, so it may be longer too; validateLegs holds each city's.
    const validation = validateTripParams(
      params,
      isMultiCity ? { maxDays: MAX_TRIP_DAYS_MULTI, maxDestination: ROUTE_NAME_MAX_LENGTH } : { maxDays: MAX_TRIP_DAYS }
    );
    if (!validation.valid) {
      return errors.badRequest(validation.error);
    }

    if (!access.allowed) {
      return blockedCall(access, {
        apiName: "gemini",
        endpoint: "/api/ai/generate",
        startTime,
        metadata: { user_id: user?.id ?? "anonymous", ...(probe ? { probe: true } : {}) },
        disabled: "AI generation is currently disabled",
      });
    }

    // Calculate total trip duration (multi-city: the sum of per-city nights,
    // which is authoritative; single-city: derived from the date range).
    const totalDays = isMultiCity
      ? legs!.reduce((sum, l) => sum + l.nights, 0)
      : tripSpanDays(params.startDate, params.endDate);

    const userIsAdmin = user ? isAdmin(user.email) : false;

    // Free users are NOT unlimited: the monthly cap answers 429 once it is used
    // up (anonymous visitors are capped above, by cookie and IP). The cache
    // keys on travel_style, so backpacker and classic trips never share a pool.
    const { usage: usageCheck, cached: cachedItinerary } =
      await readGenerationPreflight(user, params, userLanguage, totalDays);
    if (user && !usageCheck.allowed) {
      return generationQuotaReached(usageCheck);
    }
    const cacheRules = cachePolicy(params, wantsFresh, totalDays);
    const cacheHitPlan = servableCachedPlan(cachedItinerary, cacheRules);

    // Check cross-user cache first for same destination + vibes + budget
    let itinerary: GeneratedItinerary;
    let cacheHit = false;
    // A trip through several cities: how many of its hops took the answered way and time.
    let transfers: TransfersReport | null = null;
    // A trip around fixed plans: how many there are, and the stretches of free days it was written in.
    let fixedPlans: { count: number; stretches: number } | null = null;

    if (isMultiCity) {
      // Multi-city: generate each city independently and in parallel, then
      // merge. Deliberately skips the cross-user cache and
      // incremental generation — those are single-destination optimizations.
      // (Each per-city generation still hits generateItinerary's own dedup.)
      console.log(`[AI Generate] Multi-city generation: ${legs!.length} cities, ${totalDays} days`);
      itinerary = await generateMultiCityItinerary(
        params,
        legs!,
        params.startDate,
        { language: userLanguage },
        (report) => (transfers = report),
        body.homeFromLastCity === true
      );
    } else if (isAnchored) {
      // Anchored: deterministic segmentation around the fixed commitments,
      // one small generation per free gap, one after another, deterministic merge
      // (lib/ai/anchored). MUST come before the cross-user cache branch — a
      // cached generic itinerary would silently ignore the constraints.
      // Also skips incremental generation (segments are
      // small by construction). A fully locked trip makes ZERO model calls.
      console.log(
        `[AI Generate] Anchored generation: ${params.anchors!.length} anchors, ${totalDays} days`
      );
      const anchored = await generateAnchoredItinerary(
        params as TripCreationParams & { anchors: TripAnchor[] },
        { language: userLanguage }
      );
      itinerary = anchored.itinerary;
      fixedPlans = { count: params.anchors!.length, stretches: anchored.layout.segments.length };
      if (anchored.issues.length > 0) {
        console.warn(`[AI Generate] anchored issues: ${anchored.issues.join(" | ")}`);
      }
    } else if (cacheHitPlan) {
      // Cache hit - adjust dates and sanitize (defense-in-depth: treat cached data as untrusted)
      // Booking links for this request's dates, not the cached plan's.
      itinerary = sanitizeItinerary({
        ...adjustItineraryDates(cacheHitPlan, params.startDate, params.endDate),
        booking_links: bookingLinksFor(params),
      });
      cacheHit = true;
      console.log(`[AI Generate] Using cached itinerary for ${params.destination}`);
    } else {
      // Cache miss - generate fresh itinerary
      console.log(`[AI Generate] Cache MISS for ${params.destination}, generating fresh...`);
      // Built first from the places travellers kept here, unless the traveller
      // asked for a plan unlike the last.
      const knownPlaces = wantsFresh ? [] : await knownPlacesFor(params, totalDays, userLanguage);

      itinerary = await generateItinerary(params, { language: userLanguage, knownPlaces });

      // Backpacker results have their own cache pool.
      if (mayCachePlan(itinerary, cachedItinerary, cacheRules)) {
        await cacheItinerary(
          supabase,
          params.destination,
          params.vibes,
          params.budgetTier,
          userLanguage,
          itinerary,
          params.travelStyle ?? "classic",
        );
      }
    }

    steps.done("model");
    // A must-do the plan holds nowhere gets one short question, and goes in
    // where it fits (lib/ai/must-dos.ts).
    const mustDosIn = await keepMustDos(itinerary, params.destination, params.mustDos, userLanguage);
    itinerary = mustDosIn.itinerary;
    steps.done("must_dos");
    // A name with two writing systems in one word ("Green波 Restaurant") gets
    // its usual name (lib/ai/one-script-names.ts).
    const namesIn = await keepNamesInOneScript(itinerary, params.destination, userLanguage);
    itinerary = namesIn.itinerary;
    steps.done("names");

    // No stop at a place shut for the whole trip (lib/ai/long-closures.ts), a
    // cached plan's or a must-do's included.
    itinerary = withoutLongClosures(itinerary, params).itinerary;

    // No stop on a day it's shut (lib/ai/closing-days.ts), and one shut on every
    // date it could go to swapped for an open place (lib/ai/closed-swaps.ts). A
    // multi-city trip settles each city's own days, its route kept; an anchored
    // trip keeps its order: its commitments fix the days. A must-do keeps a day
    // it is open before a sight nobody asked for does.
    const named = askedByName(params.mustDos);
    // A full day left without lunch gets one after a visit of it
    // (lib/ai/lunches.ts), asked for meanwhile and put in before the hours
    // step below sees the day's times.
    const lunchesWanted = daysWithoutLunch(itinerary.days, params.destination, fullEnds(params));
    const lunchOptions = {
      budgetTier: params.budgetTier,
      diets: profilePreferences.dietaryPreferences,
      language: userLanguage,
      taken: placesToEat(itinerary.days),
    };
    const lunchesAsked = askForLunches(lunchesWanted, lunchOptions);
    // When a question about a place shut on every date was asked and answered (steps_ms): the plan waits on it. Each
    // city of a route asks its own, all at once, and the last answer is the one the plan waited on.
    const swapIn =
      (city: string): SwapStuck =>
      (days, stuck) => {
        steps.done("swaps_asked");
        return steps.answered("swaps", swapClosedStops(city, days, stuck, userLanguage));
      };
    const closing = isMultiCity
      ? await keepOffClosingDaysByCity(
          itinerary,
          params.destination,
          undefined,
          undefined,
          swapIn,
          undefined,
          named,
          undefined,
          // The day they arrive or leave keeps its date, and its stops their hours there.
          params
        )
      : !isAnchored
        ? await keepOffClosingDays(
            itinerary,
            params.destination,
            undefined,
            undefined,
            swapIn(params.destination),
            undefined,
            named,
            undefined,
            params
          )
        : null;
    if (closing) itinerary = closing.itinerary;
    steps.done("closing_days");
    // The days can have moved: a first or last day, planned without lunch, now
    // in the middle of the trip. Its lunch is asked for now; nothing is asked
    // when none moved.
    const movedLunchesWanted = daysWithoutLunch(itinerary.days, params.destination, fullEnds(params)).filter(
      (day) => !lunchesWanted.some((asked) => asked.after === day.after)
    );
    const movedLunchesAsked = askForLunches(movedLunchesWanted, lunchOptions);
    const lunches = withLunches(itinerary.days, lunchesWanted, (await lunchesAsked).answer);
    const movedLunches = withLunches(lunches.days, movedLunchesWanted, (await movedLunchesAsked).answer);
    const lunchesLeft = lunchesLeftTogether(lunches.left, movedLunches.left);
    itinerary = { ...itinerary, days: movedLunches.days };
    steps.done("lunches");

    // Each visit to a place of known hours inside them (lib/ai/visit-hours.ts):
    // visits trade slots within their own day, and one its day can't fit moves
    // to another day of its city, never on a trip kept around a fixed plan.
    const inHours = keepVisitsInHours(itinerary.days, params.destination, closing?.shut ?? null, undefined, params);
    itinerary = { ...itinerary, days: inHours.days };

    // A full day the plan left without dinner gets one (lib/ai/dinners.ts), a
    // restaurant named again on a later day gets another, and so does a meal
    // priced past the trip's budget unless the traveller asked for fine dining,
    // named the place, or it is the special trip's evening (lib/ai/repeated-meals.ts),
    // and a sight visited again on another day another of its kind
    // (lib/ai/repeated-sights.ts): all asked at once, the dinners put in first.
    // Every price is in US dollars first, so each meal is read against the budget
    // (lib/ai/plan-currency.ts); the conversion below takes what comes in later.
    await inPlanCurrency(itinerary);
    steps.done("currency");
    const dinnersWanted = daysWithoutDinner(itinerary.days, params.destination, eatsEarly(params));
    const { repeats: repeatsWanted, priced: pricedWanted } = mealsToReplace(itinerary.days, params.destination, {
      budgetTier: params.budgetTier,
      requirements: params.requirements,
      keep: { dates: params.occasion ? [params.occasion.date] : [], asked: named },
    });
    const mealsWanted = [...repeatsWanted, ...pricedWanted];
    const sightsWanted = repeatedSights(itinerary.days, params.destination, named);
    const mealOptions = {
      budgetTier: params.budgetTier,
      diets: profilePreferences.dietaryPreferences,
      language: userLanguage,
      taken: placesToEat(itinerary.days),
    };
    // A full day below its pace with three hours free gets a place near the stop before them (lib/ai/long-gaps.ts),
    // asked with the others and put in once the day's dinner has its hour; found on the days with their dinners to come.
    const gapsWanted = longGaps(itinerary.days, params.destination, params.pace, {
      dinners: dinnersWanted,
      early: eatsEarly(params),
    });
    // Each answer's time is noted as it comes: the last is the one the plan waited on.
    const [dinnersAsked, repeatsAsked, sightsAsked, gapsAsked] = await Promise.all([
      steps.answered("dinners", askForDinners(dinnersWanted, mealOptions)),
      steps.answered("repeats", askForReplacements(mealsWanted, mealOptions)),
      steps.answered("sights", askForSights(sightsWanted, { language: userLanguage, taken: sightNames(itinerary.days) })),
      steps.answered("gaps", askForGapStops(gapsWanted, { language: userLanguage, taken: sightNames(itinerary.days) })),
    ]);
    const dinners = withDinners(itinerary.days, dinnersWanted, dinnersAsked.answer);
    itinerary = { ...itinerary, days: dinners.days };
    const repeats = withReplacements(itinerary.days, mealsWanted, repeatsAsked.answer);
    itinerary = { ...itinerary, days: repeats.days };
    const sights = withSightReplacements(itinerary.days, sightsWanted, sightsAsked.answer);
    itinerary = { ...itinerary, days: sights.days };
    // The plan's own last dinner of a day at the local hour (lib/ai/meal-hours.ts): 19:30 in Cádiz is 20:30.
    const atHour = atLocalDinnerHour(itinerary.days, eatsEarly(params));
    itinerary = { ...itinerary, days: atHour.days };
    const gaps = withGapsFilled(itinerary.days, gapsWanted, gapsAsked.answer);
    itinerary = { ...itinerary, days: gaps.days };
    // A stop the plan put in for the sunset, at the sunset of its own day and pin (lib/ai/sun-stops.ts), once the
    // day's other stops have their places.
    const sunStops = atTheSunset(itinerary.days, params.destination);
    itinerary = { ...itinerary, days: sunStops.days };

    // Assign activity images server-side (prevents a client race), cached
    // plans included: ZERO Google here. Every activity still gets an image — a
    // Wikimedia photo or a type-relevant stock image — so the pre-save result
    // page is never broken/empty. Real Google photos are resolved only for
    // SAVED trips (most generations never are), when their owner opens them,
    // via /api/trips/[id]/enrich-photos.
    try {
      await fetchActivityImages(itinerary.days, params.destination);
      console.log(`[AI Generate] Activity images assigned for ${itinerary.days.length} days (free only)`);
    } catch (imageError) {
      console.error("[AI Generate] Error fetching activity images:", imageError);
      // Continue without images - not critical
    }
    steps.done("photos");
    // Every price in one currency, a cached or grounded plan included.
    await inPlanCurrency(itinerary);
    steps.done("currency_last");

    // Held to when they arrive and leave (lib/ai/travel-days.ts), after the model's own fit is measured for the log.
    const travelDays = travelDaysFit(itinerary.days, params);
    const travelHeld = fitTravelDays(itinerary.days, params);
    if (travelHeld) itinerary = { ...itinerary, days: travelHeld.days };

    // Sanitize AI-generated content to prevent XSS
    const sanitizedItinerary = sanitizeItinerary(itinerary);

    const generationTime = Date.now() - startTime;
    const generatedDays = sanitizedItinerary.days.length;

    // Cost: the Gemini tokens this request paid for (lib/ai/gemini-cost.ts). A
    // cache hit made no model call.
    const generationCost = cacheHit ? 0 : geminiCost.usd;

    // Log the request using centralized gateway
    await log({
      apiName: "gemini",
      endpoint: "/api/ai/generate",
      status: 200,
      responseTimeMs: generationTime,
      cacheHit,
      costUsd: generationCost,
      exactCost: true,
      metadata: {
        user_id: user?.id ?? "anonymous",
        is_anonymous: isAnonymous,
        destination: params.destination,
        // Where its place came from: picked, a route, or found by the name typed (lib/ai/generation-caller.ts).
        place_point: placePoint,
        vibes: params.vibes,
        duration: totalDays,
        generated_days: generatedDays,
        is_admin: userIsAdmin,
        // "Try Different Version": a regenerate that skipped the cache.
        fresh: wantsFresh,
        // When each step after the writing was done: the step before a long gap is what the plan waited on.
        steps_ms: steps.ms(),
        ...(profilePreferences.dietaryPreferences?.length ? { dietary: profilePreferences.dietaryPreferences } : {}),
        // Must-dos the plan held nowhere, and how many of them went in.
        ...(mustDosIn.missing > 0 ? { must_dos: { missing: mustDosIn.missing, added: mustDosIn.added, ...(mustDosIn.tooFar ? { too_far: mustDosIn.tooFar.length } : {}) } } : {}),
        // When they arrive and leave, and the stops planned before they're there or after they've gone.
        ...(travelDays ? { travel_days: { ...travelDays, ...travelHeldLog(travelHeld) } } : {}),
        // Names with two writing systems in one word, and how many got their usual name.
        ...(namesIn.glued > 0 ? { names: { glued: namesIn.glued, renamed: namesIn.renamed } } : {}),
        // The hops between cities, how many were answered, and how many cards took the answer.
        ...(transfers ? { transfers } : {}),
        // The place typed before the route step 1 offered for it was taken.
        ...(routeFrom ? { route_from: routeFrom } : {}),
        // A trip around fixed plans is a path of its own: what the later steps find on it is read apart.
        ...(fixedPlans ? { fixed_plans: fixedPlans } : {}),
        // Full days the plan left without lunch, and how many got one; after_move: those found only once the
        // closing days had moved the days, as the stream logs them.
        ...(lunchesWanted.length + movedLunchesWanted.length > 0
          ? {
              lunches: {
                missing: lunchesWanted.length + movedLunchesWanted.length,
                added: lunches.added + movedLunches.added,
                ...(movedLunchesWanted.length > 0 ? { after_move: movedLunchesWanted.length } : {}),
                // Why the days still without one have none (lib/ai/lunches.ts LunchLeftOut).
                ...(Object.keys(lunchesLeft).length > 0 ? { left: lunchesLeft } : {}),
              },
            }
          : {}),
        // Visits to places of known hours: how many were outside them, and what was done, as the stream logs them.
        ...(inHours.checked > 0
          ? {
              visit_hours: {
                checked: inHours.checked,
                outside: inHours.outside,
                moved: inHours.moved,
                shortened: inHours.shortened,
                ...(inHours.movedDays > 0 ? { moved_days: inHours.movedDays } : {}),
                ...(inHours.left.length > 0 ? { left: inHours.left.slice(0, 5) } : {}),
              },
            }
          : {}),
        // Full days without dinner and restaurants named again on a later day, and how many got one, as the stream logs them.
        ...(dinnersWanted.length > 0
          ? {
              dinners: {
                missing: dinnersWanted.length,
                added: dinners.added,
                // Why the days still without one have none (lib/ai/dinners.ts DinnerLeftOut).
                ...(Object.keys(dinners.left).length > 0 ? { left: dinners.left } : {}),
              },
            }
          : {}),
        // The plan's own dinners moved to the local hour.
        ...(atHour.moved > 0 ? { dinners_at_hour: atHour.moved } : {}),
        // Restaurants named again on a later day, how many got another, why the rest didn't (RepeatLeftOut).
        ...(repeatsWanted.length > 0
          ? {
              repeated_restaurants: {
                found: repeatsWanted.length,
                replaced: repeats.done.filter((w) => w.why !== "over_budget").length,
                left: leftOut(repeatsWanted, repeats),
              },
            }
          : {}),
        // Meals priced past the trip's budget, how many got another, why the rest didn't.
        ...(pricedWanted.length > 0
          ? {
              over_budget_meals: {
                found: pricedWanted.length,
                replaced: repeats.done.filter((w) => w.why === "over_budget").length,
                left: leftOut(pricedWanted, repeats),
              },
            }
          : {}),
        // Sights visited again on another day, how many got another place, why the rest didn't (SightLeftOut).
        ...(sightsWanted.length > 0
          ? { repeated_sights: { found: sightsWanted.length, replaced: sights.replaced, left: leftOut(sightsWanted, sights) } }
          : {}),
        // Full days below their pace with three hours free, how many got a place,
        // and why the rest didn't (GapLeftOut).
        ...(gapsWanted.length > 0 ? { long_gaps: { found: gapsWanted.length, filled: gaps.filled, left: leftOut(gapsWanted, gaps) } } : {}),
        // Stops for the sunset: how many the sun already set in, how many moved to it, and why the others stayed.
        ...sunStopsLog(sunStops),
        // Stops on a day they're shut before and after the closing step, as the stream logs them.
        ...(closing && closing.asked > 0
          ? {
              closing_days: {
                asked: closing.asked,
                ...(closing.holidays > 0 ? { holidays: closing.holidays } : {}),
                known: closing.known,
                shut_before: closing.shutBefore,
                shut_listed: closing.shutListed,
                ...(closing.seasonal > 0 ? { seasonal: closing.seasonal } : {}),
                shut_after: closing.shutAfter,
                stops_moved: closing.stopsMoved,
                swapped: closing.swapped,
                ...(closing.leftShut.length > 0 ? { left: closing.leftShut.slice(0, 5) } : {}),
                ...whyLeft(closing),
              },
            }
          : {}),
        ...(generationId ? { generation_id: generationId } : {}),
      },
    });

    // Fire-and-forget Sentry breadcrumb for the success rate dashboard.
    // The success-rate denominator needs both successes and failures, and
    // logApiCall above only writes to api_request_logs — Sentry would
    // otherwise only see failures, making the rate calc meaningless.
    void recordAiOutcome({
      endpoint: "generate",
      outcome: "success",
      model: cacheHit ? "cache" : getModelForPurpose("trip-generation"),
      cacheHit,
      durationMs: generationTime,
      userId: user?.id ?? null,
      metadata: {
        destination: params.destination,
        duration_days: totalDays,
        generated_days: generatedDays,
      },
    });

    // Increment usage counters (only for non-cache hits — cache hits cost $0).
    let updatedUsage = usageCheck;
    if (!cacheHit) {
      if (user) {
        // Authenticated path: track usage in the per-user tier counter.
        await incrementUsage(user.id, "aiGenerations", 1);

        updatedUsage = {
          ...usageCheck,
          used: usageCheck.used + 1,
          remaining: Math.max(0, usageCheck.remaining - 1),
        };
      } else {
        // Anonymous path: bump the cookie counter so the visitor can't
        // burn unlimited generations without ever signing up. A try the
        // stream already counted is not counted again.
        await recordAnonymousGeneration(generationId ?? undefined);
      }
    }

    // The save arms read language into trip_meta.locale and timezone (derived
    // server-side from the itinerary coordinates) into trip_meta.timezone.
    // What the closing-day check found, for the plan to say to its reader (a plan of fixed stops isn't checked).
    const checked = closing ? planChecks(closing) : null;
    const finishedItinerary = {
      ...sanitizedItinerary,
      language: userLanguage,
      timezone: deriveTimezoneFromItinerary(sanitizedItinerary.days) ?? undefined,
      ...(checked ? { checked } : {}),
      ...(mustDosIn.tooFar ? { too_far: mustDosIn.tooFar } : {}),
    };
    const meta = {
      generationTimeMs: generationTime,
      model: cacheHit ? "cache" : getModelForPurpose("trip-generation"),
      cached: cacheHit,
      generatedDays,
      totalDays,
      // Cost tracking
      costUsd: generationCost,
    };
    // Kept before answering, so a browser that misses the answer finds it.
    if (generationId) {
      await keepGeneration(generationId, generationOwner(request), { itinerary: finishedItinerary, meta });
    }

    return apiSuccess({
      success: true,
      itinerary: finishedItinerary,
      meta,
      // Usage information for the client
      usage: updatedUsage,
    });
  } catch (error) {
    console.error("[AI Generate] Generation error:", error);

    // A try the stream counted before failing brought no plan, so it costs
    // nothing. Only this response can still change the cookie.
    if (generationId) await refundAnonymousGeneration(generationId).catch(() => {});

    // Log error using centralized gateway. Attempts the model answered before
    // the failure (a retried parse error) were billed all the same.
    await log({
      apiName: "gemini",
      endpoint: "/api/ai/generate",
      status: 500,
      responseTimeMs: Date.now() - startTime,
      cacheHit: false,
      costUsd: geminiCost.usd,
      exactCost: true,
      error: error instanceof Error ? error.message : "Unknown error",
      metadata: generationId ? { generation_id: generationId } : undefined,
    });

    // Capture to Sentry too: console + DB logs alone never alert.
    void recordAiOutcome({
      endpoint: "generate",
      outcome: "failure",
      durationMs: Date.now() - startTime,
      error,
    });

    if (isModelOutOfCredit(error)) return errors.modelOutage();
    return errors.internal("Failed to generate itinerary. Please try again.", "AI Generate");
  }
}
