/**
 * POST /api/ai/assistant-anon — Q&A + day-scoped EDIT assistant for the
 * ANONYMOUS generation-result view (pre-save, no auth, no persisted trip).
 *
 * Supersedes /api/ai/concierge-anon (read-only). Same unauthenticated, no-DB
 * model with identical abuse guards (mirrored from the since-retired /api/ai/decide): per-IP +
 * burst limiters (fail-open), prompt-injection scan, shared Gemini kill-switch,
 * cost logging, NO user quota. The client applies any proposed edit to the
 * in-memory itinerary on confirm — the server never mutates anything.
 */
import { NextRequest } from "next/server";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { createRateLimiter } from "@/lib/api/rate-limit";
import { checkApiAccess, logApiCall } from "@/lib/api-gateway";
import { withinAnonDailyLimit } from "@/lib/ai/anon-daily-limit";
import { assistTrip } from "@/lib/ai/assistant/engine";
import { readTripFacts } from "@/lib/ai/assistant/trip-facts";
import { MAX_TRIP_DAYS_MULTI } from "@/lib/ai/assistant/structural";
import { placeLabel } from "@/lib/ai/assistant/elsewhere";
import { carNote } from "@/lib/ai/assistant/drive-rides";
import { sunStopsLog } from "@/lib/ai/sun-stops";
import { visitHoursLog } from "@/lib/ai/assistant/hours-edits";
import { GeminiCostMeter } from "@/lib/ai/gemini-cost";
import { createAdminClient } from "@/lib/supabase/admin";
import { signedInUserId } from "@/lib/supabase/server";
import type { ItineraryDay } from "@/types";
import { readJsonBody } from "@/lib/api/json-body";
import { PLAN_NAME_MAX_LENGTH } from "@/lib/trips/request-limits";
import { isModelOutOfCredit } from "@/lib/ai/model-outage";

// Fire-and-forget observability write (anon_assistant_logs, service-role
// only). The anon assistant is the highest-traffic AI surface; without this
// its refusal and friction patterns would be invisible in our data, while the
// signed-in assistant persists to ai_conversations. Never blocks or fails the
// response.
//
// waitUntil, not a dangling promise: a dangling insert lands only if the
// instance happens to serve another request, so some turns would never reach
// the table.
function logAnonExchange(row: {
  session_id?: string;
  locale?: string;
  destination: string;
  user_message: string;
  reply?: string;
  edit?: unknown;
  error?: string;
}) {
  try {
    const admin = createAdminClient();
    waitUntil(
      Promise.resolve(admin.from("anon_assistant_logs").insert(row)).then(({ error }) => {
        if (error) {
          console.warn("[assistant-anon] log insert failed:", error.message);
        }
      })
    );
  } catch (e) {
    console.warn(
      "[assistant-anon] log skipped:",
      e instanceof Error ? e.message : e
    );
  }
}

// 60s, not the 30s default: Gemini edit round-trips occasionally exceed 30s
// and would die as "Vercel Runtime Timeout Error". generate/stream uses 120s;
// assistant replies are smaller, so 60s covers the tail without doubling
// worst-case compute cost.
export const maxDuration = 60;

// Anon abuse limiters. Slightly tighter per-IP than the read-only concierge
// because an edit round-trip is a bit pricier (~$0.0006) and produces content.
const assistIpLimiter = createRateLimiter("anon-assistant", 30, 24 * 60 * 60 * 1000);
const assistBurstLimiter = createRateLimiter("anon-assistant-burst", 5, 60 * 1000);
// Signed-in travellers use this same assistant in the wizard, and heavy
// editors send a dozen or more messages a trip. Capped per IP like
// strangers, they would be told to "sign up (it's free)"; they get their own
// allowance, keyed by account, with a true message.
const assistUserLimiter = createRateLimiter("assistant-signed-in", 150, 24 * 60 * 60 * 1000);
const assistUserBurstLimiter = createRateLimiter("assistant-signed-in-burst", 12, 60 * 1000);

