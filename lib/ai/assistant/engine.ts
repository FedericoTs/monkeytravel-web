/**
 * The assistant's edit engine: answers a question about a plan, or proposes
 * revised days for it, in one model call. It writes nothing; each caller shows
 * the revised days and applies them on the traveller's confirm. Used by the
 * wizard's assistant (app/api/ai/assistant-anon, signed out or in, saved or
 * not) and the trip page's assistant (lib/ai/assistant/trip-edits.ts).
 *
 * One reply may change several days and the trip's length. The normalizer
 * guarantees every revised activity has the fields the views need, so a
 * partial model response never breaks the render.
 */

import {
  GoogleGenerativeAI,
  type GenerateContentResult,
  type GenerationConfig,
} from "@/lib/ai/genai-compat";
import { logCacheMetrics } from "@/lib/ai/cache-metrics";
import { getModelForPurpose, getSiblingModel, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd } from "@/lib/ai/gemini-cost";
import { isLockedActivity } from "@/lib/ai/anchors-core";
import {
  announcedButMissing,
  announcesProposal,
  asksToRemove,
  asksToTakeOut,
  claimsEveryDay,
  claimsItineraryChange,
  claimsLongerTrip,
  handsOverOnSavedTrip,
  isConfirmation,
  statedDayCounts,
  offersChange,
  replyLanguage,
  unshownBudgetClaim,
} from "@/lib/ai/assistant/honesty";
import { inOneCurrency, planCosts, planCurrency } from "@/lib/ai/assistant/plan-costs";
import { dayMentioned } from "@/lib/ai/assistant/day-target";
import { asksForShorterTrip, dropsFirstDate } from "@/lib/ai/assistant/fewer-days";
import { writtenDays } from "@/lib/ai/assistant/written-days";
import { currencyRequested } from "@/lib/ai/assistant/currency-request";
import { placeLabel, readElsewhere, type TripPlace } from "@/lib/ai/assistant/elsewhere";
import { daysAlong, daysSharedOut, lengthAsked, longerRoute, mayTellRoute, orderTold, planRoute, readRoute, type RouteStop } from "@/lib/ai/assistant/route";
import { askForRoute, routeOfferReply } from "@/lib/ai/assistant/route-reading";
import type { ItineraryDay } from "@/types";
import {
  type AssistInput,
  canOfferElsewhere,
  canOfferRoute,
  buildPrompt,
  MAX_DAYS_PER_REPLY,
  tripLengthLine,
  tripSpan,
} from "./edit-prompt";
import { type DayEdit, SHORTEST_STOP_MINUTES, validateEdits, plainText, str, num } from "./edit-validation";
import { sunsetOnEdits } from "./sunset-edits";
import { hoursOnEdits, type HoursOnEdits } from "./hours-edits";
import { dayTripsOnEdits } from "./day-trip-edits";
import type { SunStops } from "@/lib/ai/sun-stops";
import { keepSavedActivities, nameTokens, sameWord, takenOut } from "./saved-activities";
import {
  asksForFreeDay,
  tellsWhereTheyStay,
  CHECK_IN,
  TELLS_TIME,
  asksForMoreDays,
  asksToAdd,
  keepsEverything,
  listedPlaces,
  talksAboutDayCount,
  asksToRegroup,
  asksForDayTrip,
  asksForEveryDay,
  namesSomeDays,
} from "./message-asks";
import { alsoInTheirCity, daysOfCity, keepDayCities, placesAway, withoutPlacesAway, type PlacesAway } from "./city-days";
import { datedTimes, datedTimesLine } from "./dated-times";
import { keepRides } from "./rides";
import { askForDrives } from "./drive-question";
import { askLanguage, asksToDriveTheRoute, driveTheRoute, hopsToDrive } from "./drive-rides";
import { asksAboutGettingAround } from "./getting-around";
import { tellsChildrenComing } from "./children-coming";
import { dropLeftoverMeals } from "./leftover-meals";
import {
  type TravelTime,
  readTravelTimes,
  toldTravelTimes,
  outsideTravelTimes,
  fitTravelTimes,
  minutesOf,
  keepDepartureTime,
  planDeparture,
  withPlanDeparture,
} from "./travel-times";
import { composeReply, withoutFixedPlanClaims, type PlaceOnDay } from "./edit-reply";
import { MAX_TRIP_DAYS_MULTI, maxTripDays } from "./structural";
import { offeredAgain } from "./ideas-rule";
import { askForNames, gluedNames, renamesOf, withNames } from "@/lib/ai/one-script-names";
import { resolveAiLanguage } from "@/lib/ai/language";
import { askForReplacements } from "@/lib/ai/repeated-meals";
import { askForDinners, placesToEat } from "@/lib/ai/dinners";
import { eatsEarly } from "@/lib/ai/meal-hours";
import { askForGapStops, withGapsFilled } from "@/lib/ai/long-gaps";
import { askForSights, sightNames } from "@/lib/ai/repeated-sights";
import { changeSights, withOtherSights, type ChangeSight } from "./change-sights";
import { asksForCheaper, dinnersToAsk, droppedMeals, withMealsBack } from "./kept-meals";
import { gapsOpened } from "./thinned-days";
import { longerTripDinners, withLongerTripDinners } from "./longer-dinners";
import { changeRepeats, withChangeReplacements, type ChangeRepeat, type MealRepeats } from "./change-repeats";
import { leavingDay } from "./leaving-day";
import { wholeChange } from "./whole-change";
import { limitPassed, statedLimit } from "./budget-limit";

const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_API_KEY || "");
/** A change about more days asks for the rest at once, if it can start by now… */
const MORE_DAYS_START_MS = 32_000;
/** …and stops waiting for them here, inside the route's 60 s. */
const MORE_DAYS_DEADLINE_MS = 52_000;
/** A list still short asks once more for its missing places, if it can start by now. */
const FILL_START_MS = 36_000;
/** Tokens the model may think for before answering (see assistTrip). */
const THINKING_BUDGET = 1024;
/** Later than this, a reply that needs correcting stands: the route has 60 s. */
const CORRECTION_DEADLINE_MS = 25_000;
/** The shortest a route may make a trip: two places, a day each. */
const SHORTEST_ROUTE = 2;

export interface AssistResult {
  reply: string;
  /** Every day this reply changes (or adds), in day order. Empty for answers. */
  edits: DayEdit[];
  /** The trip's new total number of days, when the reply adds or removes days. */
  tripLength?: number;
  /** The currency the planner asked prices in; the page switches its preference to it. */
  currency?: string;
  /** Places offered for the whole trip, when the traveller asked to go somewhere else. */
  elsewhere?: TripPlace[];
  /** A new route offered for the whole trip, when the traveller told one. */
  route?: RouteStop[];
  meta: { model: string; costUsd: number; generationTimeMs: number };
  /** The rule the first answer broke and which answer stood, when it got one more try. */
  corrected?: Corrected;
  /** Restaurants the change put on two days, and how many got another (change-repeats.ts); only when it found some. */
  mealRepeats?: MealRepeats;
  /** Sights the change put on two days, and how many got another (change-sights.ts); only when it found some. */
  sightRepeats?: MealRepeats;
  /** A longer trip's days with no dinner asked about, and how many got one (longer-dinners.ts); only when it asked. */
  longerDinners?: { asked: number; added: number };
  /** The changed days' lunches and dinners the model left out unasked, and how many are back (kept-meals.ts). */
  mealsKept?: { dropped: number; back: number };
  /** The free hours the change opened on days it left thinner, and how many got a place (thinned-days.ts); when any. */
  gapsOpened?: { found: number; filled: number };
  /** Stops for the sunset on the changed days, and what became of them (sunset-edits.ts); only when it found some. */
  sunStops?: Pick<SunStops<unknown>, "found" | "onTime" | "moved" | "left">;
  /** Visits to places of known hours on the changed days, and what became of them (hours-edits.ts); only when it checked some. */
  visitHours?: Pick<HoursOnEdits<unknown>, "checked" | "outside" | "moved" | "shortened" | "left">;
  /** Changed days out of town missing a ride there or back, and how many got it (day-trip-edits.ts); when any. */
  dayTrips?: { found: number; added: number };
}

type Outcome = ReturnType<typeof validateEdits> & {
  reply: string;
  moreDays: number[];
  travelTimes: TravelTime[];
  /** Places offered for the whole trip; only with no change prepared. */
  elsewhere: TripPlace[];
  /** A new route offered for the whole trip; only with no change prepared. */
  route: RouteStop[];
};

/** What they ask: the message, and the one a "yes" answers. */
function askedNow(input: AssistInput): string {
  return [input.message, [...(input.history ?? [])].reverse().find((t) => t.role === "user")?.text ?? ""].join("\n");
}

/** The model's JSON, as the reply and checked edits this engine works with. */
function readOutcome(input: AssistInput, obj: Record<string, unknown>, cur: string): Outcome {
  const reply = plainText(str(obj.reply, "").trim());
  // "edits" (current shape) or "edit" (the single-day shape, still accepted).
  const rawEdits = Array.isArray(obj.edits) ? obj.edits : obj.edit && typeof obj.edit === "object" ? [obj.edit] : [];
  const checked = validateEdits(
    input.days,
    { edits: rawEdits, tripLength: obj.trip_length, moreDays: obj.more_days },
    cur,
    // Asked now, or in the message a "yes" answers ("Delete everything?").
    asksForFreeDay(input.message) || asksForFreeDay([...(input.history ?? [])].reverse().find((t) => t.role === "user")?.text ?? ""),
  );
  const told = [input.message, ...(input.history ?? []).slice(-4).filter((t) => t.role === "user").map((t) => t.text)].join("\n");
  const cityEdits = keepDayCities(input.days, keepSavedActivities(input.days, checked.edits, { reply, message: input.message }, input.destination), told);
  const edits = keepDepartureTime(input.days, keepRides(input.days, cityEdits, askedNow(input), { currency: cur, language: input.locale }), input.message);
  // The other days the change concerns, past what one reply holds.
  const length = checked.tripLength ?? input.days.length;
  const done = new Set(edits.map((e) => e.day_number));
  const moreDays = [...new Set((Array.isArray(obj.more_days) ? obj.more_days : []).map((n) => Math.round(num(n, 0))))]
    .filter((n) => n >= 1 && n <= length && !done.has(n))
    .sort((a, b) => a - b);
  const elsewhere =
    canOfferElsewhere(input) && edits.length === 0 && checked.tripLength === undefined
      ? readElsewhere(obj.elsewhere, input.destination)
      : [];
  const route =
    canOfferRoute(input) && edits.length === 0 && checked.tripLength === undefined && elsewhere.length === 0
      ? readRoute(obj.route, input.days.length, planRoute(input.days))
      : [];
  const travelTimes = toldTravelTimes(readTravelTimes(obj.travel_times, length), told, length);
  return { ...checked, edits, reply, moreDays, travelTimes, elsewhere, route };
}

/**
 * The days with these edits made, new days added at the end, for the next
 * part of a change and its costs.
 */
