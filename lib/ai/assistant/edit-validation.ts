/**
 * What the model's reply becomes before anyone reads it: its revised days checked
 * against the trip, and every activity given the fields the views need.
 */

import { isLockedActivity, lockedActivityNames } from "@/lib/ai/anchors-core";
import { maxTripDays } from "@/lib/ai/assistant/structural";
import type { Activity, ItineraryDay } from "@/types";
import { normalizeActivityType } from "@/lib/trip/activity-type";
import { SAME_ACTIVITY, nameTokens, sameActivityScore, sameWord } from "./saved-activities";
import { toldClockTimes } from "./message-asks";
import { determineTimeSlot } from "@/lib/utils/activity-id";
import { knownPoints, stopLocation } from "./stop-location";

const VALID_TIME_SLOTS = new Set(["morning", "afternoon", "evening"]);
const VALID_TIERS = new Set(["free", "budget", "moderate", "expensive"]);

export interface DayEdit {
  /** 1-based day number this edit replaces (or adds, with a longer trip). */
  day_number: number;
  /** One-line, human-readable summary of what changed. */
  summary: string;
  /** Normalized full activities for the revised day. */
  activities: Activity[];
  /** Optional revised day theme. */
  theme?: string;
  /** Multi-city trips: the city this day now takes place in. */
  city?: string;
}

/**
 * The panel shows replies as plain text, so Markdown would print as asterisks:
 * "**Costo attività:**", "*   Voli…". Bold is dropped and bullets become "- ".
 */
export function plainText(reply: string): string {
  return reply.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^[ \t]*[*•][ \t]+/gm, "- ");
}

export function str(v: unknown, fallback: string): string {
  return typeof v === "string" && v.trim() ? v : fallback;
}
export function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** A start time as "HH:MM" (read from "9:30 AM" or "21h30" too), or null. */
export function clockTime(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase();
  const hm = (h: number, m: number) => (h < 24 && m < 60 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : null);
  if (/^\d{1,2}:\d{2}$/.test(s)) return hm(Number(s.split(":")[0]), Number(s.split(":")[1])) && s;
  const ampm = /^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s*m\.?$/.exec(s);
  if (ampm && Number(ampm[1]) >= 1 && Number(ampm[1]) <= 12) {
    return hm((Number(ampm[1]) % 12) + (ampm[3] === "p" ? 12 : 0), Number(ampm[2] ?? 0));
  }
  const h = /^(\d{1,2})h(\d{2})?$/.exec(s);
  return h ? hm(Number(h[1]), Number(h[2] ?? 0)) : null;
}

/** The shortest a stop can be: a street or a passage on a walk still takes a few minutes. */
export const SHORTEST_STOP_MINUTES = 5;

/** `raised` collects the names of stops asked for shorter than the shortest a stop can be. */
function normalizeActivity(raw: unknown, idx: number, cur: string, known: { lat: number; lng: number }[], raised: string[]): Activity | null {
  const a = (raw ?? {}) as Record<string, unknown>;
  const name = typeof a.name === "string" ? a.name.trim() : "";
  if (!name) return null; // no name → unrenderable, drop
  const coordinates = stopLocation(a.coordinates, known);
  const slot = VALID_TIME_SLOTS.has(String(a.time_slot))
    ? String(a.time_slot)
    : idx === 0
      ? "morning"
      : idx === 1
        ? "afternoon"
        : "evening";
  const costRaw = (a.estimated_cost ?? {}) as Record<string, unknown>;
  const tier = VALID_TIERS.has(String(costRaw.tier)) ? String(costRaw.tier) : "moderate";
  const minutes = Math.round(num(a.duration_minutes, 90));
  if (minutes < SHORTEST_STOP_MINUTES) raised.push(name);
  return {
    time_slot: slot,
    // A real slot-based fallback (never "") so downstream iCal export can't
    // produce a corrupt DTSTART when the model omits start_time.
    start_time: clockTime(a.start_time) ?? (slot === "morning" ? "09:00" : slot === "afternoon" ? "13:00" : "19:00"),
    duration_minutes: Math.max(SHORTEST_STOP_MINUTES, minutes),
    name,
    type: normalizeActivityType(a.type, name),
    description: str(a.description, ""),
    location: str(a.location, ""),
    estimated_cost: {
      amount: Math.max(0, Math.round(num(costRaw.amount, 0))),
      currency: str(costRaw.currency, cur),
      tier,
    },
    tips: Array.isArray(a.tips) ? (a.tips as unknown[]).map(String).slice(0, 4) : [],
    booking_required: a.booking_required === true,
    ...(coordinates ? { coordinates } : {}),
  } as Activity;
}