const BodySchema = z.object({
  // People paste a whole day's plan ("day 3 - Route Quito → Cotopaxi…"), and answer
  // the assistant's questions in a word: "sì", "ok", "2".
  message: z.string().trim().min(1).max(1500),
  destination: z.string().trim().min(1).max(PLAN_NAME_MAX_LENGTH),
  tripTitle: z.string().trim().min(1).max(PLAN_NAME_MAX_LENGTH),
  days: z.array(z.unknown()).min(1).max(MAX_TRIP_DAYS_MULTI),
  startDate: z.string().trim().max(10).optional(),
  endDate: z.string().trim().max(10).optional(),
  locale: z.string().trim().max(10).optional(),
  // The conversation so far, so "yes" and "No I mean…" can be understood:
  // the last six messages, and before them up to ten of the traveller's own.
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(2000) }))
    .max(20)
    .optional(),
  // The page applies edits on arrival (with Undo) rather than waiting for Apply.
  autoApply: z.boolean().optional(),
  // The currency the page shows prices in, and one unit of the plan's in it.
  display: z
    .object({ currency: z.string().regex(/^[A-Z]{3}$/), rate: z.number().positive().max(1_000_000) })
    .optional(),
  // The planner's answers the plan was made with (who's coming, pace, budget, diet): read by readTripFacts,
  // which keeps only what each may be, so a stray value never refuses the request.
  trip: z.unknown().optional(),
  // The route offered last in this conversation, not planned yet: checked as a route is (readRoute), and dropped when
  // it isn't one.
  offeredRoute: z.unknown().optional(),
});

