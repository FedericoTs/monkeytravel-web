/**
 * The must-dos a traveller names are what they look for first in a plan, and a
 * plan sometimes holds one nowhere: Ichiran ramen and shopping in Harajuku on a
 * Tokyo trip, the pandas on a trip through Chengdu, Lake Como. Once a plan is
 * written, the must-dos it doesn't hold get one short question: on which day
 * each goes, as what, and in place of which activity when the day is full. An
 * answer goes in on its day when it fits there, else on the nearest day with
 * room for it; one the model leaves out (a place hours away) stays out, and the
 * plan says so. One the plan put far from the rest of its day is asked about too,
 * with what to do there in the hours it leaves and a title for the day without it.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { isLockedActivity } from "@/lib/ai/anchors-core";
import { placesInOtherCities } from "@/lib/ai/multi-city-core";
import { nameTokens } from "@/lib/ai/assistant/saved-activities";
import { askedByName, held, missingMustDos } from "@/lib/ai/must-do-match";
import { determineTimeSlot } from "@/lib/utils/activity-id";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { isMealStop } from "@/lib/trip/pace";
import { haversineKm } from "@/lib/map/geo";
import type { Activity } from "@/types";

type Day = { day_number: number; date?: string; city?: string; title?: string; theme?: string; activities: Activity[] };

export { askedByName, held, missingMustDos } from "@/lib/ai/must-do-match";

const minutesOf = (time: unknown): number | null => {
  const m = typeof time === "string" ? /^(\d{1,2}):(\d{2})$/.exec(time.trim()) : null;
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const clock = (minutes: number) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** A day as the question shows it: each activity with its time and how long it takes. */
function dayLine(day: Day): string {
  const where = [day.date, day.city].filter(Boolean).join(", ");
  const stops = (day.activities ?? []).map((a) => {
    const start = minutesOf(a.start_time);
    const span = start === null ? "" : `${clock(start)}-${clock(start + (a.duration_minutes || 60))} `;
    return `${span}${a.name}${isLockedActivity(a) ? " (fixed)" : ""}`;
  });
  return `Day ${day.day_number}${where ? ` (${where})` : ""}: ${stops.join("; ")}`;
}

const TYPES = ["attraction", "landmark", "museum", "restaurant", "cafe", "bar", "food", "market", "shopping", "activity", "nature", "park", "entertainment", "nightlife", "spa", "cultural"];

const ACTIVITY: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    start_time: { type: SchemaType.STRING, description: "HH:MM" },
    duration_minutes: { type: SchemaType.INTEGER },
    name: { type: SchemaType.STRING },
    type: { type: SchemaType.STRING, enum: TYPES },
    description: { type: SchemaType.STRING },
    location: { type: SchemaType.STRING, description: "The neighbourhood" },
    address: { type: SchemaType.STRING },
    coordinates: {
      type: SchemaType.OBJECT,
      properties: { lat: { type: SchemaType.NUMBER }, lng: { type: SchemaType.NUMBER } },
      required: ["lat", "lng"],
    },
    estimated_cost: {
      type: SchemaType.OBJECT,
      properties: {
        amount: { type: SchemaType.NUMBER },
        currency: { type: SchemaType.STRING },
        tier: { type: SchemaType.STRING, enum: ["free", "budget", "moderate", "expensive"] },
      },
      required: ["amount", "currency", "tier"],
    },
    tips: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    booking_required: { type: SchemaType.BOOLEAN },
  },
  required: ["start_time", "duration_minutes", "name", "type", "description", "location", "coordinates"],
};

const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    added: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          must_do: { type: SchemaType.INTEGER, description: "Its number in the list" },
          day_number: { type: SchemaType.INTEGER },
          replaces: { type: SchemaType.STRING, description: "The exact name of the activity it takes the place of, or empty" },
          whole_day: { type: SchemaType.BOOLEAN, description: "True for a day trip that takes the day's other sights' place" },
          activity: ACTIVITY,
        },
        required: ["must_do", "day_number", "activity"],
      },
    },
    left_out: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          must_do: { type: SchemaType.INTEGER },
          why: { type: SchemaType.STRING },
          too_far: { type: SchemaType.BOOLEAN, description: "True when it is further than a day's return trip" },
        },
        required: ["must_do", "why", "too_far"],
      },
    },
  },
  required: ["added", "left_out"],
};

