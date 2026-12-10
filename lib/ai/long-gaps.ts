/**
 * A full day can leave three hours or more with nothing in them: the last sight ends at three and dinner is at seven,
 * on a day with fewer sights than the trip's pace asks for (lib/trip/pace.ts). The planner's own chips call that dead
 * time (lib/trip/refine-suggestions.ts). The longest such gap of each day gets one real place near the stop before it,
 * from one short question for all of them, asked beside the dinner question so the plan isn't slower, and put in once
 * the day's dinner has its hour. So the gaps are looked for on the days as they will be then: a day still without
 * dinner with the one it is getting, and the plan's own dinners at the local hour. An offer that isn't a real place
 * near that stop, one the plan already holds, or a listed place shut that day or closed before the visit ends
 * (lib/ai/known-closings.ts) is passed over; with none left, the gap stays. A day with a ride between cities, or a new
 * city's first day, keeps its free hours: they are the arrival's. A long trip to one place is left as it was written:
 * the plan_engine draw compares the two ways those are written (lib/ai/plan-engine.ts), and one of them fills its own
 * free time.
 */
import tzlookup from "tz-lookup";
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { ASKS, inParts, numberedAsOne } from "@/lib/ai/in-parts";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { dinnerStart, type DinnerWanted } from "@/lib/ai/dinners";
import { atLocalDinnerHour } from "@/lib/ai/meal-hours";
import { activityOf } from "@/lib/ai/must-dos";
import { samePlace } from "@/lib/ai/repeated-sights";
import { nameTokens, ownWords } from "@/lib/ai/assistant/saved-activities";
import { hoursOn, knownClosingFor, shutBy } from "@/lib/ai/known-closings";
import { insideHours } from "@/lib/ai/visit-hours";
import { PARTS_FROM_DAYS } from "@/lib/ai/plan-engine";
import { isDayStop, isMealStop, normalizePace, PACE_BUDGETS } from "@/lib/trip/pace";
import { LONG_GAP_MINUTES } from "@/lib/trip/refine-suggestions";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { isValidTimeZone } from "@/lib/trip/live";
import { haversineKm } from "@/lib/map/geo";
import { sunTimes } from "@/lib/sky/sun";
import type { Activity } from "@/types";

type Stop = Partial<Activity> & { name?: string; type?: string; start_time?: string; duration_minutes?: number; transport_mode?: string };
type Day = { day_number?: number; date?: string; city?: string; activities?: Stop[] };