function withEdits(days: ItineraryDay[], edits: DayEdit[]): ItineraryDay[] {
  const byDay = new Map(edits.map((e) => [e.day_number, e]));
  const added = edits
    .filter((e) => e.day_number > days.length)
    .map((e): ItineraryDay => ({ day_number: e.day_number, date: "", theme: e.theme, activities: e.activities, ...(e.city ? { city: e.city } : {}) }));
  return [
    ...days.map((d) => {
      const e = byDay.get(d.day_number);
      return e ? { ...d, theme: e.theme ?? d.theme, activities: e.activities } : d;
    }),
    ...added,
  ];
}

/** Does the edit leave its day as it was (same activities at the same times)? */
function leavesDayAsItWas(days: ItineraryDay[], e: DayEdit): boolean {
  const old = days.find((d) => d.day_number === e.day_number)?.activities ?? [];
  return old.length === e.activities.length && old.every((a, i) => a?.name === e.activities[i].name && a?.start_time === e.activities[i].start_time);
}

/** Does the edit keep its day's activities, whatever their times? */
function keepsDayStops(days: ItineraryDay[], e: DayEdit): boolean {
  const names = (list: Array<{ name?: unknown } | null | undefined>) =>
    list.map((a) => (typeof a?.name === "string" ? a.name.trim().toLowerCase() : "")).sort().join("\n");
  return names(days.find((d) => d.day_number === e.day_number)?.activities ?? []) === names(e.activities);
}

/** What the last ask for a list's missing places says. */
function fillPrompt(missing: string[], keepAll: boolean): string {
  return `CONTINUE: these places from their list aren't in the plan yet: ${missing.join(", ")}. Return in "edits" only the days you add them to, each day in full: add each place once, on the day and at the time it fits best (a restaurant at lunch or dinner), keeping every activity the day already has${keepAll ? "" : " unless it truly can't fit"}. "more_days" is [], "trip_length" is null, and "reply" is one short line.`;
}

/**
 * What the last ask for the places a change left off every day says; `homes`
 * names the city, and its days, of the ones that sat on a day of another.
 */
function lostPrompt(lost: string[], homes: { city: string; days: number[]; names: string[] }[] = []): string {
  const where = homes
    .map((h) => ` ${h.names.join(", ")} ${h.names.length > 1 ? "are" : "is"} in ${h.city}: put ${h.names.length > 1 ? "them" : "it"} on ${h.city}'s days (Days ${h.days.join(", ")}), never on a day of another city.`)
    .join("");
  return `CONTINUE: this change left these places of the plan off every day: ${lost.join(", ")}.${where} Return in "edits" only the days you put them back on, each day in full: each place once, on a day near it where it fits (on a trip through several cities, a day in its city). Keep every activity those days already have: add alongside, moving times to make room, and spread the places over several days rather than crowd one. Leave out one the plan already holds under another name. "more_days" is [], "trip_length" is null, and "reply" is one short line.`;
}

/** What the last ask for a rewritten day's copies of other days' places says. */
function repeatsPrompt(repeats: { name: string; from: number; to: number }[]): string {
  const days = [...new Set(repeats.map((r) => r.to))];
  const which = repeats.map((r) => `${r.name} (Day ${r.from})`).join(", ");
  return `CONTINUE: Day${days.length > 1 ? "s" : ""} ${days.join(", ")} of this change repeat${days.length > 1 ? "" : "s"} places other days keep: ${which}. Return ${days.length > 1 ? "those days" : `Day ${days[0]}`} in "edits", each in full, with other places nearby instead of those, keeping the rest of the day. "more_days" is [], "trip_length" is null, and "reply" is one short line.`;
}

/**
 * The places of another city that sat on a day of the wrong one (`misplaced`,
 * city-days) and that the change put on another day, which didn't hold them
 * before. Pure; unit-tested through assistTrip.
 */
function movedToTheirCity(days: ItineraryDay[], edits: DayEdit[], misplaced: PlacesAway[]): PlacesAway[] {
  const plan = withEdits(days, edits);
  const holds = (list: ItineraryDay[], n: number, name: string) => (list.find((d) => d.day_number === n)?.activities ?? []).some((a) => a?.name === name);
  return misplaced.flatMap((x) => {
    const moved = x.activities.filter(
      (a) => !holds(plan, x.day, a.name) && plan.some((d) => d.day_number !== x.day && holds(plan, d.day_number, a.name) && !holds(days, d.day_number, a.name)),
    );
    return moved.length > 0 ? [{ ...x, activities: moved }] : [];
  });
}

/**
 * What the next part of a change is asked with; `length` when the trip gets
 * longer, `keepAll` when they said to keep everything already planned, `mixed`
 * for its days that hold another city's places, `taken` for the places other
 * days already have.
 */
function continuePrompt(
  reply: string,
  done: number[],
  group: number[],
  current: number,
  length?: number,
  keepAll = false,
  mixed: PlacesAway[] = [],
  taken: string[] = [],
): string {
  const fresh = length !== undefined ? group.filter((n) => n > current) : [];
  const newDays =
    fresh.length > 0
      ? ` Days ${fresh.join(", ")} are new days at the end of the trip, which now has ${length} days: plan each in full, carrying on from the day before and repeating nothing the trip already holds.`
      : "";
  const keep = keepAll ? " They asked you to keep everything already planned: keep every activity these days have, and add alongside." : "";
  const cities = mixed
    .map((x) => ` Day ${x.day} is in ${x.city}, but it holds places in ${x.other} (${x.activities.map((a) => a.name).join(", ")}): give it places in ${x.city} instead.`)
    .join("");
  const others = taken.length > 0 ? ` Other days already have these, so use none of them: ${taken.join(", ")}.` : "";
  return `CONTINUE: you are partway through this change. Your reply was: "${reply.slice(0, 600)}". Days ${done.join(", ")} are done, and the itinerary above shows them. Now return Days ${group.join(", ")} in "edits", each in full, changed the same way, and no other day. Each thing they asked to add goes on one day only: add nothing the itinerary above already holds, and leave out of "edits" a day this change doesn't need.${keep}${cities}${others}${newDays} "more_days" is [], "trip_length" is ${length ?? "null"}, and "reply" is one short line.`;
}