const INJECTION_RE =
  /\b(ignore (all |the )?(previous|above|prior)|disregard (the |all )?(above|previous|prior)|system prompt|you are now|forget (everything|your)|new instructions?)\b/i;

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  const { body: raw, invalidBody } = await readJsonBody<unknown>(request);
  if (invalidBody) return invalidBody;

  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return errors.badRequest("Invalid assistant payload", { issues: parsed.error.issues });
  }
  const body = parsed.data;

  if (INJECTION_RE.test(body.message)) {
    return errors.badRequest(
      "Ask me anything about your trip, or tell me what you'd like to change."
    );
  }

  const access = await checkApiAccess("gemini");
  if (!access.allowed) {
    return errors.serviceUnavailable(
      access.message || "The assistant is taking a short break — try again shortly."
    );
  }

  const sessionId = request.cookies.get("mt_session_id")?.value || undefined;
  // Signed in or not, the assistant answers; the account only picks the allowance.
  const userId = await signedInUserId();
  const limited = (reason: string) => {
    // Logged, so a traveller hitting the cap is visible in monitoring.
    waitUntil(
      logApiCall({
        apiName: "gemini",
        endpoint: "/api/ai/assistant-anon",
        status: 429,
        responseTimeMs: Date.now() - startedAt,
        cacheHit: false,
        costUsd: 0,
        exactCost: true,
        error: reason,
        userId: userId ?? undefined,
      }).catch(() => undefined)
    );
  };
  if (userId) {
    const dayOk = await assistUserLimiter.check(request, userId).catch(() => ({ allowed: true, remaining: 0 }));
    if (!dayOk.allowed) {
      limited("daily cap (signed in)");
      // "reason" picks the panel's localized message (the text is for logs).
      return errors.rateLimit("Daily assistant limit reached (signed in).", { reason: "daily_user" });
    }
    const burstOk = await assistUserBurstLimiter.check(request, userId).catch(() => ({ allowed: true, remaining: 0 }));
    if (!burstOk.allowed) {
      limited("burst (signed in)");
      return errors.rateLimit("Too many messages in a minute.", { reason: "burst" });
    }
  } else {
    const ipOk = await assistIpLimiter
      .check(request)
      .catch(() => ({ allowed: true, remaining: 0 }));
    if (!ipOk.allowed) {
      limited("daily cap (per IP)");
      return errors.rateLimit("Daily assistant limit reached (per IP).", { reason: "daily_anon" });
    }
    const burstOk = await assistBurstLimiter
      .check(request, sessionId)
      .catch(() => ({ allowed: true, remaining: 0 }));
    if (!burstOk.allowed) {
      limited("burst");
      return errors.rateLimit("Too many messages in a minute.", { reason: "burst" });
    }
    if (!(await withinAnonDailyLimit())) {
      limited("daily limit (everyone)");
      return errors.rateLimit("Daily assistant limit reached (everyone).", { reason: "daily_anon" });
    }
  }

  // Both attempts are billed, including a failed pair (non-JSON twice).
  const geminiCost = new GeminiCostMeter();
  try {
    const result = await geminiCost.run(() =>
      assistTrip({
        message: body.message,
        destination: body.destination,
        tripTitle: body.tripTitle,
        days: body.days as ItineraryDay[],
        startDate: body.startDate,
        endDate: body.endDate,
        locale: body.locale,
        history: body.history,
        autoApply: body.autoApply,
        display: body.display,
        facts: readTripFacts(body.trip),
        explainRemovals: true,
        // The wizard plans another place anew when the traveller picks one.
        canPlanElsewhere: true,
        // And, with multi-city on, a new route.
        canPlanRoute: process.env.NEXT_PUBLIC_MULTI_CITY_ENABLED === "true",
        offeredRoute: body.offeredRoute,
      })
    );
    waitUntil(logApiCall({
      apiName: "gemini",
      endpoint: "/api/ai/assistant-anon",
      status: 200,
      responseTimeMs: Date.now() - startedAt,
      cacheHit: false,
      costUsd: geminiCost.usd,
      exactCost: true,
      userId: userId ?? undefined,
    }).catch(() => undefined));
    logAnonExchange({
      session_id: sessionId,
      locale: body.locale,
      destination: body.destination,
      user_message: body.message,
      reply: result.reply,
      // day_number stays the first edited day, so existing queries still read it.
      edit:
        result.edits.length > 0 || result.tripLength !== undefined || result.currency || result.elsewhere || result.route || result.corrected
          ? {
              day_number: result.edits[0]?.day_number ?? null,
              days: result.edits.map((e) => e.day_number),
              trip_length: result.tripLength ?? null,
              ...(result.currency ? { currency: result.currency } : {}),
              ...(result.elsewhere ? { elsewhere: result.elsewhere.map(placeLabel) } : {}),
              ...(result.route ? { route: result.route.map((s) => `${placeLabel(s)}: ${s.days}`) } : {}),
              ...(result.corrected ? { corrected: result.corrected } : {}),
              ...(result.mealRepeats ? { meal_repeats: result.mealRepeats } : {}),
              ...(result.sightRepeats ? { sight_repeats: result.sightRepeats } : {}),
              ...(result.longerDinners ? { longer_dinners: result.longerDinners } : {}),
              ...(result.mealsKept ? { meals_kept: result.mealsKept } : {}),
              ...(result.gapsOpened ? { gaps_opened: result.gapsOpened } : {}),
              ...(result.sunStops ? sunStopsLog(result.sunStops) : {}),
              ...(result.visitHours ? visitHoursLog(result.visitHours) : {}),
              ...(result.dayTrips ? { day_trips: result.dayTrips } : {}),
              ...(body.autoApply && (result.edits.length > 0 || result.tripLength !== undefined) ? { auto_applied: true } : {}),
            }
          : undefined,
    });
    return apiSuccess({
      reply: result.reply,
      edits: result.edits,
      tripLength: result.tripLength,
      currency: result.currency,
      elsewhere: result.elsewhere,
      route: result.route,
      // Planned anew along it from their answers, not from this conversation: that they go by car goes with it.
      routeNote: result.route
        ? carNote(
            [body.message, ...[...(body.history ?? [])].reverse().flatMap((t) => (t.role === "user" ? [t.text] : []))],
            [...result.route.map((s) => s.name), ...(body.days as ItineraryDay[]).flatMap((d) => (d.city ? [d.city.split(",")[0]] : []))],
          )
        : undefined,
    });
  } catch (err) {
    console.error("[assistant-anon] error:", err);
    logAnonExchange({
      session_id: sessionId,
      locale: body.locale,
      destination: body.destination,
      user_message: body.message,
      error: err instanceof Error ? err.message : "unknown",
    });
    waitUntil(logApiCall({
      apiName: "gemini",
      endpoint: "/api/ai/assistant-anon",
      status: 500,
      responseTimeMs: Date.now() - startedAt,
      cacheHit: false,
      costUsd: geminiCost.usd,
      exactCost: true,
      error: err instanceof Error ? err.message : "unknown",
      userId: userId ?? undefined,
    }).catch(() => undefined));
    if (isModelOutOfCredit(err)) return errors.modelOutage();
    // The panel shows its own localized text for a 500 (big multi-day asks
    // are the ones that fail, so it suggests one or two days at a time).
    return errors.internal("Assistant request failed.", "assistant-anon");
  }
}