/** A stop for freed hours, with only what a stop needs: asked for all of an activity's fields, the answer runs too long. */
const STOP: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    start_time: { type: SchemaType.STRING, description: "HH:MM" },
    duration_minutes: { type: SchemaType.INTEGER, description: "45 to 150" },
    name: { type: SchemaType.STRING },
    type: { type: SchemaType.STRING, enum: TYPES },
    description: { type: SchemaType.STRING },
    location: { type: SchemaType.STRING, description: "The neighbourhood" },
    coordinates: ACTIVITY.properties!.coordinates,
  },
  required: ["start_time", "duration_minutes", "name", "type", "description", "location", "coordinates"],
};

/** For the days a far must-do was taken out of: what to do there instead, and a title without it. */
const FREED_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    days: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          day_number: { type: SchemaType.INTEGER },
          theme: { type: SchemaType.STRING, description: "The day's title, a few words, for what it holds now" },
          stops: { type: SchemaType.ARRAY, items: STOP, description: "Three at most, in time order" },
        },
        required: ["day_number", "theme", "stops"],
      },
    },
  },
  required: ["days"],
};

/** What the model answers: each entry is checked before it goes in (withMustDos). */
export interface MustDoAnswer {
  added?: Array<{ must_do?: unknown; day_number?: unknown; replaces?: unknown; whole_day?: unknown; activity?: Record<string, unknown> }>;
  left_out?: Array<{ must_do?: unknown; why?: unknown; too_far?: unknown }>;
}

/** What it answers for the hours a far must-do left: each stop is checked before it goes in (withoutTheFar). */
export interface FreedAnswer {
  days?: Array<{ day_number?: unknown; theme?: unknown; stops?: Array<Record<string, unknown>> }>;
}

const TIMEOUT_MS = 8000;
/** At most this many stops go in for the hours a far must-do leaves on a day. */
const MAX_STOPS = 3;
/** How far a stop put in there may be from the one before or after it. */
const NEAR_KM = 25;

/**
 * Where the missing must-dos go, as the model sees it. No answer when there is
 * no key, or the question fails or takes too long: the plan then stays as it
 * was. The cost goes to the running request's meter, and is returned for a
 * route that sums its own.
 */
export async function askForMustDos(
  destination: string,
  days: Day[],
  missing: string[],
  language: SupportedLanguage
): Promise<{ answer: MustDoAnswer; costUsd: number }> {
  if (missing.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { answer: {}, costUsd: 0 };
  const cities = days.some((d) => d.city);
  const question = [
    `The traveller asked for these by name, and this ${days.length}-day plan for ${destination} doesn't have them:`,
    ...missing.map((m, i) => `${i + 1}. ${m}`),
    "",
    "The plan:",
    ...days.map(dayLine),
    "",
    `For each one, give one activity on the day where it fits best: near that day's other places${cities ? ", on a day in its city" : ""}, at the right time of day (a dish or a place to eat at lunch or dinner), at a start time when that day is free, or in place of one activity of that day that matters less ("replaces", its exact name; never a fixed one). Use the real place: a misspelled or partial name means the most likely real one, and a chain, a dish or a kind of activity means its best real place nearest that day's other places. These come first: the traveller asked for them by name, and the plan's own picks make way for them. A day trip that needs most of a day (a boat to an island, a ski day, a town further out) gets a whole day of its city even when that day is full: set whole_day true, run it from the morning to the late afternoon, on a day that is not the trip's first or last and has no ride, and that day's other sights make way. Never leave one out because a day is full or because it takes a whole day. Leave one out only when the plan already has it under another name, or when it can't be done on this trip at all (further than a day's return trip, closed on these dates).`,
    `Write each name as Google Maps shows it, and the description (about 25 words) and tips in ${LANGUAGE_NAMES[language]}.`,
  ].join("\n");
  return answered<MustDoAnswer>(question, SCHEMA, "Must-dos");
}

/** One question's answer; none when it fails or takes too long. */
async function answered<A extends object>(question: string, responseSchema: ResponseSchema, label: string): Promise<{ answer: A | Record<string, never>; costUsd: number }> {
  const modelName = getModelForPurpose("trip-generation");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: { responseMimeType: "application/json", responseSchema, maxOutputTokens: 4096, thinkingConfig: thinkingConfigFor(modelName) },
  });
  try {
    const result = await withTimeout(model.generateContent(question), TIMEOUT_MS, label);
    const usage = result.response.usageMetadata;
    recordGeminiUsage(modelName, usage);
    return { answer: JSON.parse(result.response.text()) as A, costUsd: geminiCostUsd(modelName, usage) };
  } catch (err) {
    console.warn(`[must-dos] ${label} not asked:`, err instanceof Error ? err.message : String(err));
    return { answer: {}, costUsd: 0 };
  }
}