const placeName = (s: string) =>
  ` ${s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** How many letters to add, drop or change to turn one name into the other. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/**
 * The same place by name: "Madalosso" and "Madalosso Restaurante", or a letter
 * off in a longer name, as the model sometimes writes one ("Let's Road" for
 * "Lett's Road"); a short one like "Bar Basso" has to match.
 */
const samePlace = (a: string, b: string) => {
  const x = placeName(a).trim();
  const y = placeName(b).trim();
  if (x.length < 6 || y.length < 6) return false;
  if (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)) return true;
  const shorter = Math.min(x.length, y.length);
  return shorter >= 10 && editDistance(x, y) <= (shorter >= 16 ? 2 : 1);
};

// Saying they don't like a place asks for it to go: "I dont like the food at
// Farm 12", "no me gusta", "non mi piace", "não gosto".
const DISLIKES = /\b(?:don['’]?t|do not|didn['’]?t|did not)\s+(?:really\s+)?(?:like|love|want)\b|\bnot a fan of\b|\bno\s+(?:me|nos)\s+gust|\bnon\s+(?:mi|ci)\s+piac|\bn[ãa]o\s+gost/iu;
// What an activity's name says besides the place: "Lunch at Farm 12" is Farm 12.
const DOING = /^(?:breakfast|brunch|lunch|dinner|drinks|coffee|tea|visit|explore|tour|walk|stroll)\b\s*(?:at|in|on|to|of|through|around|along)?\s+/i;

/** The plan's places the message names, by their own name ("farm 12" names "Lunch at Farm 12"). */
function placesNamed(message: string, days: ItineraryDay[]): string[] {
  const said = placeName(message);
  const names = days.flatMap((d) => (Array.isArray(d.activities) ? d.activities : []).map((a) => a.name)).filter((n): n is string => typeof n === "string");
  return [
    ...new Set(
      names.filter((n) => {
        const own = placeName(n.replace(DOING, "")).trim();
        return own.length >= 4 && said.includes(` ${own} `);
      }),
    ),
  ];
}

/** Whether a name is on several days of the plan ("Breakfast at the hotel"), which it is on purpose. */
function recursOnPurpose(days: ItineraryDay[]): (name: string) => boolean {
  const key = (name: unknown) => (typeof name === "string" ? name.trim().toLowerCase() : "");
  const daysWith = new Map<string, number>();
  days.forEach((d) => new Set((d.activities ?? []).map((a) => key(a?.name))).forEach((k) => daysWith.set(k, (daysWith.get(k) ?? 0) + 1)));
  return (name) => (daysWith.get(key(name)) ?? 0) > 1;
}

/** Whether a day holds a place of another city (city-days), which is still to move. */
function awayOn(days: ItineraryDay[], edits: DayEdit[], message: string): (day: number, name: string) => boolean {
  const all = new Set([...days.map((d) => d.day_number), ...edits.map((e) => e.day_number)]);
  const pairs = new Set(placesAway(days, edits, message, all).flatMap((x) => x.activities.map((a) => `${x.day} ${a.name}`)));
  return (day, name) => pairs.has(`${day} ${name}`);
}

/**
 * What a regroup's parts mustn't repeat: the places on the days no part
 * returns (the first reply's, and those left as they were), as the change has
 * them so far.
 */
function placesKept(days: ItineraryDay[], edits: DayEdit[], parts: number[], message: string): string[] {
  const shared = recursOnPurpose(days);
  const away = awayOn(days, edits, message);
  return [
    ...new Set(
      withEdits(days, edits)
        .filter((d) => !parts.includes(d.day_number))
        .flatMap((d) => (d.activities ?? []).filter((a) => a?.name && !shared(a.name) && !away(d.day_number, a.name)).map((a) => a.name)),
    ),
  ];
}

/**
 * A regroup's part days without the places another day already holds: a part
 * put Gyeongbokgung Palace on Seoul's last day while the first reply had moved
 * it to the day before. The first reply's days and the days left as they were
 * keep theirs; part days are taken in order, so of two parts' copies the later
 * stays. A day that would be left with fewer than two places keeps them all.
 * Pure; unit-tested through assistTrip.
 */
function withoutRepeats(days: ItineraryDay[], edits: DayEdit[], partDays: Set<number>, message: string): DayEdit[] {
  const shared = recursOnPurpose(days);
  const away = awayOn(days, edits, message);
  const result = new Map(edits.map((e) => [e.day_number, e]));
  const numbers = [...new Set([...days.map((d) => d.day_number), ...result.keys()])];
  const namesOn = (n: number) =>
    (result.get(n)?.activities ?? days.find((d) => d.day_number === n)?.activities ?? []).filter((a) => a?.name && !away(n, a.name)).map((a) => a.name);
  for (const e of [...edits].sort((a, b) => a.day_number - b.day_number)) {
    if (!partDays.has(e.day_number)) continue;
    const elsewhere = numbers.filter((n) => n !== e.day_number).flatMap(namesOn);
    const left = e.activities.filter((a) => shared(a.name) || !elsewhere.some((n) => samePlace(n, a.name)));
    if (left.length >= 2) result.set(e.day_number, { ...e, activities: left });
  }
  return edits.map((e) => result.get(e.day_number) ?? e);
}

/**
 * The places of the list in their message that the change puts on none of its
 * days while a day it leaves as it was has them: "…, Chinatown, …" for Day 1,
 * with Chinatown already on Day 4. With that day, for the reply to say. Only for
 * a list most of whose places the change's days hold, so a list of places to
 * take out is left alone. Pure; unit-tested through assistTrip.
 */
function listedElsewhere(input: Pick<AssistInput, "message" | "days">, edits: DayEdit[]): PlaceOnDay[] {
  const listed = listedPlaces(input.message);
  const inChange = (p: string) => edits.some((e) => e.activities.some((a) => samePlace(a.name, p)));
  if (listed.filter(inChange).length < Math.ceil(listed.length / 2)) return [];
  const asItWas = input.days.filter((d) => !edits.some((e) => e.day_number === d.day_number));
  return listed
    .filter((p) => !inChange(p))
    .flatMap((p) => {
      for (const d of asItWas) {
        const name = (d.activities ?? []).map((a) => a?.name ?? "").find((n) => samePlace(n, p));
        if (name) return [{ name, day: d.day_number }];
      }
      return [];
    });
}

/** The places listed in the message or the traveller's last messages. */
function listedInTalk(input: Pick<AssistInput, "message" | "history">): string[] {
  return [input.message, ...(input.history ?? []).slice(-4).filter((t) => t.role === "user").map((t) => t.text)].flatMap(listedPlaces);
}

/**
 * A place of the traveller's list goes on one day. Parts asked for later days
 * "the same way", two of them at once, placed the list again, and one reply
 * could repeat a place. Day by day, a listed place that the change or the plan
 * already holds on another day is left off, unless this day had it already. A
 * place added to every day ("breakfast at the hotel each day") isn't listed, and
 * stays. Pure; unit-tested through assistTrip.
 */
function listedOnce(days: ItineraryDay[], listed: string[], edits: DayEdit[]): DayEdit[] {
  if (listed.length === 0) return edits;
  const names = (list: Array<{ name?: unknown } | null | undefined>) => list.map((a) => (typeof a?.name === "string" ? a.name : ""));
  const ownOf = (n: number) => names(days.find((d) => d.day_number === n)?.activities ?? []);
  // What a day keeps of its own whatever happens: it had it already.
  const keepsOwn = (e: DayEdit) => names(e.activities).filter((a) => ownOf(e.day_number).some((n) => samePlace(n, a)));
  const sorted = [...edits].sort((a, b) => a.day_number - b.day_number);
  const done: string[] = [];
  return sorted.map((e) => {
    const own = ownOf(e.day_number);
    // Where it already is: an earlier changed day as kept, a later one's own, or a day left as it was.
    const elsewhere = [
      ...done,
      ...sorted.filter((x) => x.day_number > e.day_number).flatMap(keepsOwn),
      ...days.filter((d) => !sorted.some((x) => x.day_number === d.day_number)).flatMap((d) => names(d.activities ?? [])),
    ];
    const kept = {
      ...e,
      activities: e.activities.filter(
        (a) => own.some((n) => samePlace(n, a.name)) || !listed.some((p) => samePlace(p, a.name)) || !elsewhere.some((n) => samePlace(n, a.name)),
      ),
    };
    done.push(...names(kept.activities));
    return kept;
  });
}

/**
 * The places of a list they asked to add that neither the change nor the plan
 * holds: ten restaurants came back as eight, with a reply naming all ten. Only
 * for a list most of whose places did come back, so a list of kinds ("museums,
 * parks and markets") is left alone. Pure; unit-tested.
 */
export function missingFromList(input: Pick<AssistInput, "message" | "history" | "days">, edits: DayEdit[]): string[] {
  const listed = listedPlaces(input.message);
  if (listed.length < 3) return [];
  const told = [input.message, ...(input.history ?? []).slice(-4).filter((t) => t.role === "user").map((t) => t.text)].join("\n");
  if (!asksToAdd(told) && !keepsEverything(told)) return [];
  const names = [...input.days.flatMap((d) => (d.activities ?? []).map((a) => a?.name ?? "")), ...edits.flatMap((e) => e.activities.map((a) => a.name))];
  const missing = listed.filter((p) => !names.some((n) => samePlace(n, p)));
  return missing.length > 0 && listed.length - missing.length >= Math.ceil(listed.length / 2) ? missing : [];
}

/**
 * Saved places (their names kept, see keepSavedActivities) an edited day now
 * holds while the one day that had them is left as it was: `from` that day,
 * `to` the edited one. A name on several saved days ("Breakfast at the hotel")
 * recurs on purpose, and a day still to come in `later` can lose its copy then.
 */
function twinsOf(days: ItineraryDay[], edits: DayEdit[], later: number[]): { name: string; from: number; to: number }[] {
  const key = (x?: string) => (x ?? "").trim().toLowerCase();
  const edited = new Set([...edits.map((e) => e.day_number), ...later]);
  return edits.flatMap((e) =>
    e.activities.flatMap((a) => {
      const holders = key(a.name) ? days.filter((d) => (d.activities ?? []).some((b) => key(b?.name) === key(a.name))) : [];
      return holders.length === 1 && !edited.has(holders[0].day_number) ? [{ name: a.name, from: holders[0].day_number, to: e.day_number }] : [];
    }),
  );
}

/** The promise's value, or a rejection once `ms` have passed. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("assistant-anon: out of time")), Math.max(0, ms));
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * A shorter trip that can't stand: one they didn't ask for ("count, it's 8" argues the count and asks for nothing), or
 * one that takes out the trip's first date, which only new dates do (fewer-days.ts).
 */
function cutUnasked(input: Pick<AssistInput, "message" | "history" | "days" | "startDate">, tripLength: number | undefined): boolean {
  if (tripLength === undefined || tripLength >= input.days.length) return false;
  return dropsFirstDate(input) || !asksForShorterTrip(input, tripLength);
}

/** A reply about how long the trip is that gives it another number of days than it has. */
function countsWrong(input: Pick<AssistInput, "message" | "days">, reply: string, tripLength: number | undefined): boolean {
  return talksAboutDayCount(input.message) && statedDayCounts(reply).some((n) => n !== (tripLength ?? input.days.length));
}

/** Which of the rules below a reply broke, as the logs record it. */
export type CorrectionRule =
  | "over_cap"
  | "proposal_without_edits"
  | "yes_to_offer"
  | "answer_announced"
  | "fixed_plan"
  | "city_mixed"
  | "named_day"
  | "stay_check_in"
  | "travel_times"
  | "longer_unasked"
  | "trip_length"
  | "pasted_plan"
  | "longer_incomplete"
  | "longer_last_day"
  | "no_change"
  | "kept_everything"
  | "only_add"
  | "disliked_place"
  | "disliked_unchanged"
  | "list_missing"
  | "twin_place"
  | "claimed_change"
  | "children_coming"
  | "budget_unshown"
  | "over_limit"
  | "turned_down"
  | "route_order"
  | "dated_time";

/** A rule a reply broke, and what the model is told for its one more try. */
export interface Correction {
  rule: CorrectionRule;
  text: string;
  /** What the first answer took out that the rule asks to keep (only_add, kept_everything, disliked_place). */
  takenOut?: string[];
}

/**
 * The correction assistTrip made, kept so the logs can count them: the rule the
 * first answer broke, which answer stood ("none": no second try, for lack of
 * time or because it failed), and what the first answer took out when the rule
 * is about keeping it, so a first answer that stood can be read.
 */
export interface Corrected {
  rule: CorrectionRule;
  answer: "first" | "second" | "none";
  takenOut?: string[];
}

const said = (rule: CorrectionRule, text: string): Correction => ({ rule, text });

/** What the traveller wrote in this conversation: their budget, how many are going. */
const theirWords = (input: Pick<AssistInput, "message" | "history">): string =>
  [...(input.history ?? []).filter((t) => t.role === "user").map((t) => t.text), input.message].join("\n");

/** What the changed plan's activities cost one person, when that is over the most they said they'd spend. */
function overLimit(input: Pick<AssistInput, "message" | "days"> & Partial<Pick<AssistInput, "display">>, o: Pick<Outcome, "edits" | "tripLength">) {
  const limit = o.edits.length > 0 && o.tripLength === undefined ? statedLimit(input.message) : null;
  if (!limit) return null;
  const days = withEdits(input.days, o.edits);
  const costs = inOneCurrency([...input.days, ...days]) ? planCosts(days, input.display) : null;
  const passed = limitPassed(limit, costs);
  if (!passed || !costs) return null;
  // In the plan's own currency, which its prices are in.
  const shown = passed.currency === costs.currency ? costs.total : (costs.shown?.total ?? costs.total);
  return { total: costs.total, most: Math.floor((passed.amount * costs.total) / shown), currency: costs.currency };
}

/** What a reply got wrong that one more try may fix, and the rule it broke, or null. Pure; unit-tested. */
export function correctionWithRule(
  input: Pick<AssistInput, "message" | "history" | "days" | "canAddDays" | "startDate"> &
    Partial<Pick<AssistInput, "destination" | "ownLead" | "canPlanRoute" | "display">>,
  o: Pick<Outcome, "reply" | "edits" | "tripLength"> &
    Partial<Pick<Outcome, "travelTimes" | "elsewhere" | "lengthRefused" | "moreDays" | "lockedDays" | "overCap" | "wantsMore" | "route">>,
  /** Hold the reply to a list of places they asked to add, and the plan to the most they'd spend (both by default). */
  rules: { list?: boolean; limit?: boolean } = {},
): Correction | null {
  // Other places offered for the whole trip: there are no days to correct.
  if ((o.elsewhere?.length ?? 0) > 0) return null;
  const current = input.days.length;
  // The cities given in another order than the plan's, with no route offered: days moved under the old route keep its
  // order ("we land in Vienna on the 16th, then Salzburg" got Innsbruck's days changed). Only the page plans a route.
  const now = planRoute(input.days);
  const order = canOfferRoute(input) && (o.route?.length ?? 0) === 0 ? orderTold(input.message, now) : [];
  if (order.length > 0) {
    return said("route_order", `They named the trip's cities in this order: ${order.join(", ")}. The plan goes ${now.map((s) => s.name).join(" → ")}. If that's the order they want to travel in, it's the route told anew: put every stop in "route" in their order, each with its days, the days adding up to ${current}, and keep "edits" empty. If they meant something else, such as a day trip or a comparison, answer that as before.`);
  }
  // More days than a trip may have: "here is the new Day 15, ready to save" on a
  // 14-day trip was dropped in silence, four times running.
  if (o.overCap) {
    const max = maxTripDays(input.days);
    return said("over_cap", current >= max
      ? `Trips can be at most ${max} days, and this one has ${current}: keep "trip_length" null and add no day. Say so in "reply" in a few words, and offer instead to put what they wanted on one of the days, in place of its lightest part, or to plan those days as a separate trip.`
      : `Trips can be at most ${max} days, and this one has ${current}: "trip_length" can be ${max} at most. Say so in "reply" in a few words.`);
  }
  const prepared = o.edits.length > 0 || o.tripLength !== undefined;
  // A plan of their own, pasted in with a day less than the trip, was taken for a shorter trip, or for something to
  // talk about.
  const wrote = writtenDays(input);
  if (wrote.length > 0 && (cutUnasked(input, o.tripLength) || (!prepared && !input.message.includes("?")))) {
    return said("pasted_plan", `They pasted a plan of their own for Days ${wrote.map((w) => w.day).join(", ")}, and the trip keeps its ${current} days. Keep "trip_length" null, put what they wrote on each of those days, the first ${MAX_DAYS_PER_REPLY} in "edits" and the others listed in "more_days", and leave every other day as it is.`);
  }
  // On the saved trip's page (ownLead), "ready to save" hands a change over too.
  if (!prepared && (announcesProposal(o.reply) || (input.ownLead === true && handsOverOnSavedTrip(o.reply)))) {
    return said("proposal_without_edits", `Your "reply" hands over a change, but "edits" is empty. Put that change in "edits" now, or say plainly in "reply" that you couldn't make it.`);
  }
  const last = input.history?.at(-1);
  if (!prepared && isConfirmation(input.message) && last?.role === "assistant" && (offersChange(last.text) || announcesProposal(last.text))) {
    return said("yes_to_offer", `The traveller said yes to the change your last message offered. Make exactly that change now, in "edits".`);
  }
  if (!prepared && announcedButMissing(o.reply)) {
    return said("answer_announced", 'Your "reply" announced an answer without giving it. Put the whole answer in "reply" now.');
  }
  // A fixed plan the reply took out, moved or copied is back as it was
  // (validateEdits), and the rest of its day may not fit around it.
  const fixed = o.lockedDays?.[0];
  if (fixed) {
    const plans = (input.days.find((d) => d.day_number === fixed.dayNumber)?.activities ?? [])
      .filter(isLockedActivity)
      .map((a) => `${a.name} at ${a.start_time}`);
    return said("fixed_plan", `Day ${fixed.dayNumber} has a fixed plan the traveller set: ${plans.join(", ")}. Return it exactly as it is, under its exact name and at its time, on Day ${fixed.dayNumber} only, and plan the rest of that day around it. If they asked to move, change or remove it, leave it as it is and say in "reply" that they can change it themselves in the plan; make the rest of what they asked.`);
  }
  // A trip through several cities: a change puts no place of another city on a
  // day, and a regroup leaves none there, nor for a later part, which can't move
  // them to the other city's days ("cluster by areas" left Busan's sights on
  // Seoul's last day).
  const unchanged = new Set(input.days.map((d) => d.day_number).filter((n) => !o.edits.some((e) => e.day_number === n)));
  const regroup = asksToRegroup(input.message);
  const later = new Set(o.moreDays ?? []);
  const mixed = placesAway(input.days, o.edits, input.message, new Set([...o.edits.map((e) => e.day_number), ...(regroup ? unchanged : [])]))
    // A day still to come can take its own city's places then, once these are on their city's days.
    .find((x) => !later.has(x.day) || alsoInTheirCity(input.days, o.edits, x).length < x.activities.length);
  if (mixed) {
    const names = mixed.activities.map((a) => a.name).join(", ");
    return said("city_mixed", unchanged.has(mixed.day)
      ? `Day ${mixed.day} is in ${mixed.city}, but it holds places in ${mixed.other}: ${names}. Regrouping keeps each city's places on that city's days: in "edits" now, return Day ${mixed.day} with places in ${mixed.city}, and put those on days in ${mixed.other} where they fit, each once. A place you move to Day ${mixed.day} from another day leaves that day: return that day too, in "edits" or "more_days".`
      : `Day ${mixed.day} is in ${mixed.city}, but your edits put places in ${mixed.other} on it: ${names}. Each city's places stay on that city's days: move them to days in ${mixed.other}, each once, or swap them for places in ${mixed.city}. Keep every day in its city.`);
  }
  const day = dayMentioned(input.message);
  if (day && day <= current && o.edits.length > 0 && !o.edits.some((e) => e.day_number === day)) {
    return said("named_day", `The traveller named Day ${day}. Make the change on Day ${day}, keeping its other activities unless they can't fit. If Day ${day} really can't work, change nothing and say why in "reply", suggesting another day.`);
  }
  // "19 at 17th" on a trip from the 16th to the 19th, put at 17:00 on the 19th.
  const dated = o.edits.length > 0 ? datedTimes(input.message, input.days, input.startDate) : [];
  const missed = dated.find((t) => !o.edits.some((e) => e.day_number === t.day));
  if (missed) {
    return said("dated_time", `"${missed.said}" is on Day ${missed.day}, which your "edits" leave as it was. Put what they told you on the day of its date:${datedTimesLine(dated)} Return every one of those days, each with its own plan at its own time, and leave the other days as they were.`);
  }
  if (tellsWhereTheyStay(input.message) && !o.edits.some((e) => e.activities.some((a) => CHECK_IN.test(a.name)))) {
    return said("stay_check_in", `The traveller told you where they are staying. Add a short "Check in at <place>" activity on the first day of that stay (evening, or after their arrival), keeping everything else.`);
  }
  // The days this reply changes, and every day when the message gives a time:
  // that is when the plan must first be fitted to it.
  const timed = TELLS_TIME.test(input.message) ? withEdits(input.days, o.edits) : o.edits;
  const outside = outsideTravelTimes(timed, withPlanDeparture(o.travelTimes ?? [], input.days, o.tripLength))[0];
  if (outside) {
    const late = outside.from !== null && minutesOf(outside.from) >= 22 * 60;
    // A day that leaves one place for another has its plans before the ride and after it.
    const when = outside.journey
      ? `they leave at ${outside.leaves} and arrive at ${outside.arrives}, so plan nothing between ${outside.until} and ${outside.from}`
      : [
          outside.arrives &&
            (late
              ? `they arrive at ${outside.arrives}, too late for anything but getting to where they stay`
              : `they arrive at ${outside.arrives}, so plan nothing before ${outside.from}`),
          outside.leaves && `they leave at ${outside.leaves}, so everything must end by ${outside.until}`,
        ]
          .filter(Boolean)
          .join(", and ");
    return said("travel_times", `Day ${outside.day}: ${when}. ${outside.names.join(", ")} ${outside.names.length > 1 ? "don't" : "doesn't"} fit. Move what matters to a day with room, or leave it out, and say so in "reply".`);
  }
  const recent = [input.message, ...(input.history ?? []).slice(-2).map((t) => t.text)].join("\n");
  // A longer trip nobody asked for, whether its new days came back or not: "I am
  // arriving at 6pm on the 28th" on a trip from the 29th got a new Day 1 over the
  // 29th's plan, and a note that the trip stays at 8 days.
  if (((o.tripLength !== undefined && o.tripLength > current) || o.wantsMore) && !asksForMoreDays(recent, current)) {
    return said("longer_unasked", `Keep the trip at ${current} days: fit the change into the existing days and say in "reply" what it replaces. Add days only when the traveller asks. If they arrive before Day 1's date, change no day for it, and in "reply" tell them they can change the trip's dates to start that day, which moves every day's plan with it.`);
  }
  // How long the trip is comes from its dates: "isn't 28 Nov to 6 Dec 8 days?"
  // got "You're totally right!", and "count, it's 8" a day cut from the trip.
  const cut = cutUnasked(input, o.tripLength);
  if (cut && dropsFirstDate(input)) {
    return said("trip_length", `${tripLengthLine(input.days, input.startDate)} They want the first date taken out: the trip would start a day later, and only its dates do that, which you can't change. Change no day, leave "trip_length" null, and say in "reply" to press "Change dates" and start the trip a day later: the plan moves with the dates.`);
  }
  if (cut || countsWrong(input, o.reply, o.tripLength)) {
    const wrong = cut ? "Your edits make the trip shorter, which they didn't ask for." : 'Your "reply" gives it another number of days.';
    return said("trip_length", `${tripLengthLine(input.days, input.startDate)} ${wrong} Keep every day and give this count. If they count it differently, say kindly that ${current} days are ${current - 1} nights, day by day with the dates if they ask. Add or remove days only when they ask for that.`);
  }
  if (o.tripLength === undefined && input.canAddDays !== false && asksForMoreDays(recent, current) && (o.lengthRefused || claimsLongerTrip(o.reply))) {
    // On a trip through several cities new days go after the last day: a part can't move a later city's days along.
    const where = input.days.some((d) => d.city)
      ? "new days go after the last day, each city's days staying where they are"
      : "new days in the middle of the trip move the later days along";
    return said("longer_incomplete", `The longer trip didn't come back whole. The trip has ${current} days. Set "trip_length" to the new total, and return every day from the first new one to the new last day, in "edits" or listed in "more_days": ${where}. If you can't, change nothing and say why in "reply".`);
  }
  // New days after a last day planned as the one they leave kept it so, mid-trip: ending early with no dinner, or
  // still holding its way home.
  const leaving = input.canAddDays !== false && o.tripLength !== undefined && o.tripLength > current ? leavingDay(input.days) : null;
  const back = leaving ? o.edits.find((e) => e.day_number === leaving) : undefined;
  const home = back ? planDeparture(input.days) : null;
  const goesHomeStill = !!home && !!back?.activities.some((a) => a.name === home.name || (!!home.id && a.id === home.id));
  if (leaving && !(o.moreDays ?? []).includes(leaving) && (!back || leavesDayAsItWas(input.days, back) || goesHomeStill)) {
    return said("longer_last_day", `Day ${leaving} was planned as the day they leave, and with the new days after it, it no longer is. Return Day ${leaving} too: its morning as it is, its afternoon and evening planned like the other days, with dinner; the way out (to the airport or station, the check-out) goes on the new last day, now the day they leave.`);
  }
  if (o.edits.length > 0 && o.tripLength === undefined && o.edits.every((e) => leavesDayAsItWas(input.days, e))) {
    return said("no_change", `Your edits left every day as it was. Make the change the traveller asked for, or say plainly in "reply" that you didn't.`);
  }
  // Told to keep everything planned ("não remova nada"), now or in their last
  // messages, a day lost activities; or asked only to add, it lost one or two
  // (a whole day swapped for a day trip is the expected way to fit one in).
  const dropped = takenOut(input.days, o.edits);
  const told = [input.message, ...(input.history ?? []).slice(-4).filter((t) => t.role === "user").map((t) => t.text)].join("\n");
  if (dropped.length > 0 && !asksToRemove(input.message) && keepsEverything(told)) {
    return { ...said("kept_everything", `They asked you to keep everything already planned. Keep ${dropped.join(" and ")} and add alongside: a day can hold more activities, so move times rather than take anything out.`), takenOut: dropped };
  }
  if (asksToAdd(input.message) && !asksToRemove(input.message) && dropped.length > 0 && dropped.length <= 2) {
    return { ...said("only_add", `They asked only to add. Keep ${dropped.join(" and ")} and add the new activity alongside, moving times if needed. Take something out only if the day truly can't fit it, and then say which in "reply".`), takenOut: dropped };
  }
  // A place they said they don't like stayed while others went: "I dont like
  // the food at Farm 12" came back with the day's dinner swapped instead.
  if (dropped.length > 0 && DISLIKES.test(input.message)) {
    const named = placesNamed(input.message, input.days);
    const went = (n: string) => dropped.some((d) => d === n || samePlace(d, n));
    const wrong = dropped.filter((d) => !named.some((n) => d === n || samePlace(d, n)));
    if (named.length > 0 && !named.some(went) && wrong.length > 0) {
      return { ...said("disliked_place", `They asked about ${named.join(" and ")}: change that, as they asked, and keep ${wrong.join(" and ")} as it was.`), takenOut: wrong };
    }
  }
  // A list of places to add came back short, with no other days to come.
  const missing = rules.list !== false && (o.moreDays?.length ?? 0) === 0 ? missingFromList(input, o.edits) : [];
  if (missing.length > 0) {
    return said("list_missing", `These places from their list aren't in your edits: ${missing.join(", ")}. Add each one once, on a day where it fits, keeping everything else, or say in "reply" which can't fit and why.`);
  }
  // A saved place added to a day while the day that has it is left as it was.
  // A regroup takes that day in a later part instead (assistTrip).
  const twin = regroup ? undefined : twinsOf(input.days, o.edits, o.moreDays ?? [])[0];
  if (twin) {
    return said("twin_place", `${twin.name} is already on Day ${twin.from}. To have it on Day ${twin.to}, move it: also return Day ${twin.from} without it. Otherwise leave it where it is and say so in "reply".`);
  }
  // "Two adults and two kids, please plan for them" answered "I'll keep that in mind", with nothing changed: children
  // coming is a change to make in the days, not a detail to keep.
  if (!prepared && tellsChildrenComing(input.message)) {
    return said("children_coming", `They told you children are coming. Fit the plan to them now, in "edits": on each day that needs it, swap what doesn't suit children for a nearby place that does, keep the days at an easy pace with a break and an early dinner, and say in "reply" what changed. Keep what already suits them.`);
  }
  // Said to be made, with nothing sent: "I've added…" and an empty "edits". A
  // currency request is the page's to answer, with no edits.
  if (!prepared && claimsItineraryChange(o.reply) && !currencyRequested(input.message)) {
    return said("claimed_change", `Your "reply" says the plan changes, but "edits" is empty. Put that change in "edits" now, or say plainly in "reply" that you couldn't make it.`);
  }
  // "I don't want a beach every single day" answered "Got it! We'll keep a good mix", with every beach still there:
  // saying what they don't want asks for it to go. A question, theirs or the reply's, is still being talked over.
  if (!prepared && DISLIKES.test(input.message) && !input.message.includes("?") && !o.reply.includes("?") && !currencyRequested(input.message)) {
    return said("disliked_unchanged", `They told you what they don't want, and "edits" is empty. If the plan has it, change those days now, in "edits", to what they want instead, counting what they said earlier in this conversation. If the plan doesn't have it, say so plainly in "reply" and change nothing.`);
  }
  // "Well under your budget" with no figure but theirs: nothing was worked out.
  if (!prepared && unshownBudgetClaim(o.reply, theirWords(input))) {
    return said("budget_unshown", `Your "reply" says the plan fits their budget, but shows no figures that say so. The activity costs above are per person: multiply them by how many are going, add clearly labelled estimates for what the plan leaves out (hotels, flights), give those numbers in "reply" and say plainly whether the total is over or under their budget. A budget is for everyone together unless they said per person. If they asked to bring the trip under it and it's over, swap the priciest stops for cheaper real ones in "edits" and give the new total.`);
  }
  // Places the traveller turned down, offered again under another question:
  // "anything indoors?" after "none of those" brought the same ones back.
  const again = offeredAgain(input, o);
  if (again.length > 0) {
    return said("turned_down", `The traveller turned these down earlier in this conversation: ${again.join(", ")}. Don't offer them again: offer other places, of another kind, that fit this trip, and end "reply" with one short question about what they'd enjoy.`);
  }
  // "Under 100 EUR" answered with a plan that still comes to twice that: once more, with what it adds up to.
  const over = rules.limit === false ? null : overLimit(input, o);
  if (over) {
    return said("over_limit", `The most they'd spend is ${over.most} ${over.currency}, and with your "edits" the plan's activities still come to ${over.total} ${over.currency} for one person. Bring the whole trip to ${over.most} ${over.currency} or less, changing every day that costs money: free sights and walks, street food, markets and cheap local places, each a real one, with its own price. Keep the meals each day has, and each day about as full as it is. If it can't be done, come as close as you can. Say in "reply" what changed, and nothing about fitting the budget.`);
  }
  return null;
}

