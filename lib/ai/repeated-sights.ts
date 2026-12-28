/**
 * A long plan can visit the same sight on two days: a museum on the second day
 * and again on the eighth, the Peak Tram on the third and the last. Each later
 * visit gets another real place of its kind near the stop before it, at the
 * same time, from one short question for all of them, asked beside the dinner
 * question so the plan isn't slower. An answer that isn't a real place near
 * that stop, or one the plan already holds, is left out, and the repeat stays.
 * A sight they asked for by name is the visit kept. Meals, drinks, rides and
 * stays are left alone (lib/ai/repeated-meals.ts has the restaurants).
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { ASKS, inParts, numberedAsOne } from "@/lib/ai/in-parts";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { isLockedActivity } from "@/lib/ai/anchors-core";
import { activityOf, held } from "@/lib/ai/must-dos";
import { nameTokens } from "@/lib/ai/assistant/saved-activities";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { haversineKm } from "@/lib/map/geo";
import { dayOfRepeat } from "@/lib/ai/repeated-meals";
import type { Activity } from "@/types";

type Stop = Partial<Activity> & { name?: string; type?: string; start_time?: string; duration_minutes?: number };
type Day = { day_number?: number; date?: string; city?: string; activities?: Stop[] };

/** How far from the place it was chosen near a replacement may be. */
const NEAR_KM = 5;
/** At most this many repeats in one question. */
const MAX_REPEATS = 10;
const TIMEOUT_MS = 8000;

/** What isn't a sight: going back to a meal, a drink, a ride or a stay is natural, or no visit. */
const NOT_A_SIGHT = new Set(["restaurant", "food", "foodie", "food_experience", "cafe", "bar", "nightlife", "transport", "accommodation", "hotel", "lodging"]);

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * The same place, written as it was or a little differently: the shorter name's words all in the longer one when it
 * has two or more ("Peak Tram", "Victoria Peak Tram & Peak Tower"). One word has to be the whole of the other name:
 * "Beach" is not "Bondi Beach". A name with no word to tell it by is no place.
 */
export function samePlace(a: string[], b: string[]): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length === 0) return false;
  return held(short, [long]) && (short.length > 1 || held(long, [short]));
}

/** A sight the plan visits again on another day, and where another is looked for. */
export interface SightRepeat {
  /** The repeated sight, as named on the visit to replace. */
  name: string;
  date: string;
  /** Its time, kept by the place that replaces it. */
  start_time: string;
  /** Its kind, kept by the place that replaces it. */
  type: string;
  /** The stop before it with a pin, or the repeat itself when none comes before. */
  near: string;
  at: { lat: number; lng: number };
  city: string;
}

type Visit = { day: Day; d: number; stops: Stop[]; i: number; words: string[] };

/** Where another place is looked for: near the stop before the visit, or the visit itself. */
function wantedFor({ day, stops, i }: Visit, destination: string): SightRepeat[] {
  const stop = stops[i];
  if (!day.date || !stop.start_time || !stop.name) return [];
  const before = stops
    .slice(0, i)
    .reverse()
    .find((s) => s.name && s.type !== "transport" && isRealPoint(s.coordinates));
  const anchor = before ?? (isRealPoint(stop.coordinates) ? stop : undefined);
  if (!anchor?.name || !anchor.coordinates) return [];
  return [
    {
      name: stop.name,
      date: day.date,
      start_time: stop.start_time,
      type: stop.type ?? "attraction",
      near: anchor.name,
      at: { lat: anchor.coordinates.lat, lng: anchor.coordinates.lng },
      city: day.city || destination,
    },
  ];
}

/**
 * Each visit to a sight the plan already visits on another day. Of one place's visits, a fixed plan is kept, else
 * the first they asked for by name, else the first; the others, on other days, are the repeats. A fixed plan is
 * never one: it is the traveller's own, and two at one place are both theirs. The same day twice is that day's own
 * matter and left as it is.
 */