/** What to do in the hours far must-dos leave on these days, and their titles without them. Asked beside the question above. */
export async function askForFreedHours(
  destination: string,
  days: Day[],
  freed: number[],
  far: string[],
  language: SupportedLanguage
): Promise<{ answer: FreedAnswer; costUsd: number }> {
  if (freed.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { answer: {}, costUsd: 0 };
  const question = [
    `This ${days.length}-day plan for ${destination} had ${far.join(" and ")} on day ${freed.join(" and day ")}, too far away for a visit. Without it, those days have free hours.`,
    "",
    "The plan:",
    ...days.map(dayLine),
    "",
    `Answer for day ${freed.join(" and day ")} only: up to ${MAX_STOPS} new stops for the free hours between 9:00 and 19:00, sights the plan doesn't have, near that day's other places or, on an empty day, near the other days', and a lunch if it has none. Keep clear of the times already taken, don't repeat a stop of the plan, and never give ${far.join(" or ")}.`,
    `Write each name as Google Maps shows it, and the theme (a few words) and the description (about 15 words) in ${LANGUAGE_NAMES[language]}.`,
  ].join("\n");
  return answered<FreedAnswer>(question, FREED_SCHEMA, "Freed hours");
}

/** The activity of an answer, with only what a plan's activity holds, or null when it isn't one. */
export function activityOf(raw: Record<string, unknown> | undefined): Activity | null {
  if (!raw || typeof raw.name !== "string" || !raw.name.trim()) return null;
  const start = minutesOf(raw.start_time);
  const length = Number(raw.duration_minutes);
  const point = raw.coordinates as { lat?: number; lng?: number } | undefined;
  if (start === null || !(length >= 15 && length <= 600) || !isRealPoint(point)) return null;
  const cost = raw.estimated_cost as Activity["estimated_cost"] | undefined;
  return {
    start_time: clock(start),
    time_slot: determineTimeSlot(clock(start)),
    duration_minutes: Math.round(length),
    name: raw.name.trim(),
    type: typeof raw.type === "string" && TYPES.includes(raw.type) ? raw.type : "attraction",
    description: typeof raw.description === "string" ? raw.description : "",
    location: typeof raw.location === "string" ? raw.location : "",
    ...(typeof raw.address === "string" && raw.address ? { address: raw.address } : {}),
    coordinates: { lat: point.lat, lng: point.lng },
    ...(cost && Number.isFinite(cost.amount) && typeof cost.currency === "string" ? { estimated_cost: cost } : {}),
    tips: Array.isArray(raw.tips) ? raw.tips.filter((t): t is string => typeof t === "string") : [],
    booking_required: raw.booking_required === true,
  };
}

/** How many minutes two activities share. */
function overlap(a: Activity, b: Activity): number {
  const s = minutesOf(a.start_time);
  const t = minutesOf(b.start_time);
  if (s === null || t === null) return 0;
  return Math.min(s + (a.duration_minutes || 60), t + (b.duration_minutes || 60)) - Math.max(s, t);
}

/** An answer this long, marked whole_day, is a day trip that takes its day. */
const WHOLE_DAY_MINUTES = 240;

/**
 * Whether a day trip may take day `at`: not the trip's first or last day, no ride that day, and its city keeps
 * another day of its own (on a trip through several cities; any other day on a trip to one place).
 */
function mayTakeWholeDay(days: Day[], at: number): boolean {
  if (at <= 0 || at >= days.length - 1) return false;
  const day = days[at];
  if (day.activities.some(isRide)) return false;
  return days.some((d, i) => i !== at && d.city === day.city);
}

const isRide = (a: Activity) => a.type === "transport" || Boolean((a as { transport_mode?: string }).transport_mode);

/**
 * The hours of day `at` the traveller spends where the day is, around its ride: after one that brings them (the trip's
 * first day, or a day reaching another city), before one that takes them away (the trip's last day, or the day before
 * another city), between the two on a day that does both. A day with no ride, or one out and back (a day trip by
 * train), is whole.
 */
function hoursThere(days: Day[], at: number): { from: number; to: number } {
  const whole = { from: 0, to: 24 * 60 };
  const rides = days[at].activities.filter(isRide).flatMap((a) => {
    const start = minutesOf(a.start_time);
    return start === null ? [] : [{ start, end: start + (a.duration_minutes || 60) }];
  });
  if (rides.length === 0) return whole;
  const city = days[at].city;
  const elsewhere = (i: number) => city !== undefined && days[i]?.city !== undefined && days[i].city !== city;
  const arriving = at === 0 || elsewhere(at - 1);
  const leaving = at === days.length - 1 || elsewhere(at + 1);
  const from = arriving ? Math.min(...rides.map((r) => r.end)) : 0;
  const to = leaving ? Math.max(...rides.map((r) => r.start)) : 24 * 60;
  return from < to ? { from, to } : whole;
}

/** Whether the activity's time on day `at` falls in the hours spent there (hoursThere). */
function inHoursThere(days: Day[], at: number, activity: Activity): boolean {
  const start = minutesOf(activity.start_time);
  if (start === null) return false;
  const { from, to } = hoursThere(days, at);
  return start >= from && start + (activity.duration_minutes || 60) <= to;
}

/** How far from a day's places a must-do may go to that day when its own has no room: a day's return trip. */
const DAY_TRIP_KM = 150;
/** One that takes the whole of its day may be further: as far as a fast train there and back. */
const WHOLE_DAY_TRIP_KM = 400;
/** How far from its own time a must-do may move: a meal within its meal's hours, anything else within its part of the day. */
const MEAL_SHIFT_MINUTES = 60;
const SHIFT_MINUTES = 180;
/** Nothing put in starts earlier, but a meal (a breakfast). */
const EARLIEST_START = 8 * 60;
const EARLIEST_MEAL = 7 * 60;
/** A meal this close to another is a second one (two lunches). */
const MEAL_GAP_MINUTES = 120;

/** What a must-do may never take the place of: a fixed plan, a ride, one put in already, one asked for by name. */
type Fixed = (activity: Activity) => boolean;

/** The day with the activity in, in time order, or null when that puts it in another city's area on a trip through several. */
function put<D extends Day>(days: D[], at: number, rest: Activity[], activity: Activity): D[] | null {
  const activities = [...rest, activity].sort((a, b) => (minutesOf(a.start_time) ?? 0) - (minutesOf(b.start_time) ?? 0));
  if (days[at].city) {
    // On a trip through several cities, in its day's city (lib/ai/multi-city-core).
    const places = days.flatMap((d, i) =>
      d.city
        ? (i === at ? activities : d.activities)
            .filter((a) => a.type !== "transport" && isRealPoint(a.coordinates))
            .map((a) => ({ city: d.city as string, point: a.coordinates as { lat: number; lng: number }, mine: a === activity }))
        : []
    );
    if (placesInOtherCities(places).has(places.findIndex((p) => p.mine))) return null;
  }
  return days.map((d, i) => (i === at ? { ...d, activities } : d));
}

/** A day trip on day `at` in its own hours: the day's other stops in those hours make way, but a fixed one keeps it out. */
function asWholeDay<D extends Day>(days: D[], at: number, activity: Activity, fixed: Fixed): D[] | null {
  const rest = days[at].activities.filter((a) => fixed(a) || overlap(a, activity) <= 0);
  return rest.some((a) => overlap(a, activity) > 30) ? null : put(days, at, rest, activity);
}

/**
 * Where the model put it: on its day, at its time, in place of the one it names (never a fixed one or a ride), clear
 * of the rest give or take half an hour, and in the hours spent there on a day with a ride. A long one takes the whole
 * day where it may; one marked as a day trip, only there.
 */
function onItsDay<D extends Day>(days: D[], at: number, activity: Activity, entry: NonNullable<MustDoAnswer["added"]>[number], fixed: Fixed): D[] | null {
  if ((activity.duration_minutes || 0) >= WHOLE_DAY_MINUTES && mayTakeWholeDay(days, at)) return asWholeDay(days, at, activity, fixed);
  if (entry.whole_day === true || !inHoursThere(days, at, activity)) return null;
  const gone = typeof entry.replaces === "string" ? entry.replaces.trim().toLowerCase() : "";
  const replaced = gone ? days[at].activities.find((a) => a.name?.trim().toLowerCase() === gone && !fixed(a) && a.type !== "transport") : undefined;
  const rest = days[at].activities.filter((a) => a !== replaced);
  return rest.some((a) => overlap(a, activity) > 30) ? null : put(days, at, rest, activity);
}

/** The middle of a day's places; null for a day with none. */
function middleOf(day: Day): { lat: number; lng: number } | null {
  const pins = day.activities.filter((a) => a.type !== "transport" && isRealPoint(a.coordinates)).map((a) => a.coordinates as { lat: number; lng: number });
  if (pins.length === 0) return null;
  return { lat: pins.reduce((s, p) => s + p.lat, 0) / pins.length, lng: pins.reduce((s, p) => s + p.lng, 0) / pins.length };
}

/** How far a day's places are from a point, from their middle; null for a day with none. */
function kmFrom(day: Day, point: { lat: number; lng: number }): number | null {
  const middle = middleOf(day);
  return middle && haversineKm(middle, point);
}

/** The start times to try for it, nearest its own first: a meal within its meal's hours, anything else within its part of the day. */
function startsNear(activity: Activity): number[] {
  const own = minutesOf(activity.start_time) ?? 0;
  const meal = isMealStop(activity);
  const shift = meal ? MEAL_SHIFT_MINUTES : SHIFT_MINUTES;
  const earliest = meal ? EARLIEST_MEAL : EARLIEST_START;
  const starts: number[] = [];
  for (let step = 0; step <= shift; step += 15) {
    for (const start of step === 0 ? [own] : [own + step, own - step]) {
      if (start >= earliest && start + (activity.duration_minutes || 60) < 24 * 60) starts.push(start);
    }
  }
  return starts;
}

/**
 * When its own day has no room: the nearest day it fits, a day's return trip from that day's places at most. A day
 * trip takes the whole of a day it may take; anything shorter goes in at the free time nearest its own, beside no
 * other stop, and a meal never a second one. Nothing is taken out for it. The day and the activity as it went in, or
 * null.
 */
function onAnotherDay<D extends Day>(days: D[], activity: Activity, fixed: Fixed): { days: D[]; activity: Activity } | null {
  const point = activity.coordinates as { lat: number; lng: number };
  const near = days
    .map((day, i) => ({ i, km: kmFrom(day, point) }))
    .filter((c): c is { i: number; km: number } => c.km !== null && c.km <= DAY_TRIP_KM)
    .sort((a, b) => a.km - b.km || a.i - b.i);
  const long = (activity.duration_minutes || 0) >= WHOLE_DAY_MINUTES;
  for (const { i } of near) {
    if (long) {
      const next = mayTakeWholeDay(days, i) ? asWholeDay(days, i, activity, fixed) : null;
      if (next) return { days: next, activity };
      continue;
    }
    for (const start of startsNear(activity)) {
      const moved = { ...activity, start_time: clock(start), time_slot: determineTimeSlot(clock(start)) };
      const day = days[i].activities;
      if (!inHoursThere(days, i, moved) || day.some((a) => overlap(a, moved) > 0)) continue;
      if (isMealStop(moved) && day.some((a) => isMealStop(a) && Math.abs((minutesOf(a.start_time) ?? -999) - start) < MEAL_GAP_MINUTES)) continue;
      const next = put(days, i, day, moved);
      if (next) return { days: next, activity: moved };
    }
  }
  return null;
}

/**
 * When no day has room for it: on its own day at its own time, with the plan's own picks in those hours making way,
 * as the question asks of them. Never a fixed plan, a ride or a stop asked for by name, and a meal only for a meal.
 */
function makingWay<D extends Day>(days: D[], at: number, activity: Activity, fixed: Fixed): D[] | null {
  if (!inHoursThere(days, at, activity)) return null;
  const meal = isMealStop(activity);
  const inTheWay = days[at].activities.filter((a) => overlap(a, activity) > 30);
  if (inTheWay.some((a) => fixed(a) || a.type === "transport" || isMealStop(a) !== meal)) return null;
  return put(days, at, days[at].activities.filter((a) => !inTheWay.includes(a)), activity);
}

/** Where it goes: its own day, else the nearest day with room, else its own day with the plan's picks making way. */
function place<D extends Day>(days: D[], at: number, activity: Activity, entry: NonNullable<MustDoAnswer["added"]>[number], fixed: Fixed): { days: D[]; activity: Activity } | null {
  const reach = at >= 0 ? kmFrom(days[at], activity.coordinates as { lat: number; lng: number }) : null;
  const long = (activity.duration_minutes || 0) >= WHOLE_DAY_MINUTES;
  const tooFar = reach !== null && reach > (long ? WHOLE_DAY_TRIP_KM : DAY_TRIP_KM);
  const there = at >= 0 && !tooFar ? onItsDay(days, at, activity, entry, fixed) : null;
  if (there) return { days: there, activity };
  const elsewhere = onAnotherDay(days, activity, fixed);
  if (elsewhere) return elsewhere;
  // Only on a day it's a day's return trip from: the picks don't make way for a place in another part of the country.
  const made = reach !== null && reach <= DAY_TRIP_KM && !long ? makingWay(days, at, activity, fixed) : null;
  return made ? { days: made, activity } : null;
}

/**
 * The plan's days with the answer's activities in. Each is checked first: a
 * real place with a time, not one the plan already has. It goes on the day the
 * model chose when it fits there and is near enough, else on the nearest day
 * with room for it (a day's return trip at most), else in place of the plan's own picks at its
 * time; in its day's city on a trip through several, and never in place of a
 * fixed plan, a ride, one put in before it, or a stop the traveller asked for
 * by name (`asked`). Pure; unit-tested.
 */
export function withMustDos<D extends Day>(
  days: D[],
  missing: string[],
  answer: MustDoAnswer,
  asked: (stop: { name?: string }) => boolean = () => false
): { days: D[]; added: string[] } {
  let out = days;
  const added: string[] = [];
  const placed = new Set<Activity>();
  const fixed: Fixed = (a) => isLockedActivity(a) || placed.has(a) || asked(a);
  for (const entry of answer.added ?? []) {
    const mustDo = typeof entry.must_do === "number" ? missing[entry.must_do - 1] : undefined;
    const activity = activityOf(entry.activity);
    if (!mustDo || added.includes(mustDo) || !activity) continue;
    const words = nameTokens(activity.name);
    if (words.length === 0 || held(words, out.flatMap((d) => d.activities ?? []).map((a) => nameTokens(a?.name ?? "")))) continue;
    // Marked as a day trip but short: the answer contradicts itself.
    if (entry.whole_day === true && (activity.duration_minutes || 0) < WHOLE_DAY_MINUTES) continue;
    const at = out.findIndex((d) => d.day_number === entry.day_number);
    const next = place(out, at, activity, entry, fixed);
    if (!next) continue;
    out = next.days;
    placed.add(next.activity);
    added.push(mustDo);
  }
  return { days: out, added };
}

/** Whether the trip moves between places: it has a city for each day, or days further apart than a day trip goes. */
function movesAbout(days: Day[]): boolean {
  const middles = days.map(middleOf).filter((m): m is { lat: number; lng: number } => m !== null);
  return days.some((day) => day.city) || middles.some((a) => middles.some((b) => haversineKm(a, b) > WHOLE_DAY_TRIP_KM));
}

/**
 * Whether a point is out of a day trip's reach from these days: from every one on a trip that moves about, from most on
 * one that stays in one place, where a day out halfway there brings it no nearer. False with no pin to tell from.
 */
function outOfReach(days: Day[], point: { lat: number; lng: number }): boolean {
  const known = days.map((day) => kmFrom(day, point)).filter((km): km is number => km !== null);
  const beyond = known.filter((km) => km > WHOLE_DAY_TRIP_KM).length;
  return known.length > 0 && (movesAbout(days) ? beyond === known.length : beyond * 2 > known.length);
}

/**
 * The plan's own stops for a must-do that can't be where the plan has them, with what it planned beside them there and
 * the rides to and from them. Such a stop is out of reach of the other days, on a day that is elsewhere too or that
 * says no way there; or it has no pin on a day that has them, as the plan's check takes the pin off a stop far from
 * the rest of its day. On a trip that moves about, a day with a ride and a day spent there keep their stops.
 */
function outOfPlace(days: Day[], asked: (stop: { name?: string }) => boolean): Set<Activity> {
  const out = new Set<Activity>();
  days.forEach(({ activities }, i) => {
    const others = days.filter((_, at) => at !== i);
    const moves = movesAbout(others);
    const rides = activities.some(isRide);
    if (moves && rides) return;
    const stops = activities.filter((a) => !isRide(a));
    const pinned = stops.filter((a) => isRealPoint(a.coordinates));
    const far = (a: Activity, b: Activity) => haversineKm(a.coordinates!, b.coordinates!) > DAY_TRIP_KM;
    for (const stop of stops) {
      if (!asked(stop) || isLockedActivity(stop)) continue;
      if (!isRealPoint(stop.coordinates)) {
        if (pinned.length > 1) out.add(stop);
        continue;
      }
      const elsewhere = stops.length > pinned.length || pinned.some((b) => far(stop, b));
      if (!outOfReach(others, stop.coordinates) || !(elsewhere || (!moves && !rides))) continue;
      out.add(stop);
      for (const b of pinned) if (!far(stop, b) && !isLockedActivity(b) && outOfReach(others, b.coordinates!)) out.add(b);
    }
    activities.forEach((ride, at) => {
      const beside = [activities[at - 1], activities[at + 1]].some((a) => a && !isRide(a) && out.has(a));
      if (isRide(ride) && !isLockedActivity(ride) && beside) out.add(ride);
    });
  });
  return out;
}

/** The must-dos an answer says are too far for this trip, or puts in a place out of reach of its every day. */
function tooFarIn(answer: MustDoAnswer, missing: string[], added: string[], days: Day[]): string[] {
  const named = (n: unknown) => (typeof n === "number" ? missing[n - 1] : undefined);
  const said = (answer.left_out ?? []).filter((entry) => entry.too_far === true).map((entry) => named(entry.must_do));
  const put = (answer.added ?? []).filter((entry) => {
    const point = activityOf(entry.activity)?.coordinates;
    return isRealPoint(point) && outOfReach(days, point);
  });
  const far = new Set([...said, ...put.map((entry) => named(entry.must_do))]);
  return missing.filter((mustDo) => far.has(mustDo) && !added.includes(mustDo));
}

/** Whether there is time to go from one stop to the next, at a kilometre a minute (a road or a train, door to door). */
function timeBetween(first: Activity, second: Activity): boolean {
  const free = minutesOf(second.start_time)! - (minutesOf(first.start_time)! + (first.duration_minutes || 60));
  return free >= haversineKm(first.coordinates!, second.coordinates!);
}

/**
 * A stop for the hours a far must-do left on day `at`: near the one before or after it, or on an empty day any of the
 * plan's, with the time it takes to come from the one and go on to the other.
 */
function inFreedHours<D extends Day>(days: D[], at: number, stop: Activity): D[] | null {
  const start = minutesOf(stop.start_time)!;
  const day = days[at].activities;
  if (start < EARLIEST_START || !inHoursThere(days, at, stop) || day.some((a) => overlap(a, stop) > 0)) return null;
  if (isMealStop(stop) && day.some((a) => isMealStop(a) && Math.abs((minutesOf(a.start_time) ?? -999) - start) < MEAL_GAP_MINUTES)) return null;
  const words = nameTokens(stop.name);
  if (words.length === 0 || held(words, days.flatMap((d) => d.activities).map((a) => nameTokens(a.name ?? "")))) return null;
  const pinned = (list: Activity[]) => list.filter((a) => isRealPoint(a.coordinates) && minutesOf(a.start_time) !== null);
  const before = pinned(day).filter((a) => minutesOf(a.start_time)! < start).slice(-1);
  const after = pinned(day).filter((a) => minutesOf(a.start_time)! > start).slice(0, 1);
  if (!before.every((a) => timeBetween(a, stop)) || !after.every((a) => timeBetween(stop, a))) return null;
  const beside = before.length + after.length > 0 ? [...before, ...after] : pinned(days.flatMap((d) => d.activities));
  return beside.some((a) => haversineKm(a.coordinates!, stop.coordinates!) <= NEAR_KM) ? put(days, at, day, stop) : null;
}

/**
 * The days a must-do too far away was taken out of, with the answer's stops in the hours it left. A title that names it
 * goes, and so does any title of a day left with no sight of its own: the answer's, when its stops went in, else the
 * day's longest sight. A day never promises what it doesn't hold.
 */
function withoutTheFar<D extends Day>(days: D[], freed: number[], answer: FreedAnswer, tooFar: string[]): D[] {
  const isFar = askedByName(tooFar);
  let out = days;
  for (const number of freed) {
    const at = out.findIndex((d) => d.day_number === number);
    const own = out[at].activities.filter((a) => !isRide(a) && !isMealStop(a)).sort((a, b) => (b.duration_minutes || 0) - (a.duration_minutes || 0));
    const given = (answer.days ?? []).find((d) => d.day_number === number);
    let put = 0;
    for (const raw of given?.stops ?? []) {
      const stop = activityOf(raw);
      const next = stop && put < MAX_STOPS && !isFar(stop) ? inFreedHours(out, at, stop) : null;
      if (!next) continue;
      out = next;
      put++;
    }
    const theme = put > 0 && typeof given?.theme === "string" && !isFar({ name: given.theme }) ? given.theme.trim() : "";
    const titled = (text: string | undefined) => (text && (own.length === 0 || isFar({ name: text })) ? theme || own[0]?.name : text);
    out = out.map((d, i) => (i === at ? { ...d, theme: titled(d.theme), title: titled(d.title) } : d));
  }
  return out;
}

/**
 * A plan with the must-dos it held nowhere, or far from the rest of their day, put in where they fit; how many were
 * missing and put in, and the ones left out for being too far (`tooFar`, when there are any).
 */
export async function keepMustDos<T extends { days: D[] }, D extends Day>(
  itinerary: T,
  destination: string,
  mustDos: string[] | undefined,
  language: SupportedLanguage,
  ask: typeof askForMustDos = askForMustDos,
  fill: typeof askForFreedHours = askForFreedHours
): Promise<{ itinerary: T; costUsd: number; missing: number; added: number; tooFar?: string[] }> {
  const asked = askedByName(mustDos);
  const away = outOfPlace(itinerary.days, asked);
  const near = away.size > 0 ? itinerary.days.map((day) => ({ ...day, activities: day.activities.filter((a) => !away.has(a)) })) : itinerary.days;
  const missing = missingMustDos(mustDos ?? [], near);
  if (missing.length === 0) return { itinerary, costUsd: 0, missing: 0, added: 0 };
  const freed = itinerary.days.filter((day) => day.activities.some((a) => away.has(a))).map((day) => day.day_number);
  const far = missing.filter((mustDo) => [...away].some(askedByName([mustDo])));
  const [{ answer, costUsd: asking }, hours] = await Promise.all([
    ask(destination, near, missing, language),
    freed.length > 0 ? fill(destination, near, freed, far, language) : { answer: {}, costUsd: 0 },
  ]);
  const costUsd = asking + hours.costUsd;
  let { days, added } = withMustDos(near, missing, answer, asked);
  const tooFar = tooFarIn(answer, missing, added, near);
  // One taken out that is neither back in nor too far (the question failed, say) stays where the plan had it.
  const settled = (stop: Activity) => [...added, ...tooFar].some((mustDo) => askedByName([mustDo])(stop));
  const changed = away.size > 0 && [...away].filter(asked).every(settled);
  if (away.size > 0 && !changed) ({ days, added } = withMustDos(itinerary.days, missing, answer, asked));
  if (changed) days = withoutTheFar(days, freed, hours.answer, tooFar);
  return {
    itinerary: changed || added.length > 0 ? { ...itinerary, days } : itinerary,
    costUsd,
    missing: missing.length,
    added: added.length,
    ...(tooFar.length > 0 && (changed || away.size === 0) ? { tooFar } : {}),
  };
}