const minutes = (time: unknown) => {
  const t = clockTime(time);
  return t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : 0;
};

/**
 * The time a reply moved a fixed plan to, when the traveller asked for it: the message names the plan and gives
 * that very time ("metti il check-in alle 15.00"). The traveller set the plan, so their own words change it.
 */
function retimedBy(told: string): (fixed: Activity, copy: Activity) => string | null {
  const times = toldClockTimes(told);
  if (times.length === 0) return () => null;
  const words = nameTokens(told);
  return (fixed, copy) => {
    const at = clockTime(copy.start_time);
    if (!at || !times.includes(at)) return null;
    return nameTokens(fixed.name ?? "").some((w) => words.some((t) => sameWord(w, t))) ? at : null;
  };
}

/**
 * An edited day's activities around its fixed plans. Each stays as stored, at
 * its time: the traveller set it, and only they change it (anchors-core), which
 * they do by naming it and giving it a time (`retimed`). The reply's own copy of
 * a fixed plan gives way to it, on its day or any other. The fixed plans the
 * reply took out, moved or copied go into `moved`.
 */
function aroundFixedPlans(
  activities: Activity[],
  own: Activity[],
  others: Activity[],
  moved: Activity[],
  retimed: (fixed: Activity, copy: Activity) => string | null
): Activity[] {
  const kept: Activity[] = [];
  const out: Activity[] = [];
  for (const a of activities) {
    const fixed = [...own, ...others].find((f) => sameActivityScore(f, a) >= SAME_ACTIVITY);
    if (!fixed) out.push(a);
    else if (!own.includes(fixed)) moved.push(fixed);
    else if (!kept.includes(fixed) && clockTime(a.start_time) === clockTime(fixed.start_time)) {
      out.push(fixed);
      kept.push(fixed);
    } else if (!kept.includes(fixed)) {
      const at = retimed(fixed, a);
      if (at) {
        out.push({ ...fixed, start_time: at, time_slot: determineTimeSlot(at) });
        kept.push(fixed);
      }
    }
  }
  for (const fixed of own.filter((f) => !kept.includes(f))) {
    moved.push(fixed);
    const at = out.findIndex((a) => minutes(a.start_time) > minutes(fixed.start_time));
    out.splice(at === -1 ? out.length : at, 0, fixed);
  }
  return out;
}

/**
 * Validate the model's edits against the trip. Pure, so the rules are
 * unit-tested (lib/ai/assistant/engine-edits.vitest.ts).
 *
 * - A new trip length counts only if every added day comes back in full, or
 *   is one of "more_days", which the next parts bring; a shorter one may not
 *   drop a day holding a fixed plan (F1 anchor).
 * - An edit replaces the whole day, so a day's fixed plans are put back as
 *   stored, at their time (aroundFixedPlans); `lockedDays` names the ones the
 *   reply took out, moved or copied to another day.
 * - Edits for days outside the trip are dropped; one per day (the last wins).
 */