/** What a reply got wrong that one more try may fix, or null. */
export function correctionFor(...args: Parameters<typeof correctionWithRule>): string | null {
  return correctionWithRule(...args)?.text ?? null;
}

/**
 * Whether a second try that still breaks a rule beats a first reply that
 * prepared nothing, which the traveller would read as "I couldn't make that
 * change". It does when it changes the day they named, keeps the trip's length
 * and wasn't asked for more days: like any change, it is shown before it's
 * saved or can be undone, with what it takes out named. Pure; unit-tested.
 */
export function betterThanNothing(
  input: Pick<AssistInput, "message" | "history" | "days">,
  first: Pick<Outcome, "edits" | "tripLength">,
  retried: Pick<Outcome, "edits" | "tripLength">,
): boolean {
  if (first.edits.length > 0 || first.tripLength !== undefined) return false;
  if (retried.edits.length === 0 || retried.tripLength !== undefined) return false;
  const recent = [input.message, ...(input.history ?? []).slice(-2).map((t) => t.text)].join("\n");
  if (asksForMoreDays(recent, input.days.length)) return false;
  const day = dayMentioned(input.message);
  if (day && !retried.edits.some((e) => e.day_number === day)) return false;
  return !retried.edits.every((e) => leavesDayAsItWas(input.days, e));
}