export function repeatedSights(days: Day[], destination: string, named: (stop: { name?: string }) => boolean = () => false): SightRepeat[] {
  // What a visit has over another to the same place: a fixed plan, then one asked for by name.
  const hold = (visit: Visit) => (isLockedActivity(visit.stops[visit.i]) ? 2 : named(visit.stops[visit.i]) ? 1 : 0);
  const visits: Visit[] = days.flatMap((day, d) => {
    const stops = [...(day.activities ?? [])].sort((a, b) => (minutesOf(a.start_time) ?? 24 * 60) - (minutesOf(b.start_time) ?? 24 * 60));
    // A dated event at a place (New Year's Eve at its square) isn't a second visit to it.
    return stops.flatMap((stop, i) =>
      stop.name && !NOT_A_SIGHT.has(stop.type ?? "") && stop.type !== "event" ? [{ day, d, stops, i, words: nameTokens(stop.name) }] : []
    );
  });
  const kept: Visit[] = [];
  const repeats: Visit[] = [];
  for (const visit of visits) {
    const k = kept.findIndex((other) => samePlace(other.words, visit.words));
    if (k < 0) {
      kept.push(visit);
    } else if (kept[k].d !== visit.d) {
      if (hold(visit) > hold(kept[k])) {
        repeats.push(kept[k]);
        kept[k] = visit;
      } else if (!isLockedActivity(visit.stops[visit.i])) {
        repeats.push(visit);
      }
    }
  }
  return repeats.flatMap((visit) => wantedFor(visit, destination)).slice(0, MAX_REPEATS);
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
  },
  required: ["name", "description", "location", "coordinates"],
};
/** Places offered for one visit, best first: the first that can go in replaces it. */
const MAX_OFFERS = 3;
const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    replacements: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          n: { type: SchemaType.INTEGER, description: "The visit's number in the list" },
          places: { type: SchemaType.ARRAY, items: PLACE, description: "Three places, best first" },
        },
        required: ["n", "places"],
      },
    },
  },
  required: ["replacements"],
};

/** What the model answers: each visit's offers are checked, best first, before one goes in (withSightReplacements). */
export interface SightAnswer {
  replacements?: Array<{ n?: unknown; places?: unknown }>;
}

/** `asked`: what the traveller asked the assistant to change, when that change made the repeats. */
type SightOptions = { language: SupportedLanguage; taken?: string[]; asked?: string };

/**
 * The question: the places the plan already has first, then each repeat's place, date, time and kind. Asked for one
 * place, the model named places the plan already had; three, best first, leave room for one that can go in.
 */
export function sightQuestion(wanted: SightRepeat[], opts: SightOptions): string {
  return [
    "This trip visits some places twice.",
    ...(opts.taken?.length ? [`It already has these places: ${opts.taken.join("; ")}.`] : []),
    ...(opts.asked ? [`The traveller asked for this change to the trip: "${opts.asked.replace(/\s+/g, " ").trim().slice(0, 300)}". Every place must suit it, and none be of a kind they want less of.`] : []),
    "For each later visit below, name three other real places to visit instead, best first: none of the places it already has, of the same kind if you can, within a short walk or ride of the place named, open at that time on that date.",
    ...wanted.map(
      (w, i) => `${i + 1}. ${w.city}, ${w.date} at ${w.start_time}, near ${w.near} (${w.at.lat.toFixed(5)}, ${w.at.lng.toFixed(5)}), instead of ${w.name} (${w.type})`
    ),
    "",
    "Different places for each visit, ones a visitor would be glad to see.",
    `Write each name as Google Maps shows it, its exact coordinates, and the description (about 20 words: what to see or do there and why) in ${LANGUAGE_NAMES[opts.language]}.`,
  ].join("\n");
}

/**
 * Another place for each repeat, as the model sees them, asked about a few repeats at a time and each part ASKS
 * times at once (lib/ai/in-parts.ts): every first answer's places, then every second's, so a repeat no place in
 * the first answer could replace takes the second's. No answer when there is nothing to ask or no key, and none
 * from a question that fails or takes too long.
 */
export async function askForSights(wanted: SightRepeat[], opts: SightOptions): Promise<{ answer: SightAnswer; costUsd: number }> {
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
  const askOnce = async (part: SightRepeat[]): Promise<{ answer: SightAnswer; costUsd: number }> => {
    try {
      const result = await withTimeout(model.generateContent(sightQuestion(part, opts)), TIMEOUT_MS, "Repeated sights");
      const usage = result.response.usageMetadata;
      recordGeminiUsage(modelName, usage);
      return { answer: JSON.parse(result.response.text()) as SightAnswer, costUsd: geminiCostUsd(modelName, usage) };
    } catch (err) {
      console.warn("[repeated-sights] not asked:", err instanceof Error ? err.message : String(err));
      return { answer: {}, costUsd: 0 };
    }
  };
  const parts = inParts(wanted);
  const rounds = await Promise.all(Array.from({ length: ASKS }, () => Promise.all(parts.map((part) => askOnce(part)))));
  return {
    answer: { replacements: rounds.flatMap((answers) => numberedAsOne(parts, answers.map((a) => a.answer.replacements))) },
    costUsd: rounds.flat().reduce((sum, a) => sum + a.costUsd, 0),
  };
}