/** How far from the stop before the gap a place offered for it may be. */
const NEAR_KM = 5;
/** The way there and on: a place starts this long after the stop before ends, and ends this long before the next. */
const ROOM_MINUTES = 30;
const SHORTEST_VISIT = 45;
const LONGEST_VISIT = 120;
const USUAL_VISIT = 90;
/** A gap counts when it begins in these hours: not before a day gets going, nor once the evening has begun. */
const EARLIEST = 11 * 60;
const LATEST = 19 * 60;
const MAX_GAPS = 10;
/** Places offered for one gap, best first: the first that can go in fills it. */
const MAX_OFFERS = 3;
const TIMEOUT_MS = 8000;
/** The kinds a place offered keeps: sights, not meals, drinks or rides. Any other is an attraction. */
const SIGHT_KINDS = ["attraction", "landmark", "museum", "cultural", "park", "nature", "market", "shopping", "activity", "entertainment"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const isRide = (stop: Stop) => !!stop.transport_mode || stop.type === "transport";
/** A stop's length, or none when the plan gives none: a gap after it can't be told. */
const lengthOf = (stop: Stop): number | null => (typeof stop.duration_minutes === "number" && stop.duration_minutes > 0 ? stop.duration_minutes : null);
/** The day's stops that have a time, in time order. */
const timed = (day: Day): Stop[] =>
  (day.activities ?? []).filter((s) => minutesOf(s.start_time) !== null).sort((a, b) => minutesOf(a.start_time)! - minutesOf(b.start_time)!);
const cityOf = (day: Day | undefined) => (day?.city ?? "").trim().toLowerCase();

/** A gap in a full day, and where a place to fill it is looked for. */
export interface LongGap {
  /** The stop the gap follows, as named on its day: a place is looked for near it, and goes in after it. */
  after: string;
  date: string;
  /** When the gap begins and ends, as the plan had it when asked. */
  from: string;
  to: string;
  at: { lat: number; lng: number };
  city: string;
  /** When the sun sets there that day, by the local clock, when it can be worked out. */
  sunset?: string;
}

/** When the sun sets at a point on a date, by its own clock; none where it can't be worked out or doesn't set. */
function sunsetAt(date: string, at: { lat: number; lng: number }): string | undefined {
  try {
    const zone = tzlookup(at.lat, at.lng);
    if (!isValidTimeZone(zone)) return undefined;
    const sun = sunTimes(date, at.lat, at.lng, zone);
    return sun.sunset === null || sun.polar ? undefined : clock(((Math.round(sun.sunset) % 1440) + 1440) % 1440);
  } catch {
    return undefined;
  }
}

/** The dinners asked for beside the gaps (lib/ai/dinners.ts daysWithoutDinner), and whether the family eats early. */
export interface DinnersToCome {
  dinners: DinnerWanted[];
  early: boolean;
}

/**
 * The days as they will be when their gaps are filled: a day still without dinner has the one it is getting, at the
 * time the dinner step gives it, and the plan's own dinners are at the local hour (lib/ai/meal-hours.ts). Looked for on
 * the days as the model wrote them, a day that ended at lunch had no gap, then got dinner and five empty hours. The
 * dinner to come has a time only: no name, so nothing is looked for after it, and the plan's days are left as they were.
 */
function asFilled(days: Day[], { dinners, early }: DinnersToCome): Day[] {
  const fed = days.map((day) => {
    const want = dinners.find((w) => w.date === day.date && (day.activities ?? []).some((s) => s.name === w.after));
    const after = want ? (day.activities ?? []).find((s) => s.name === want.after) : undefined;
    const starts = minutesOf(after?.start_time);
    if (!want || !after || starts === null) return day;
    const dinner: Stop = { type: "restaurant", start_time: clock(dinnerStart(want.hours.from, starts + (after.duration_minutes || 60))), duration_minutes: 90 };
    return { ...day, activities: [...(day.activities ?? []), dinner] };
  });
  return atLocalDinnerHour(fed, early).days;
}

/**
 * Each full day's longest gap of three hours or more that begins between 11:00 and 19:00, on a day with fewer sights
 * than the pace asks for, after a stop with a length and a pin. None on a long trip to one place. With the dinners to
 * come, on the days as they will be once those are in (asFilled).
 */
export function longGaps(plan: Day[], destination: string, pace: unknown, coming?: DinnersToCome): LongGap[] {
  const days = coming ? asFilled(plan, coming) : plan;
  const several = new Set(days.map(cityOf).filter(Boolean)).size > 1 || / & /.test(destination);
  if (!several && days.length >= PARTS_FROM_DAYS) return [];
  const target = PACE_BUDGETS[normalizePace(pace)].targetActivities;
  return days
    .flatMap((day, i): LongGap[] => {
      if (i === 0 || i === days.length - 1 || !day.date) return [];
      if ((day.activities ?? []).some((s) => s.transport_mode)) return [];
      if (cityOf(day) && cityOf(days[i - 1]) && cityOf(day) !== cityOf(days[i - 1])) return [];
      const stops = timed(day);
      if (stops.filter((s) => isDayStop(s) && !isMealStop(s) && !isRide(s)).length >= target) return [];
      let best: { before: Stop; end: number; next: Stop; gap: number } | null = null;
      for (let j = 1; j < stops.length; j++) {
        const before = stops[j - 1];
        const next = stops[j];
        const length = lengthOf(before);
        if (length === null || isRide(before) || isRide(next)) continue;
        const end = minutesOf(before.start_time)! + length;
        const gap = minutesOf(next.start_time)! - end;
        if (gap >= LONG_GAP_MINUTES && end >= EARLIEST && end <= LATEST && (!best || gap > best.gap)) best = { before, end, next, gap };
      }
      const point = best?.before.coordinates;
      if (!best?.before.name || !isRealPoint(point)) return [];
      const at = { lat: point.lat, lng: point.lng };
      const sunset = sunsetAt(day.date, at);
      return [
        {
          after: best.before.name,
          date: day.date,
          from: clock(best.end),
          to: clock(minutesOf(best.next.start_time)!),
          at,
          city: day.city || destination,
          ...(sunset ? { sunset } : {}),
        },
      ];
    })
    .slice(0, MAX_GAPS);
}

const PLACE: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    name: { type: SchemaType.STRING },
    description: { type: SchemaType.STRING },
    location: { type: SchemaType.STRING, description: "The neighbourhood" },
    coordinates: {
      type: SchemaType.OBJECT,
      properties: { lat: { type: SchemaType.NUMBER }, lng: { type: SchemaType.NUMBER } },
      required: ["lat", "lng"],
    },
    type: { type: SchemaType.STRING, enum: SIGHT_KINDS },
    minutes: { type: SchemaType.INTEGER, description: "How long a visit takes, 45 to 120" },
  },
  required: ["name", "description", "location", "coordinates", "type", "minutes"],
};
const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    gaps: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          n: { type: SchemaType.INTEGER, description: "The free stretch's number in the list" },
          places: { type: SchemaType.ARRAY, items: PLACE, description: "Three places, best first" },
        },
        required: ["n", "places"],
      },
    },
  },
  required: ["gaps"],
};