/** 429, 500 and 503 ("high demand") are the model pool's, not the request's. */
export function isModelOverloaded(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return status === 429 || status === 500 || status === 503;
}

/**
 * Answer or propose edits. Throws on missing key / empty output — the route
 * maps those to a 500. Input validation is the route's job.
 */
export async function assistTrip(input: AssistInput): Promise<AssistResult> {
  if (!process.env.GOOGLE_AI_API_KEY) {
    throw new Error("GOOGLE_AI_API_KEY not configured");
  }
  const startedAt = Date.now();
  const cur = planCurrency(input.days);
  // "We'll travel by car for the whole trip": the route's rides become drives here, in code (drive-rides.ts), each as
  // long as the road takes (drive-question.ts). The edit model, told that how they get around is a question, answered
  // it as one as often as not.
  if (asksToDriveTheRoute(input.message, input.days)) {
    const language = askLanguage(input.message, replyLanguage(input.message) ?? resolveAiLanguage(input.locale));
    const { minutes: asked, costUsd } = await askForDrives(hopsToDrive(input.days));
    const driving = driveTheRoute(input.days, { currency: cur, language, asked });
    if (driving.edits.length > 0 || driving.kept.length > 0) {
      return {
        reply: composeReply({
          reply: driving.reply,
          edits: driving.edits,
          lockedDays: [],
          lengthRefused: false,
          locale: input.locale,
          destination: input.destination,
          currentDays: input.days.length,
          autoApplied: input.autoApply,
          ownLead: input.ownLead,
        }),
        edits: driving.edits,
        meta: { model: costUsd > 0 ? getModelForPurpose("transfers") : "none", costUsd, generationTimeMs: Date.now() - startedAt },
      };
    }
  }
  let modelId = getModelForPurpose("assistant-edits");

  const generationConfig: GenerationConfig = {
    temperature: 0.3,
    responseMimeType: "application/json",
    // Several full days of 3-5 activity objects, plus the reply. 4096 fits
    // one day: "add one more day" would be cut off into non-JSON.
    // Thinking counts against this cap, hence the budget on top of the reply.
    maxOutputTokens: 8192 + THINKING_BUDGET,
    // A small, fixed thinking budget. With none, multi-part and whole-trip
    // requests came back half done; unbounded, thinking ate the output cap
    // and the replies arrived truncated or slow.
    thinkingConfig: thinkingConfigFor(modelId, THINKING_BUDGET),
  };
  let costUsd = 0;

  // One retry on non-JSON output: flash-tier models occasionally emit prose or
  // truncated JSON despite responseMimeType. Re-asking breaks the repro loop
  // cheaply and keeps the assistant from 500ing into the generic "Couldn't do
  // that" toast that session replays show users hammering (replay 019f24bf).
  // An overloaded model gets the same single retry, on its sibling: overload
  // errors belong to one model's serving pool.
  const ask = async (prompt: string, attempts = 2): Promise<Record<string, unknown>> => {
    let model = genAI.getGenerativeModel({ model: modelId, generationConfig });
    let parsed: unknown | undefined;
    for (let attempt = 0; attempt < attempts && parsed === undefined; attempt++) {
      let response: GenerateContentResult;
      try {
        response = await model.generateContent({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
        });
      } catch (err) {
        if (attempt === attempts - 1 || !isModelOverloaded(err)) throw err;
        console.warn(`assistant-anon: ${modelId} overloaded, retrying on its sibling`);
        modelId = getSiblingModel(modelId);
        model = genAI.getGenerativeModel({
          model: modelId,
          generationConfig: { ...generationConfig, thinkingConfig: thinkingConfigFor(modelId, THINKING_BUDGET) },
        });
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      logCacheMetrics("ai.assistant-anon", response.response.usageMetadata, modelId);
      costUsd += geminiCostUsd(modelId, response.response.usageMetadata);
      try {
        parsed = JSON.parse(response.response.text());
      } catch {
        // MAX_TOKENS means the cap was hit (the thinking-budget failure mode);
        // STOP means the model really did answer in prose. Logged so the two
        // are told apart from the logs rather than guessed.
        console.warn(
          `assistant-anon: non-JSON output (attempt ${attempt + 1}), finishReason:`,
          response.response.candidates?.[0]?.finishReason ?? "unknown"
        );
        if (attempt === attempts - 1) {
          throw new Error("assistant-anon: model returned non-JSON output");
        }
      }
    }
    return (parsed ?? {}) as Record<string, unknown>;
  };

  // A reply that breaks a rule the model was given (another day than the one
  // named, a longer trip nobody asked for, an answer announced and not given)
  // gets one more try with the rule spelled out, while there's time for one.
  // The first reply stands when the second fails or is no better.
  // A trip through several cities told a new route: read by a question of its
  // own (route-reading.ts), asked beside the edit. A route either reads is
  // offered as a whole, for the page to plan anew, and no day moves for it.
  // Asked for more days ("add a week in X") or fewer ("one night less in Lisbon"), the route may make the trip longer
  // or shorter, for a traveller who may change its days: the page plans it ending later or earlier, rather than the
  // edits making a longer trip in parts that lose the later city, or the route moving the night to another city.
  const mayChangeLength = input.canAddDays !== false;
  // The route as it is now: a trip in one place is a stay there. The one they are told about is the last one offered,
  // when that isn't planned yet, so a second change to it keeps the first.
  const nowRoute = input.days.some((d) => d.city) ? planRoute(input.days) : [{ name: input.destination.split(",")[0].trim(), days: input.days.length }];
  const offered = readRoute(input.offeredRoute, input.days.length, nowRoute, { shortest: SHORTEST_ROUTE, longest: MAX_TRIP_DAYS_MULTI });
  const toldDays = daysAlong(offered.length > 0 ? offered : nowRoute, input.days[0]?.date || input.startDate);
  const routeSpan = {
    longest: mayChangeLength && asksForMoreDays(input.message, toldDays.length) ? MAX_TRIP_DAYS_MULTI : toldDays.length,
    shortest: mayChangeLength && asksForShorterTrip(input) && !dropsFirstDate(input) ? SHORTEST_ROUTE : toldDays.length,
  };
  // Only the trip's length ("make it 10 days"), through several cities: a longer stay in each, worked out here. The
  // models made the last city longer, or said the length can't change.
  const longer = canOfferRoute(input) && mayChangeLength ? lengthAsked(input.message, toldDays.length) : null;
  if (longer !== null && longer >= toldDays.length + 2 && longer <= MAX_TRIP_DAYS_MULTI) {
    const known = [...offered.map((s) => ({ city: placeLabel(s) })), ...input.days];
    const stops = readRoute(daysSharedOut(planRoute(toldDays), longerRoute(toldDays, longer, known), input.message), toldDays.length, nowRoute, { longest: longer });
    if (stops.length > 0) {
      return {
        reply: routeOfferReply(input.locale, stops, nowRoute, input.days.length),
        edits: [],
        route: stops,
        meta: { model: "none", costUsd: 0, generationTimeMs: Date.now() - startedAt },
      };
    }
  }
  const routeRead =
    canOfferRoute(input) && (nowRoute.length > 1 || offered.length > 0 || mayTellRoute(input.message))
      ? askForRoute({ message: input.message, days: toldDays, startDate: input.startDate, locale: input.locale, span: routeSpan })
      : null;
  const prompt = buildPrompt(input);
  let outcome = readOutcome(input, await ask(prompt), cur);
  const told = routeRead ? await routeRead : { route: [], costUsd: 0 };
  costUsd += told.costUsd;
  const route = daysSharedOut(offered.length > 0 ? offered : nowRoute, told.route.length > 0 ? told.route : outcome.route, input.message);
  if (route.length > 0) {
    return {
      reply: routeOfferReply(input.locale, route, nowRoute, input.days.length),
      edits: [],
      route,
      meta: { model: modelId, costUsd, generationTimeMs: Date.now() - startedAt },
    };
  }
  const correction = correctionWithRule(input, outcome);
  const takenOutFirst = correction?.takenOut ? { takenOut: correction.takenOut } : {};
  let corrected: Corrected | undefined = correction ? { rule: correction.rule, answer: "none", ...takenOutFirst } : undefined;
  if (correction && Date.now() - startedAt < CORRECTION_DEADLINE_MS) {
    try {
      const retried = readOutcome(input, await ask(`${prompt}\n\nCORRECTION: ${correction.text}`, 1), cur);
      // Held to the first reply's travel times too, in case it drops them.
      const times = [...retried.travelTimes, ...outcome.travelTimes];
      const fixed = { ...retried, travelTimes: times };
      // A list that comes back with more of its places is better, if nothing else is broken.
      const moreOfList =
        missingFromList(input, retried.edits).length < missingFromList(input, outcome.edits).length &&
        !correctionFor(input, fixed, { list: false });
      // The route in the order they gave, which "route_order" asked for, stands whatever its reply says.
      const routed = correction.rule === "route_order" && retried.route.length > 0;
      // Still over what they'd spend, by less, and nothing else is broken.
      const [first, second] = correction.rule === "over_limit" ? [overLimit(input, outcome), overLimit(input, fixed)] : [];
      const lessOver = !!first && !!second && second.total < first.total && !correctionFor(input, fixed, { limit: false });
      const better = routed || !correctionFor(input, fixed) || betterThanNothing(input, outcome, retried) || moreOfList || lessOver;
      if (better) outcome = retried;
      corrected = { rule: correction.rule, answer: better ? "second" : "first", ...takenOutFirst };
    } catch (err) {
      console.warn("assistant-anon: correction failed, keeping the first reply:", err instanceof Error ? err.message : err);
    }
  }
  // A route the second answer offers is offered as a whole, as one the first answer offers is. Only a second answer
  // can still hold one here, so the correction is always there to log.
  if (outcome.route.length > 0) {
    return {
      reply: routeOfferReply(input.locale, outcome.route, nowRoute, input.days.length),
      edits: [],
      route: outcome.route,
      corrected,
      meta: { model: modelId, costUsd, generationTimeMs: Date.now() - startedAt },
    };
  }
  const { lockedDays } = outcome;
  let { reply } = outcome;
  // Stops asked for shorter than a stop can be, from this reply and any later parts.
  const shortest = [...outcome.shortest];
  let { tripLength, lengthRefused } = outcome;
  let edits = outcome.edits;
  const current = input.days.length;
  // A shorter trip nobody asked for keeps every day, and nothing of that reply stands. A plan of their own for some of
  // the days (written-days.ts) keeps every day too, and what it puts on them stands.
  const wrote = writtenDays(input);
  const cut = cutUnasked(input, tripLength);
  if (cut && wrote.length > 0) tripLength = undefined;
  const keptLength = cut && wrote.length === 0;
  // Still more days than a trip may have: nothing of that reply stands either,
  // and the reply says why (tripCap).
  const capped = outcome.overCap;
  // A longer trip nobody asked for whose new days still didn't come back: its
  // edits are half of a move (a new Day 1 over the first day's plan), so none stands.
  const asked = asksForMoreDays([input.message, ...(input.history ?? []).slice(-2).map((t) => t.text)].join("\n"), current);
  const halfLonger = outcome.wantsMore && outcome.lengthRefused && !asked;
  if (keptLength || capped || halfLonger) {
    tripLength = undefined;
    edits = [];
  }
  // The new days of a longer trip.
  const added =
    tripLength !== undefined && tripLength > current
      ? Array.from({ length: tripLength - current }, (_, i) => current + 1 + i)
      : [];

  // A change about more days than one reply holds: the first reply names the
  // other days ("more_days"), a longer trip's new days too ("aggiungi altri 7
  // giorni" could not be done in one reply). They are asked for together, the
  // same way, and the days of a part that doesn't come back in time are named
  // in the reply.
  let daysLeft = keptLength || capped || halfLonger ? [] : outcome.moreDays;
  // A regroup that moved places from days it left as they were takes those days
  // in the next part, which gives them places of their own.
  if (asksToRegroup(input.message)) {
    daysLeft = [...new Set([...daysLeft, ...twinsOf(input.days, edits, daysLeft).map((t) => t.from)])].sort((a, b) => a - b);
  }
  // Asked for every day ("restaurants for every day"), the change covers every
  // day: the days a reply neither changed nor named for later are asked for in
  // parts too, and those that don't come back in time are named in the reply.
  // So is every day of a plan they pasted in.
  const everyDay = asksForEveryDay(input.message);
  // "Every day but the first" sets days apart: those aren't asked for again, nor offered.
  const apart = namesSomeDays(input.message);
  const theirs = everyDay ? input.days.map((d) => d.day_number) : wrote.map((w) => w.day);
  if (edits.length > 0 && theirs.length > 0) {
    const covered = new Set([...edits.map((e) => e.day_number), ...daysLeft]);
    const rest = theirs.filter((n) => !covered.has(n));
    if (rest.length > 0) daysLeft = [...daysLeft, ...rest].sort((a, b) => a - b);
  }
  // A change of what the days hold (places added or taken out): a part's day
  // that only moved times isn't part of it. A change of times keeps those.
  const changesStops = edits.some((e) => !keepsDayStops(input.days, e));
  const fromParts = new Set<number>();
  // How many days the reply was written for: those of its part, or the most it was told it may hold.
  let firstPart: number = MAX_DAYS_PER_REPLY;
  // Told to keep everything planned ("não remova nada"), now or in their last messages.
  const keepAll =
    keepsEverything([input.message, ...(input.history ?? []).slice(-4).filter((t) => t.role === "user").map((t) => t.text)].join("\n")) &&
    !asksToRemove(input.message);
  // Asked to regroup a trip through several cities, a part's day that holds
  // another city's places is told so (its places went to their city's days).
  const regroup = asksToRegroup(input.message);
  if (daysLeft.length > 0 && Date.now() - startedAt < MORE_DAYS_START_MS) {
    const sofar = withEdits(input.days, edits);
    const done = edits.map((e) => e.day_number);
    firstPart = done.length;
    // A regroup's parts are told the places they mustn't repeat.
    const onOtherDays = regroup ? placesKept(input.days, edits, daysLeft, input.message) : [];
    const groups = Array.from({ length: Math.ceil(daysLeft.length / MAX_DAYS_PER_REPLY) }, (_, i) =>
      daysLeft.slice(i * MAX_DAYS_PER_REPLY, (i + 1) * MAX_DAYS_PER_REPLY),
    );
    const longer = added.length > 0 ? tripLength : undefined;
    const askPart = (group: number[], again = "") =>
      within(
        ask(
          `${buildPrompt({ ...input, days: sofar })}\n\n${continuePrompt(
            reply,
            done,
            group,
            current,
            longer,
            keepAll,
            regroup ? placesAway(input.days, edits, input.message, new Set(group)) : [],
            onOtherDays,
          )}${again}`,
          1,
        ),
        MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt),
      );
    const changesSome = (part: Record<string, unknown>, group: number[]) =>
      readOutcome(input, { ...part, trip_length: null, more_days: [] }, cur).edits.some((e) => group.includes(e.day_number) && !leavesDayAsItWas(input.days, e));
    // Asked for every day, a part that changes none of its days is asked once more, if there is time: "change every
    // day" left seven of thirteen as they were.
    const parts = await Promise.allSettled(
      groups.map(async (group) => {
        const part = await askPart(group);
        if (!everyDay || apart || longer !== undefined || changesSome(part, group) || Date.now() - startedAt >= MORE_DAYS_START_MS) return part;
        return askPart(group, ` They asked for this on every day, and your last answer changed none of Days ${group.join(", ")}: return each of them that doesn't have what they asked for yet.`).catch(() => part);
      }),
    );
    const answered = new Set<number>();
    parts.forEach((part, i) => {
      if (part.status !== "fulfilled") return;
      const group = new Set(groups[i]);
      groups[i].forEach((n) => answered.add(n));
      // Read at the trip's new length, so the new days a part brings count.
      const read = readOutcome(input, { ...part.value, trip_length: tripLength ?? null, more_days: added }, cur);
      shortest.push(...read.shortest);
      const more = read.edits.filter((e) => group.has(e.day_number));
      more.forEach((e) => fromParts.add(e.day_number));
      edits = [...edits, ...more];
    });
    edits.sort((a, b) => a.day_number - b.day_number);
    daysLeft = daysLeft.filter((n) => !answered.has(n));
  }
  // The edits as they stand, with the places of another city that a reply or
  // part still put on a day taken off it (`away`).
  // Meals a reply says it took out, judged on the whole change: a long one comes in parts, and a part sees only its days.
  const mealTalk = { reply, asked: askedNow(input) };
  const settle = (list: DayEdit[]): { edits: DayEdit[]; away: PlacesAway[] } => {
    let kept = dropLeftoverMeals(input.days, list, mealTalk);
    // Told to keep everything, a day that takes something out isn't part of the
    // change, whichever reply or part made it: what it added is named as missing.
    if (keepAll) {
      const gone = new Set(takenOut(input.days, kept).map((n) => n.trim().toLowerCase()));
      kept = kept.filter((e) => !(input.days.find((d) => d.day_number === e.day_number)?.activities ?? []).some((a) => gone.has((a?.name ?? "").trim().toLowerCase())));
    }
    const inCities = withoutPlacesAway(input.days, kept, input.message);
    kept = inCities.edits;
    // A regroup's part repeats no place another day has.
    if (regroup) kept = withoutRepeats(input.days, kept, fromParts, input.message);
    // Each place of their list once, whichever reply or part placed it; then a
    // day left as it was, or a part's day that only moved times, isn't a change.
    return {
      edits: listedOnce(input.days, listedInTalk(input), kept).filter(
        (e) =>
          e.day_number > current ||
          (!leavesDayAsItWas(input.days, e) && !(fromParts.has(e.day_number) && changesStops && keepsDayStops(input.days, e))),
      ),
      away: inCities.away,
    };
  };
  let leftInTheirCity: PlacesAway[];
  ({ edits, away: leftInTheirCity } = settle(edits));

  // A list still short once every part is in: one more ask for just its missing
  // places, on the plan as it now stands, while there's time. Kept only when it
  // brings more of the list.
  const short = daysLeft.length === 0 && tripLength === undefined ? missingFromList(input, edits) : [];
  if (short.length > 0 && Date.now() - startedAt < FILL_START_MS) {
    try {
      const now = withEdits(input.days, edits);
      const fill = readOutcome(
        input,
        await within(ask(`${buildPrompt({ ...input, days: now })}\n\n${fillPrompt(short, keepAll)}`, 1), MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt)),
        cur,
      ).edits.filter((e) => e.day_number <= current);
      const byDay = new Map(edits.map((e) => [e.day_number, e]));
      fill.forEach((e) => {
        fromParts.add(e.day_number);
        byDay.set(e.day_number, e);
      });
      const filled = settle([...byDay.values()].sort((a, b) => a.day_number - b.day_number));
      if (missingFromList(input, filled.edits).length < short.length) ({ edits, away: leftInTheirCity } = filled);
    } catch (err) {
      console.warn("assistant-anon: asking for the rest of the list failed:", err instanceof Error ? err.message : err);
    }
  }

  // Places a change left off every day get one more ask once every part is in,
  // to go back on a day near them; kept when it brings back more. On a regroup,
  // every such place (not when they asked to take something out, to add or for
  // a day trip, which can each take a place's room); otherwise a place of
  // another city that was on a day of the wrong one ("why are there Busan
  // sights in Seoul?"), for a day of its own city, unless they asked for
  // something to go for good: "replace them with Seoul sights" is a swap.
  const misplaced = placesAway(input.days, [], input.message, new Set(input.days.map((d) => d.day_number)));
  const gone = daysLeft.length === 0 ? takenOut(input.days, edits) : [];
  const lost =
    regroup && !asksToRemove(input.message) && !asksToAdd(input.message) && !asksForDayTrip(input.message)
      ? gone
      : asksToTakeOut(input.message)
        ? []
        : gone.filter((name) => misplaced.some((x) => x.activities.some((a) => a.name === name)));
  if (lost.length > 0 && Date.now() - startedAt < FILL_START_MS) {
    try {
      const now = withEdits(input.days, edits);
      // Each place that sat on a day of another city goes to its own city's days.
      const homes = [...new Set(misplaced.map((x) => x.other))]
        .map((city) => ({
          city,
          days: daysOfCity(input.days, city),
          names: lost.filter((name) => misplaced.some((x) => x.other === city && x.activities.some((a) => a.name === name))),
        }))
        .filter((h) => h.names.length > 0 && h.days.length > 0);
      // Only a day that takes one of them back: the answer once redid Day 8 instead.
      const back = readOutcome(
        input,
        await within(ask(`${buildPrompt({ ...input, days: now })}\n\n${lostPrompt(lost, homes)}`, 1), MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt)),
        cur,
      ).edits.filter((e) => e.day_number <= current && e.activities.some((a) => lost.includes(a.name)));
      const byDay = new Map(edits.map((e) => [e.day_number, e]));
      back.forEach((e) => {
        fromParts.add(e.day_number);
        byDay.set(e.day_number, e);
      });
      const filled = settle([...byDay.values()].sort((a, b) => a.day_number - b.day_number));
      if (takenOut(input.days, filled.edits).length < gone.length) ({ edits, away: leftInTheirCity } = filled);
    } catch (err) {
      console.warn("assistant-anon: asking for the places a change left off every day failed:", err instanceof Error ? err.message : err);
    }
  }

  // A rewritten day that holds a place another day keeps as it was, which they
  // didn't name: "yes" to Seoul places for Day 8 got Day 5's dinner at Gwangjang
  // Market again, and the retry kept it. One more ask for other places, kept
  // when the repeats are gone and nothing else is; otherwise a copy comes off
  // its day when the day keeps two places.
  const said = nameTokens(input.message);
  const named = (name: string) => {
    const [first] = nameTokens(name);
    return first !== undefined && said.some((s) => sameWord(first, s));
  };
  // A regroup has its own (withoutRepeats); a day of the change still to come may
  // be where a copy goes; and a copy on a day of another city is the one to move.
  const repeats =
    regroup || daysLeft.length > 0
      ? []
      : twinsOf(input.days, edits, []).filter(
          (t) => t.to <= current && !named(t.name) && !misplaced.some((x) => x.day === t.from && x.activities.some((a) => a.name === t.name)),
        );
  const stillRepeated = (list: DayEdit[]) => twinsOf(input.days, list, []).filter((t) => repeats.some((r) => r.name === t.name && r.to === t.to));
  if (repeats.length > 0 && Date.now() - startedAt < FILL_START_MS) {
    try {
      const now = withEdits(input.days, edits);
      const days = [...new Set(repeats.map((r) => r.to))];
      const again = readOutcome(
        input,
        await within(ask(`${buildPrompt({ ...input, days: now })}\n\n${repeatsPrompt(repeats)}`, 1), MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt)),
        cur,
      ).edits.filter((e) => days.includes(e.day_number));
      const byDay = new Map(edits.map((e) => [e.day_number, e]));
      again.forEach((e) => byDay.set(e.day_number, e));
      const fixed = settle([...byDay.values()].sort((a, b) => a.day_number - b.day_number));
      if (again.length > 0 && stillRepeated(fixed.edits).length === 0 && takenOut(input.days, fixed.edits).length <= takenOut(input.days, edits).length) {
        ({ edits, away: leftInTheirCity } = fixed);
      }
    } catch (err) {
      console.warn("assistant-anon: asking for other places than the repeated ones failed:", err instanceof Error ? err.message : err);
    }
  }
  for (const t of stillRepeated(edits)) {
    const day = edits.find((e) => e.day_number === t.to);
    const left = day ? day.activities.filter((a) => a.name !== t.name) : [];
    if (day && left.length >= 2) edits = edits.map((e) => (e === day ? { ...e, activities: left } : e));
  }
  // The repeats no longer on the day the reply may have named them for.
  const notRepeated = repeats
    .filter((r) => !stillRepeated(edits).some((t) => t.name === r.name && t.to === r.to))
    .map((r): PlaceOnDay => ({ name: r.name, day: r.from }));

  // A new name with two writing systems in one word ("Nam대mun") gets its
  // usual name, in the reply too (lib/ai/one-script-names.ts).
  let renames = new Map<string, string>();
  const glued = gluedNames(edits).filter((name) => !input.days.some((d) => d.activities.some((a) => a.name === name)));
  if (glued.length > 0 && Date.now() - startedAt < FILL_START_MS) {
    const named = await askForNames(input.destination, glued, resolveAiLanguage(input.locale));
    costUsd += named.costUsd;
    renames = renamesOf(glued, named.answer);
    edits = withNames(edits, renames);
  }

  // A longer trip goes as far as its new days came back. The rest are named,
  // to be asked for again; with none back, the trip keeps its length.
  let notAdded: number[] = [];
  const firstMissing = added.find((n) => !edits.some((e) => e.day_number === n));
  if (firstMissing !== undefined) {
    notAdded = added.filter((n) => n >= firstMissing);
    edits = edits.filter((e) => e.day_number < firstMissing);
    daysLeft = daysLeft.filter((n) => n < firstMissing);
    tripLength = firstMissing - 1 > current ? firstMissing - 1 : undefined;
    lengthRefused = tripLength === undefined;
  }
  // A restaurant the change put on two days gets another on the later one,
  // near the stop before it (change-repeats.ts), asked once while there's time.
  // A regroup has its own rule (withoutRepeats).
  const mealsWanted = regroup ? [] : changeRepeats(input.days, edits, { destination: input.destination, said: askedNow(input), later: daysLeft });
  // So does a sight it put on two days (change-sights.ts), asked for at the same time. One it brought to its own
  // city's day stays there: the day of the wrong city is the one to lose it.
  const sightsWanted = regroup
    ? []
    : changeSights(input.days, edits, { destination: input.destination, said: askedNow(input), later: daysLeft }).filter(
        (s) => !misplaced.some((x) => x.activities.some((a) => a.name === s.name)),
      );
  const otherSights =
    sightsWanted.length > 0 && Date.now() - startedAt < FILL_START_MS
      ? within(
          askForSights(sightsWanted, {
            language: resolveAiLanguage(input.locale),
            taken: sightNames([...input.days, ...withEdits(input.days, edits)]),
            asked: askedNow(input),
          }),
          MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt),
        ).catch((err) => {
          console.warn("assistant-anon: asking for other sights than the repeated ones failed:", err instanceof Error ? err.message : err);
          return null;
        })
      : null;
  let mealsDone: ChangeRepeat[] = [];
  if (mealsWanted.length > 0 && Date.now() - startedAt < FILL_START_MS) {
    try {
      const other = await within(
        askForReplacements(mealsWanted, {
          budgetTier: input.facts?.budgetTier,
          diets: input.facts?.dietary,
          language: resolveAiLanguage(input.locale),
          taken: placesToEat(withEdits(input.days, edits)),
          asked: askedNow(input),
        }),
        MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt),
      );
      costUsd += other.costUsd;
      ({ edits, done: mealsDone } = withChangeReplacements(input.days, edits, mealsWanted, other.answer));
    } catch (err) {
      console.warn("assistant-anon: asking for other restaurants than the repeated ones failed:", err instanceof Error ? err.message : err);
    }
  }
  const sightsAnswer = await otherSights;
  let sightsDone: ChangeSight[] = [];
  if (sightsAnswer) {
    costUsd += sightsAnswer.costUsd;
    ({ edits, reply, done: sightsDone } = withOtherSights(input.days, { edits, reply }, sightsWanted, sightsAnswer.answer));
  }
  // A longer trip's days that came back with no dinner get one from the plan's own dinner step, near each day's last
  // place (longer-dinners.ts), asked once while there's time.
  const newDayDinners = longerTripDinners({ ...input, said: askedNow(input) }, withEdits(input.days, edits), edits, tripLength);
  // A changed day that lost its lunch or dinner unasked gets it back (kept-meals.ts); a cheaper trip's dinner is asked
  // for first with those, as an inexpensive one, and so is the dinner of a day whose place the change has for another
  // meal. A regroup plans its days anew.
  const agreedTo = isConfirmation(input.message) ? ((input.history ?? []).at(-1)?.text ?? "") : "";
  const dropped = regroup
    ? []
    : droppedMeals(input.days, edits, { said: `${askedNow(input)}\n${agreedTo}`, message: input.message, reply });
  const cheaper = asksForCheaper(input.message);
  const limit = statedLimit(input.message);
  const early = !!input.facts && eatsEarly(input.facts);
  const another = dinnersToAsk(
    newDayDinners.days,
    cheaper ? dropped : dropped.filter((d) => d.taken),
    input.destination,
    early,
  );
  const dinnersWanted = { days: newDayDinners.days, wanted: [...newDayDinners.wanted, ...another] };
  // A changed day left with fewer sights and hours of nothing gets one more place, asked for beside the dinners.
  const opened = regroup
    ? []
    : gapsOpened(
        {
          before: input.days,
          changed: withEdits(dinnersWanted.days, withMealsBack(edits, dropped).edits),
          edits,
          said: `${askedNow(input)}\n${agreedTo}`,
          message: input.message,
        },
        input.destination,
        input.facts?.pace,
        { dinners: dinnersWanted.wanted, early },
      );
  const forGaps =
    opened.length > 0 && Date.now() - startedAt < FILL_START_MS
      ? within(
          askForGapStops(opened, {
            language: resolveAiLanguage(input.locale),
            taken: sightNames([...input.days, ...dinnersWanted.days]),
            asked: agreedTo || input.message,
          }),
          MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt),
        ).catch((err) => {
          console.warn("assistant-anon: asking for places for the opened hours failed:", err instanceof Error ? err.message : err);
          return null;
        })
      : null;
  let longerDinners: AssistResult["longerDinners"];
  if (dinnersWanted.wanted.length > 0 && Date.now() - startedAt < FILL_START_MS) {
    try {
      const dinners = await within(
        askForDinners(dinnersWanted.wanted, {
          budgetTier: cheaper && another.length > 0 ? "budget" : input.facts?.budgetTier,
          diets: input.facts?.dietary,
          language: resolveAiLanguage(input.locale),
          taken: placesToEat(dinnersWanted.days),
        }),
        MORE_DAYS_DEADLINE_MS - (Date.now() - startedAt),
      );
      costUsd += dinners.costUsd;
      const fed = withLongerTripDinners(edits, dinnersWanted, dinners.answer);
      edits = fed.edits;
      longerDinners = { asked: dinnersWanted.wanted.length, added: fed.added };
    } catch (err) {
      console.warn("assistant-anon: asking for dinners on the changed days failed:", err instanceof Error ? err.message : err);
    }
  }
  const kept = withMealsBack(edits, dropped);
  edits = kept.edits;
  const gapsAnswer = await forGaps;
  let gapsFilled = 0;
  if (gapsAnswer) {
    costUsd += gapsAnswer.costUsd;
    const full = withGapsFilled(withEdits(dinnersWanted.days, edits), opened, gapsAnswer.answer);
    edits = edits.map((e) => ({ ...e, activities: full.days.find((d) => d.day_number === e.day_number)?.activities ?? e.activities }));
    gapsFilled = full.filled;
  }
  // A changed day that still plans past a time the traveller gave, after the
  // correction, is held to it here, and the reply says what moved, was cut or
  // came out. The plan's own way home is only its guess at when they leave: a
  // day that still plans past it, or anything else that can't fit, is named,
  // rather than left for the airport.
  // A stop for the sunset the change put at another hour goes to its day's sunset, then a visit it put outside its
  // place's listed hours goes inside them, as the plan's own do, unless the message gives a time: theirs keeps the
  // last word, as do the times they travel at, held next. The sunset step moves a stop only to a time inside its
  // place's hours, and the hours step leaves alone a stop for the sunset that keeps them: neither undoes the other.
  const timeGiven = TELLS_TIME.test(input.message);
  const travelDays = outcome.travelTimes.map((t) => t.day);
  const sun = timeGiven ? null : sunsetOnEdits(edits, input, travelDays);
  if (sun) edits = sun.days;
  const inHours = timeGiven ? null : hoursOnEdits(edits, input, travelDays);
  if (inHours) edits = inHours.days;
  // A changed day far from where the trip is based gets its way there and back, as a new plan's days do, once its
  // visits keep their hours (day-trip-edits.ts), unless the message gives a time: theirs keeps the last word. When
  // they leave on the last day (morning, afternoon or evening, as they answered) that day may be the way home.
  const dayTrips = timeGiven
    ? null
    : dayTripsOnEdits(edits, input, {
        tripLength,
        travelDays,
        currency: planCurrency(input.days),
        language: resolveAiLanguage(input.locale),
        leaving: !!input.facts?.departure,
      });
  if (dayTrips) edits = dayTrips.days;
  const held = fitTravelTimes(edits, outcome.travelTimes);
  edits = held.edits;
  const outsideTimes = outsideTravelTimes(edits, withPlanDeparture(outcome.travelTimes, input.days, tripLength));
  // A list that still came back short says what's missing, whatever the reply claims.
  const listMissing = daysLeft.length === 0 ? missingFromList(input, edits) : [];

  // A day's summary that gives a fixed plan the rule kept another time ("before your 19:00 flight") is the card's
  // claim too: it goes, as the reply's does.
  if (lockedDays.length > 0) {
    edits = edits.map((e) => {
      const kept = lockedDays.filter((d) => d.dayNumber === e.day_number);
      return kept.length > 0 && e.summary ? { ...e, summary: withoutFixedPlanClaims(e.summary, kept, input.destination) } : e;
    });
  }

  const currency = currencyRequested(input.message) ?? undefined;
  // The count from the dates, when the reply gives another or a cut was turned down.
  const span = tripSpan(input.days, input.startDate);
  const dayCount = span && (keptLength || countsWrong(input, reply, tripLength)) ? span : undefined;
  const renamed = [...renames].reduce((text, [from, to]) => text.split(from).join(to), reply);
  const finalReply = composeReply({
    reply: tripLength === undefined ? wholeChange(renamed, firstPart, edits.length, current) : renamed,
    edits,
    tripLength,
    lockedDays,
    lengthRefused,
    locale: input.locale,
    destination: input.destination,
    currentDays: current,
    currency,
    autoApplied: input.autoApply,
    ownLead: input.ownLead,
    costs: planCosts(input.days, input.display),
    costsAfter: planCosts(withEdits(input.days, edits), input.display),
    askedCheaper: (cheaper || limit !== null) && inOneCurrency([...input.days, ...withEdits(input.days, edits)]),
    limit,
    daysLeft,
    // Taking something out, or a regroup, leaves a day that didn't need it as it was. Asked for every day, a swap
    // ("cambia tutti i giorni") doesn't.
    wholeTrip:
      tripLength === undefined &&
      !regroup &&
      !apart &&
      (everyDay ? !asksToTakeOut(input.message) : !asksToRemove(input.message) && edits.length > 1 && claimsEveryDay(reply)),
    notAdded,
    outsideTimes,
    hoursChanges: inHours?.changes,
    sunsetMoves: sun?.moves,
    timesFitted: held.fits,
    askedForMoreDays: asksForMoreDays(input.message, input.days.length),
    // Unless they asked for something to go for good: a swap can take out more than they named.
    takenOut: input.explainRemovals && !asksToTakeOut(input.message) ? takenOut(input.days, edits) : [],
    offersElsewhere: outcome.elsewhere.length > 0,
    listMissing,
    dayCount,
    startsLater: keptLength && dropsFirstDate(input),
    cityKept: leftInTheirCity,
    // Asked to regroup, they expect places to move.
    cityMoved: regroup ? [] : movedToTheirCity(input.days, edits, misplaced),
    // A sight kept on a day the change leaves as it was: the reply names it for the day that now holds another.
    notRepeated: [
      ...notRepeated,
      ...[...mealsDone, ...sightsDone.filter((s) => !edits.some((e) => e.day_number === s.keptOn))].map(
        (m): PlaceOnDay => ({ name: m.name, day: m.keptOn }),
      ),
    ],
    listedHeld: listedElsewhere(input, edits),
    // Only the ones the change still holds, at the shortest.
    shortest: [...new Set(shortest)].filter((name) =>
      edits.some((e) => e.activities.some((a) => a.name === name && a.duration_minutes === SHORTEST_STOP_MINUTES)),
    ),
    ...(capped ? { tripCap: { max: maxTripDays(input.days), days: current } } : {}),
    budgetUnshown: unshownBudgetClaim(reply, theirWords(input)),
    theirs: theirWords(input),
    // The trip page has the "Getting around" switch; the planner's screen has none.
    aboutGettingAround: input.ownLead === true && asksAboutGettingAround(input.message),
    // The planner's first step asks who's coming; the trip page has no such step.
    childrenComing: input.ownLead !== true && tellsChildrenComing(input.message),
  });

  return {
    reply: finalReply,
    edits,
    tripLength,
    currency,
    ...(outcome.elsewhere.length > 0 ? { elsewhere: outcome.elsewhere } : {}),
    ...(corrected ? { corrected } : {}),
    ...(mealsWanted.length > 0 ? { mealRepeats: { found: mealsWanted.length, replaced: mealsDone.length } } : {}),
    ...(sightsWanted.length > 0 ? { sightRepeats: { found: sightsWanted.length, replaced: sightsDone.length } } : {}),
    ...(longerDinners ? { longerDinners } : {}),
    ...(dropped.length > 0 ? { mealsKept: { dropped: dropped.length, back: kept.back } } : {}),
    ...(opened.length > 0 ? { gapsOpened: { found: opened.length, filled: gapsFilled } } : {}),
    ...(sun && sun.found > 0 ? { sunStops: { found: sun.found, onTime: sun.onTime, moved: sun.moved, left: sun.left } } : {}),
    ...(inHours && inHours.checked > 0
      ? { visitHours: { checked: inHours.checked, outside: inHours.outside, moved: inHours.moved, shortened: inHours.shortened, left: inHours.left } }
      : {}),
    ...(dayTrips && dayTrips.found > 0 ? { dayTrips: { found: dayTrips.found, added: dayTrips.added } } : {}),
    meta: { model: modelId, costUsd, generationTimeMs: Date.now() - startedAt },
  };
}