/** The names of the plan's sights, for the question's "none the plan already has". */
export function sightNames(days: Day[]): string[] {
  return [...new Set(days.flatMap((d) => d.activities ?? []).filter((s) => s.name && !NOT_A_SIGHT.has(s.type ?? "")).map((s) => s.name!))];
}

/**
 * Why a repeated sight asked about keeps its place: no answer for it, the repeat is gone from its day by now, it is
 * a fixed plan, or the answer's first offer is no real place (no name, no pin, or only words any place could have),
 * is farther than 5 km from the place it was chosen near, or is one the plan already holds.
 */
export type SightLeftOut = "unanswered" | "gone" | "fixed" | "unreal" | "far" | "taken";

/**
 * The days with each visit's first offered place that can go in, in the repeat's place (on its day wherever the
 * closing days have put it: dayOfRepeat), at its time, length and kind. An offer can't go in when it isn't a real
 * place within 5 km of the place it was chosen near or the plan already holds it; a visit keeps its repeat when none
 * can, or when the repeat is gone from its day by now. Pure. `done`: the repeats replaced; `reasons`: for each repeat
 * an answer was turned away for, the first reason (leftOut in lib/ai/repeated-meals.ts counts them).
 */
export function withSightReplacements<D extends Day>(
  days: D[],
  wanted: SightRepeat[],
  answer: SightAnswer
): { days: D[]; replaced: number; done: SightRepeat[]; reasons: Map<SightRepeat, SightLeftOut> } {
  let out = days;
  let replaced = 0;
  const done: SightRepeat[] = [];
  const reasons = new Map<SightRepeat, SightLeftOut>();
  for (const entry of answer.replacements ?? []) {
    const want = typeof entry.n === "number" ? wanted[entry.n - 1] : undefined;
    if (!want || !Array.isArray(entry.places)) continue;
    const turnedAway = (reason: SightLeftOut) => void (reasons.has(want) || reasons.set(want, reason));
    const at = dayOfRepeat(out, want);
    const index = at < 0 ? -1 : (out[at].activities ?? []).findIndex((s) => s.name === want.name && s.start_time === want.start_time);
    if (index < 0) {
      turnedAway("gone");
      continue;
    }
    const repeat = out[at].activities![index];
    // A fixed plan stays where the traveller put it, whatever was asked.
    if (isLockedActivity(repeat)) {
      turnedAway("fixed");
      continue;
    }
    const planned = out.flatMap((d) => d.activities ?? []).map((s) => nameTokens(s.name ?? ""));
    const offers = (entry.places as unknown[])
      .slice(0, MAX_OFFERS)
      .map((place) =>
        place && typeof place === "object"
          ? activityOf({ ...(place as Record<string, unknown>), type: want.type, start_time: want.start_time, duration_minutes: repeat.duration_minutes || 90 })
          : null
      );
    // Why an offer can't go in, in the order it is checked; null when it can.
    const whyNot = (activity: (typeof offers)[number]): SightLeftOut | null => {
      if (!activity?.coordinates) return "unreal";
      if (haversineKm(activity.coordinates, want.at) > NEAR_KM) return "far";
      const words = nameTokens(activity.name);
      if (words.length === 0) return "unreal";
      return planned.some((name) => samePlace(words, name)) ? "taken" : null;
    };
    const sight = offers.find((activity) => whyNot(activity) === null);
    if (!sight) {
      // The first offer's reason: the place the answer put first.
      if (offers.length > 0) turnedAway(whyNot(offers[0])!);
      continue;
    }
    const placed = { ...sight, type: want.type } as Activity;
    out = out.map((d, i) => (i === at ? { ...d, activities: (d.activities ?? []).map((s, j) => (j === index ? placed : s)) } : d));
    replaced++;
    done.push(want);
  }
  return { days: out, replaced, done, reasons };
}