/** What the model answers: each gap's offers are checked, best first, before one goes in (withGapsFilled). */
export interface GapAnswer {
  gaps?: Array<{ n?: unknown; places?: unknown }>;
}

type GapOptions = { language: SupportedLanguage; taken?: string[] };

/** The question: the places the plan already has, then each gap's city, day, hours, sunset and the stop it follows. */
export function gapQuestion(wanted: LongGap[], opts: GapOptions): string {
  return [
    "Some days of this trip have a few hours with nothing planned.",
    ...(opts.taken?.length ? [`It already has these places: ${opts.taken.join("; ")}.`] : []),
    "For each free stretch below, name three real places to see or do in it, best first: none of the places it already has, within a short walk or ride of the place named, open for the whole visit on that date (in winter many gardens and sites shut at sunset), and good at that hour: around sunset a viewpoint, a waterfront, a square, a garden or a market street at its best then; after dark one that is lit or open in the evening. Give each one's kind and how many minutes a visit takes (45 to 120).",
    ...wanted.map(
      (w, i) =>
        `${i + 1}. ${w.city}, ${WEEKDAYS[new Date(`${w.date}T12:00:00Z`).getUTCDay()]} ${w.date}, free from ${w.from} to ${w.to}${w.sunset ? ` (the sun sets at ${w.sunset})` : ""}, near ${w.after} (${w.at.lat.toFixed(5)}, ${w.at.lng.toFixed(5)})`
    ),
    "",
    "Different places for each stretch, ones a visitor would be glad to see.",
    `Write each name as Google Maps shows it, its exact coordinates, and the description (about 20 words: what to see or do there and why) in ${LANGUAGE_NAMES[opts.language]}.`,
  ].join("\n");
}

/**
 * Places for the gaps, as the model sees them, asked about a few gaps at a time and each part ASKS times at once
 * (lib/ai/in-parts.ts): every first answer's places, then every second's, so a gap no place in the first answer
 * could fill takes the second's. No answer when there is nothing to ask or no key, and none from a question that
 * fails or takes too long.
 */