export function validateEdits(
  days: ItineraryDay[],
  raw: { edits: unknown[]; tripLength: unknown; moreDays?: unknown },
  cur: string,
  /** The traveller asked for a free day, so a day emptied is the change. */
  allowEmpty = false,
  /** What the traveller asked: a fixed plan of theirs it names and gives a time to goes to that time. */
  told = ""
): {
  edits: DayEdit[];
  tripLength?: number;
  lockedDays: { dayNumber: number; names: string[] }[];
  lengthRefused: boolean;
  overCap: boolean;
  /** The reply asked for more days, whether they came back or not. */
  wantsMore: boolean;
  /** Stops asked for shorter than SHORTEST_STOP_MINUTES and set to it, by name. */
  shortest: string[];
} {
  const current = days.length;
  const max = maxTripDays(days);
  const known = knownPoints(days);
  const byDay = new Map<number, DayEdit>();
  const raised: string[] = [];
  for (const r of raw.edits) {
    if (!r || typeof r !== "object") continue;
    const e = r as Record<string, unknown>;
    const dayNumber = Math.round(num(e.day_number, 0));
    if (dayNumber < 1 || dayNumber > max) continue;
    const activities = (Array.isArray(e.activities) ? e.activities : [])
      .map((x, i) => normalizeActivity(x, i, cur, known, raised))
      .filter((x): x is Activity => x !== null);
    const emptied = allowEmpty && Array.isArray(e.activities) && e.activities.length === 0;
    if (activities.length === 0 && !emptied) continue;
    byDay.set(dayNumber, {
      day_number: dayNumber,
      summary: str(e.summary, ""),
      activities,
      theme: typeof e.theme === "string" && e.theme.trim() ? e.theme : undefined,
      city: typeof e.city === "string" && e.city.trim() ? e.city.trim() : undefined,
    });
  }

  let length = current;
  let lengthRefused = false;
  const wanted = Math.round(num(raw.tripLength, current));
  // More days than a trip may have ("add day 15" to a 14-day trip): not made,
  // and the reply mustn't hand them over.
  const overCap = wanted > max && wanted > current;
  if (wanted !== current && wanted >= 1 && wanted <= max) {
    const added = Array.from({ length: Math.max(0, wanted - current) }, (_, i) => current + 1 + i);
    const later = new Set((Array.isArray(raw.moreDays) ? raw.moreDays : []).map((n) => Math.round(num(n, 0))));
    const dropped = days.filter((d) => d.day_number > wanted);
    const lockedDrop = dropped.some((d) => lockedActivityNames(d).length > 0);
    if (added.every((n) => byDay.has(n) || later.has(n)) && !lockedDrop) length = wanted;
    else lengthRefused = true;
  }

  // Each fixed plan of the trip, and its day.
  const fixedDay = new Map<Activity, number>();
  for (const d of days) for (const a of d.activities ?? []) if (isLockedActivity(a)) fixedDay.set(a, d.day_number);
  const fixedOn = (n: number, on: boolean) => [...fixedDay].filter(([, d]) => (d === n) === on).map(([a]) => a);
  const moved: Activity[] = [];
  const edits: DayEdit[] = [];
  const retimed = retimedBy(told);
  for (const edit of [...byDay.values()].sort((a, b) => a.day_number - b.day_number)) {
    if (edit.day_number > length) continue;
    const activities = fixedDay.size
      ? aroundFixedPlans(edit.activities, fixedOn(edit.day_number, true), fixedOn(edit.day_number, false), moved, retimed)
      : edit.activities;
    edits.push({ ...edit, activities });
  }
  const lockedDays = [...new Set(moved.map((a) => fixedDay.get(a)!))]
    .sort((a, b) => a - b)
    .map((dayNumber) => ({ dayNumber, names: [...new Set(moved.filter((a) => fixedDay.get(a) === dayNumber))].map((a) => a.name?.trim() || "Fixed plan") }));
  // Stops asked for shorter than a stop can be, among the ones the change keeps.
  const shortest = [...new Set(raised)].filter((name) =>
    edits.some((e) => e.activities.some((a) => a.name === name && a.duration_minutes === SHORTEST_STOP_MINUTES)),
  );
  return { edits, tripLength: length !== current ? length : undefined, lockedDays, lengthRefused, overCap, wantsMore: wanted > current, shortest };
}
