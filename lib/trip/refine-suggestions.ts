/**
 * Itinerary-derived refine suggestions for the result-page assistant.
 *
 * WHY THIS EXISTS: sessions that refine their plan are the ones that keep it,
 * and generic chips don't move that. So the prompt is about THIS trip instead
 * of any trip: "Make day 1 more relaxed" is wallpaper; "Day 3 has 6 stops —
 * lighten it?" is an observation about your plan.
 *
 * Pure, so it can be unit-tested against real itineraries.
 * Returns i18n descriptors, never prose — the panel renders them.
 */
import type { ItineraryDay } from "@/types";
import { isDayStop, isOverpacked, lightenDayRequest, normalizePace, sumPlannedMinutes } from "@/lib/trip/pace";

export interface RefineSuggestion {
  /** i18n key suffix under `assistant.dyn.*`. */
  key: "busyDay" | "lightDay" | "noFood" | "longGap";
  /** ICU params for that key. */
  params: Record<string, string | number>;
  /**
   * The literal message sent to the assistant when tapped. Kept separate from
   * the label: the label is UI copy, this is the instruction the model gets.
   */
  prompt: string;
}

/** A day is "light" at or below this many activities, excluding fully-anchored days. */
const LIGHT_THRESHOLD = 2;
/** A day whose few stops fill this many minutes isn't empty: a ride between cities, a full-day tour. */
const LIGHT_DAY_FULL_MINUTES = 300;

const filledMinutes = (day: ItineraryDay) =>
  (day.activities ?? []).reduce((sum, a) => sum + (typeof a.duration_minutes === "number" && a.duration_minutes > 0 ? a.duration_minutes : 0), 0);
/** A between-activities gap reads as "dead time" from this many minutes. */
export const LONG_GAP_MINUTES = 180;

/** "HH:MM" → minutes since midnight, or null on anything unparseable. */
function parseStartMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

interface DayGap {
  fromName: string;
  toName: string;
  gapMinutes: number;
}

/**
 * The longest between-activities idle stretch in a day, or null when
 * nothing qualifies. Skips pairs where either side has an unparseable
 * start_time or a missing duration — better silent than wrong.
 */
function findLongGap(day: ItineraryDay): DayGap | null {
  const acts = day.activities ?? [];
  let longest: DayGap | null = null;
  for (let i = 0; i < acts.length - 1; i++) {
    const start = parseStartMinutes(acts[i].start_time);
    const nextStart = parseStartMinutes(acts[i + 1].start_time);
    const duration = typeof acts[i].duration_minutes === "number" ? acts[i].duration_minutes : null;
    if (start === null || nextStart === null || duration === null || duration <= 0) continue;
    const gap = nextStart - (start + duration);
    if (gap >= LONG_GAP_MINUTES && (longest === null || gap > longest.gapMinutes)) {
      longest = { fromName: acts[i].name, toName: acts[i + 1].name, gapMinutes: gap };
    }
  }
  return longest;
}

// Generated plans type a meal loosely ("foodie", "food_market", "restaurante",
// "meal"), so the type is read for what it says rather than matched to a list.
const FOOD_TYPE = /food|restaur|ristorant|caf[eé]|meal|bakery|brunch|bistro|tapas|\bbar\b|\bpub\b/i;

function isFood(a: { type?: string; name?: string }): boolean {
  if (FOOD_TYPE.test(a.type ?? "")) return true;
  return /breakfast|lunch|dinner|trattoria|restaurant|caf[eé]|tapas|market/i.test(a.name ?? "");
}

/** Days built entirely from anchors are the traveller's own — never suggest changing them. */
function isFullyAnchored(day: ItineraryDay): boolean {
  const acts = day.activities ?? [];
  return acts.length > 0 && acts.every((a) => (a as { locked?: boolean }).locked === true);
}

/**
 * Derive up to `max` suggestions specific to this itinerary.
 *
 * Ordered by how concrete the observation is: an over-full day is the most
 * legible complaint a traveller has about a generated plan, so it leads.
 * Returns [] when nothing specific applies — the caller falls back to the
 * static chips rather than inventing a problem the plan doesn't have.
 * `pace`: the trip's, as the plan's own note on a packed day reads it. `travel`: when they arrive and leave, as the
 * planner asks: two stops aren't few on the day they get in at night or leave in the morning.
 */
export function deriveRefineSuggestions(
  days: ItineraryDay[] | null | undefined,
  max = 3,
  pace?: unknown,
  travel: { arrival?: unknown; departure?: unknown } = {}
): RefineSuggestion[] {
  const usable = (days ?? []).filter((d) => !isFullyAnchored(d));
  if (usable.length === 0) return [];
  const first = days?.[0];
  const last = days?.at(-1);
  const arrives = (...when: unknown[]) => (d: ItineraryDay) => d === first && when.includes(travel.arrival);
  const leaves = (...when: unknown[]) => (d: ItineraryDay) => d === last && when.includes(travel.departure);

  const out: RefineSuggestion[] = [];

  // 1. The day the plan's own note calls packed (lib/trip/pace.ts isOverpacked, at the trip's pace), the one with
  // the most hours planned: its own stops counted and asked about as the note's button asks.
  const packed = usable.filter((d) => isOverpacked(d.activities, normalizePace(pace)));
  if (packed.length > 0) {
    const busiest = packed.reduce((a, b) => (sumPlannedMinutes(b.activities) > sumPlannedMinutes(a.activities) ? b : a));
    out.push({
      key: "busyDay",
      params: { day: busiest.day_number, count: (busiest.activities ?? []).filter(isDayStop).length },
      prompt: lightenDayRequest(busiest.day_number, busiest.activities),
    });
  }

  // 2. A day with no food stop — a concrete, obviously-fixable omission.
  const foodless = usable.find(
    (d) =>
      (d.activities?.length ?? 0) > 0 &&
      !(d.activities ?? []).some(isFood) &&
      !arrives("night")(d) &&
      !leaves("morning")(d)
  );
  if (foodless) {
    out.push({
      key: "noFood",
      params: { day: foodless.day_number },
      prompt: `Day ${foodless.day_number} has nowhere to eat. Add a good local food stop.`,
    });
  }

  // 3. A long dead gap inside a day. Concrete and checkable: the traveller
  // can see the 4-hour hole between the museum and dinner.
  for (const d of usable) {
    const gap = findLongGap(d);
    if (gap) {
      const hours = Math.round(gap.gapMinutes / 60);
      out.push({
        key: "longGap",
        params: { day: d.day_number, hours },
        prompt: `Day ${d.day_number} has about ${hours} hours of dead time between ${gap.fromName} and ${gap.toName}. Fill the gap with something nearby.`,
      });
      break; // one gap suggestion is enough — the chips row is small
    }
  }

  // 4. A suspiciously empty day: few stops, and not a day those few fill.
  const light = usable.find(
    (d) =>
      (d.activities?.length ?? 0) > 0 &&
      (d.activities?.length ?? 0) <= LIGHT_THRESHOLD &&
      filledMinutes(d) < LIGHT_DAY_FULL_MINUTES &&
      !arrives("afternoon", "evening", "night")(d) &&
      !leaves("morning", "afternoon")(d)
  );
  if (light) {
    out.push({
      key: "lightDay",
      params: { day: light.day_number, count: light.activities?.length ?? 0 },
      prompt: `Day ${light.day_number} looks empty. Add a couple more things worth doing.`,
    });
  }

  return out.slice(0, max);
}