export async function askForGapStops(wanted: LongGap[], opts: GapOptions): Promise<{ answer: GapAnswer; costUsd: number }> {
  if (wanted.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { answer: {}, costUsd: 0 };
  const modelName = getModelForPurpose("dinners");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      maxOutputTokens: 2048,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  const askOnce = async (part: LongGap[]): Promise<{ answer: GapAnswer; costUsd: number }> => {
    try {
      const result = await withTimeout(model.generateContent(gapQuestion(part, opts)), TIMEOUT_MS, "Long gaps");
      const usage = result.response.usageMetadata;
      recordGeminiUsage(modelName, usage);
      return { answer: JSON.parse(result.response.text()) as GapAnswer, costUsd: geminiCostUsd(modelName, usage) };
    } catch (err) {
      console.warn("[long-gaps] not asked:", err instanceof Error ? err.message : String(err));
      return { answer: {}, costUsd: 0 };
    }
  };
  const parts = inParts(wanted);
  const rounds = await Promise.all(Array.from({ length: ASKS }, () => Promise.all(parts.map((part) => askOnce(part)))));
  return {
    answer: { gaps: rounds.flatMap((answers) => numberedAsOne(parts, answers.map((a) => a.answer.gaps))) },
    costUsd: rounds.flat().reduce((sum, a) => sum + a.costUsd, 0),
  };
}

/** Whether the checked list lets a visit be: its place not shut that date, and the visit inside the hours it lists. */
function openFor(stop: Activity, date: string, where: string): boolean {
  const listed = knownClosingFor(stop.name, where);
  if (!listed) return true;
  if (shutBy(listed, date)) return false;
  return insideHours(minutesOf(stop.start_time)!, stop.duration_minutes, hoursOn(listed, date));
}

/**
 * Why a gap asked about keeps its free hours: no answer for it, the gap is gone (its stop no longer on a full day of
 * the trip, or no stop after it), it is under three hours by now, or the answer's first offer is no real place, is
 * farther than 5 km from the stop before, is one the plan already holds, or is a listed place shut then.
 */
export type GapLeftOut = "unanswered" | "gone" | "short" | "unreal" | "far" | "taken" | "shut";

/**
 * The days with each gap's first offered place that can go in, half an hour after the stop before it ends, for the
 * minutes a visit takes (45 to 120), ending half an hour before the next stop at the latest. The day is found by that
 * stop, on its date or wherever the closing-day order has put it since; a gap now on the trip's first or last day, or
 * under three hours by now, stays as it is. Pure. `done`: the gaps filled; `reasons`: for each gap an answer was
 * turned away for, the first reason (leftOut in lib/ai/repeated-meals.ts counts them).
 */
export function withGapsFilled<D extends Day>(
  days: D[],
  wanted: LongGap[],
  answer: GapAnswer
): { days: D[]; filled: number; done: LongGap[]; reasons: Map<LongGap, GapLeftOut> } {
  let out = days;
  let filled = 0;
  const done: LongGap[] = [];
  const reasons = new Map<LongGap, GapLeftOut>();
  for (const entry of answer.gaps ?? []) {
    const want = typeof entry.n === "number" ? wanted[entry.n - 1] : undefined;
    if (!want || !Array.isArray(entry.places)) continue;
    const turnedAway = (reason: GapLeftOut) => void (reasons.has(want) || reasons.set(want, reason));
    const holds = (d: Day) => (d.activities ?? []).some((s) => s.name === want.after);
    const onDate = out.findIndex((d) => d.date === want.date && holds(d));
    const at = onDate >= 0 ? onDate : out.findIndex(holds);
    if (at <= 0 || at === out.length - 1) {
      turnedAway("gone");
      continue;
    }
    const day = out[at];
    const stops = timed(day);
    const k = stops.findIndex((s) => s.name === want.after);
    const before = stops[k];
    const next = stops[k + 1];
    const length = before ? lengthOf(before) : null;
    if (!next || length === null) {
      turnedAway("gone");
      continue;
    }
    const end = minutesOf(before.start_time)! + length;
    const nextStart = minutesOf(next.start_time)!;
    if (nextStart - end < LONG_GAP_MINUTES) {
      turnedAway("short");
      continue;
    }
    const start = Math.ceil((end + ROOM_MINUTES) / 5) * 5;
    const room = Math.floor((nextStart - ROOM_MINUTES - start) / 5) * 5;
    const date = day.date ?? want.date;
    // The plan's places by their words, and by their own words too: "Senso-ji Temple" is the plan's "Senso-ji".
    const names = out.flatMap((d) => d.activities ?? []).map((s) => s.name ?? "");
    const planned = names.map((name) => nameTokens(name));
    const plannedOwn = names.map((name) => ownWords(name, want.city));
    const offers = (entry.places as unknown[])
      .slice(0, MAX_OFFERS)
      .map((offer) => {
        if (!offer || typeof offer !== "object") return null;
        const raw = offer as Record<string, unknown>;
        const asked = Math.round(Number(raw.minutes) / 5) * 5;
        // Three free hours leave room for the longest visit but a few minutes: a gap under three hours stays above.
        const minutes = Math.min(asked > 0 ? Math.max(SHORTEST_VISIT, Math.min(LONGEST_VISIT, asked)) : USUAL_VISIT, room);
        const type = typeof raw.type === "string" && SIGHT_KINDS.includes(raw.type) ? raw.type : "attraction";
        return activityOf({ ...raw, type, start_time: clock(start), duration_minutes: minutes });
      });
    // Why an offer can't go in, in the order it is checked; null when it can.
    const whyNot = (stop: (typeof offers)[number]): GapLeftOut | null => {
      if (!stop?.coordinates) return "unreal";
      if (haversineKm(stop.coordinates, want.at) > NEAR_KM) return "far";
      const words = nameTokens(stop.name);
      const own = ownWords(stop.name, want.city);
      if (words.length === 0) return "unreal";
      if (planned.some((name) => samePlace(words, name)) || plannedOwn.some((name) => samePlace(own, name))) return "taken";
      return openFor(stop, date, want.city) ? null : "shut";
    };
    const place = offers.find((stop): stop is Activity => whyNot(stop) === null);
    if (!place) {
      // The first offer's reason: the place the answer put first.
      if (offers.length > 0) turnedAway(whyNot(offers[0])!);
      continue;
    }
    const list = day.activities ?? [];
    const index = list.indexOf(before);
    out = out.map((d, i) => (i === at ? { ...d, activities: [...list.slice(0, index + 1), place, ...list.slice(index + 1)] } : d));
    filled++;
    done.push(want);
  }
  return { days: out, filled, done, reasons };
}
