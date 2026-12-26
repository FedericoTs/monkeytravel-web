/**
 * A plan can name the same restaurant on two days, more often the longer the
 * trip: a kaiseki house in Kyoto, a bún chả place in Hanoi, each twice. Each
 * later visit gets another real restaurant near the stop before it, at the
 * same time, from short questions asked beside the dinner question so the
 * plan isn't slower: three restaurants for each, best first, and the first
 * that is a real place near that stop the plan doesn't hold yet goes in. When
 * none is, the repeat stays. Cafés, bars and a hotel's breakfast are left
 * alone: going back to them is natural.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { activityOf, held } from "@/lib/ai/must-dos";
import { nameTokens, ownWords } from "@/lib/ai/assistant/saved-activities";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { haversineKm } from "@/lib/map/geo";
import { ASKS, inParts, numberedAsOne } from "@/lib/ai/in-parts";
import type { Activity, BudgetTier } from "@/types";

type Stop = Partial<Activity> & { name?: string; type?: string; start_time?: string; duration_minutes?: number };
type Day = { day_number?: number; date?: string; city?: string; activities?: Stop[] };

/** How far from the place it was chosen near a replacement may be. */
const NEAR_KM = 5;
/** At most this many repeats asked about for one plan. */
export const MAX_REPEATS = 10;
const TIMEOUT_MS = 8000;

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** A restaurant the trip goes back to is a repeat; a hotel's breakfast isn't. */
export const isRestaurant = (s: Stop) => (s.type === "restaurant" || s.type === "food") && !/\b(hotel|hostel|breakfast)\b/i.test(s.name ?? "");

/** A restaurant's words, and those of its own: "Trattoria da Enzo al 29" is enzo (ownWords). */
export type Named = { words: string[]; own: string[] };
/** A restaurant's name as sameRestaurant reads it, in the city it is in. */
export const namedIn = (name: string, city: string): Named => ({ words: nameTokens(name), own: ownWords(name, city) });
const eachInOther = (a: string[], b: string[]) => held(a, [b]) && held(b, [a]);
/** A name's other words: the kind of place (trattoria, ristorante) and the city's name. */
const others = (n: Named) => n.words.filter((w) => !n.own.includes(w));
/**
 * The same place, written either way round: each name's words of its own are all in the other's ("Da Enzo al 29" is
 * "Trattoria da Enzo al 29") and, when both say what kind of place they are, they share it ("Osteria da Enzo" is not
 * "Trattoria da Enzo"); when a name has no words of its own, all its words are in the other's.
 */
export const sameRestaurant = (a: Named, b: Named) =>
  a.own.length > 0 && b.own.length > 0
    ? eachInOther(a.own, b.own) && (others(a).length === 0 || others(b).length === 0 || others(a).some((w) => others(b).includes(w)))
    : eachInOther(a.words, b.words);

/** A restaurant the plan visits again on a later day, or one priced past its budget, and where another is looked for. */
export interface RepeatWanted {
  /** The restaurant to replace, as named on its day. */
  name: string;
  date: string;
  /** Its time, kept by the restaurant that replaces it. */
  start_time: string;
  /** The stop before it with a pin, or the restaurant itself when none comes before. */
  near: string;
  at: { lat: number; lng: number };
  city: string;
  /** Why it goes: priced past the trip's budget (overBudgetMeals); a repeat when absent. */
  why?: "over_budget";
  /** For a meal priced past the budget, what its replacement must cost less than, a person, in US dollars. */
  under?: number;
}

/** The stop before `index` with a pin, else the stop itself when it has one: where a replacement is looked for. */
export function anchorOf(stops: Stop[], index: number): Stop | undefined {
  const before = stops
    .slice(0, index)
    .reverse()
    .find((s) => s.name && s.type !== "transport" && isRealPoint(s.coordinates));
  const anchor = before ?? (isRealPoint(stops[index].coordinates) ? stops[index] : undefined);
  return anchor?.name && anchor.coordinates ? anchor : undefined;
}

/**
 * The most a meal may cost one person, in US dollars, on a trip of each budget: past it is fine dining the traveller
 * didn't choose (a starred tasting menu on a balanced trip), well above what such plans' meals cost. A premium trip
 * has none.
 */
export const MEAL_CEILING_USD: Partial<Record<BudgetTier, number>> = { budget: 60, balanced: 100 };

/** Whether the traveller's own words ask for fine dining ("one Michelin dinner", "a tasting menu"): the ceiling is off. */
export const asksForFineDining = (words: string | undefined): boolean =>
  /michelin|fine[- ]?dining|tasting[- ]menu|starred|gourmet|splurge|gastron[oó]m/i.test(words ?? "");

/**
 * Each meal priced at or past its trip's ceiling (MEAL_CEILING_USD), with the stop before it: replaced like a repeat,
 * by a restaurant of the trip's budget near the same place. Priced, not named: a starred street stall at $35 stays.
 * Left alone: a day in `keep.dates` (a special trip's evening, whose celebrated table is asked for), a place the
 * traveller named (`keep.asked`), and a price not in US dollars (the plan's prices are).
 */
export function overBudgetMeals(
  days: Day[],
  destination: string,
  budgetTier: BudgetTier | undefined,
  keep: { dates?: string[]; asked?: (stop: { name?: string }) => boolean } = {}
): RepeatWanted[] {
  const ceiling = MEAL_CEILING_USD[budgetTier ?? "balanced"];
  if (!ceiling) return [];
  const wanted: RepeatWanted[] = [];
  for (const day of days) {
    if (!day.date || keep.dates?.includes(day.date)) continue;
    const stops = [...(day.activities ?? [])].sort((a, b) => (minutesOf(a.start_time) ?? 24 * 60) - (minutesOf(b.start_time) ?? 24 * 60));
    stops.forEach((stop, i) => {
      const cost = stop.estimated_cost;
      if (!isRestaurant(stop) || !stop.name || !stop.start_time || cost?.currency !== "USD" || !(Number(cost.amount) >= ceiling)) return;
      if (keep.asked?.(stop)) return;
      const anchor = anchorOf(stops, i);
      if (!anchor?.name || !anchor.coordinates) return;
      wanted.push({
        name: stop.name,
        date: day.date!,
        start_time: stop.start_time,
        near: anchor.name,
        at: { lat: anchor.coordinates.lat, lng: anchor.coordinates.lng },
        city: day.city || destination,
        why: "over_budget",
        under: ceiling,
      });
    });
  }
  return wanted.slice(0, MAX_REPEATS);
}

/** Each later day's visit to a restaurant the plan already visits on an earlier day. */
export function repeatedRestaurants(days: Day[], destination: string): RepeatWanted[] {
  const earlier: Named[] = [];
  const wanted: RepeatWanted[] = [];
  for (const day of days) {
    const stops = [...(day.activities ?? [])].sort((a, b) => (minutesOf(a.start_time) ?? 24 * 60) - (minutesOf(b.start_time) ?? 24 * 60));
    const today: Named[] = [];
    stops.forEach((stop, i) => {
      if (!isRestaurant(stop) || !stop.name) return;
      const named = namedIn(stop.name, day.city || destination);
      if (named.words.length === 0) return;
      today.push(named);
      if (!day.date || !stop.start_time || !earlier.some((w) => sameRestaurant(named, w))) return;
      const anchor = anchorOf(stops, i);
      if (!anchor?.name || !anchor.coordinates) return;
      wanted.push({
        name: stop.name,
        date: day.date,
        start_time: stop.start_time,
        near: anchor.name,
        at: { lat: anchor.coordinates.lat, lng: anchor.coordinates.lng },
        city: day.city || destination,
      });
    });
    earlier.push(...today);
  }
  return wanted.slice(0, MAX_REPEATS);
}

const sameMeal = (a: RepeatWanted, b: RepeatWanted) => a.date === b.date && a.name === b.name;

/**
 * The meals a plan replaces, each once: the restaurants it repeats on a later day, and the meals priced past its
 * budget (overBudgetMeals) that aren't among them, none of those when the traveller's own words ask for fine dining.
 * A repeat priced past the budget too must also come in under it.
 */
export function mealsToReplace(
  days: Day[],
  destination: string,
  trip: { budgetTier?: BudgetTier; requirements?: string; keep?: Parameters<typeof overBudgetMeals>[3] }
): { repeats: RepeatWanted[]; priced: RepeatWanted[] } {
  const dear = asksForFineDining(trip.requirements) ? [] : overBudgetMeals(days, destination, trip.budgetTier, trip.keep);
  const repeats = repeatedRestaurants(days, destination).map((repeat) => {
    const also = dear.find((w) => sameMeal(w, repeat));
    return also ? { ...repeat, under: also.under } : repeat;
  });
  return { repeats, priced: dear.filter((w) => !repeats.some((r) => sameMeal(r, w))) };
}

const PLACE: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    n: { type: SchemaType.INTEGER, description: "The meal's number in the list" },
    name: { type: SchemaType.STRING },
    description: { type: SchemaType.STRING },
    location: { type: SchemaType.STRING, description: "The neighbourhood" },
    coordinates: {
      type: SchemaType.OBJECT,
      properties: { lat: { type: SchemaType.NUMBER }, lng: { type: SchemaType.NUMBER } },
      required: ["lat", "lng"],
    },
    cost_per_person_usd: { type: SchemaType.NUMBER },
  },
  required: ["n", "name", "description", "location", "coordinates"],
};
const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: { replacements: { type: SchemaType.ARRAY, items: PLACE, description: "Three for each meal, best first" } },
  required: ["replacements"],
};

/** What the model answers: a meal's replacements are checked best first, before one goes in (withReplacements). */
export interface RepeatAnswer {
  replacements?: Array<Record<string, unknown>>;
}

const BUDGET_WORDS: Record<BudgetTier, string> = {
  budget: "inexpensive, where locals eat",
  balanced: "mid-priced",
  premium: "a special, upscale",
};

/** `asked`: the traveller's own words, when a change they asked for made the repeats: what each meal must still fit. */
type RepeatOptions = { budgetTier?: BudgetTier; diets?: string[]; language: SupportedLanguage; taken?: string[]; asked?: string };

/**
 * The question: each repeat's place, date and time, the budget and diets, and the places the plan already eats at.
 * Asked for one restaurant a meal, the model named places the plan already had; three, best first, leave room for one
 * that can go in.
 */
export function repeatQuestion(wanted: RepeatWanted[], opts: RepeatOptions): string {
  const priced = wanted.some((w) => w.why === "over_budget");
  return [
    `${priced ? "" : "This trip names the same restaurant on two days. "}Name three other real restaurants for each of these meals, best first, within a short walk or ride of the place named, open at that time on that date:`,
    ...wanted.map(
      (w, i) =>
        `${i + 1}. ${w.city}, ${w.date} at ${w.start_time}, near ${w.near} (${w.at.lat.toFixed(5)}, ${w.at.lng.toFixed(5)}), instead of ${w.name}${
          w.why === "over_budget" ? ", priced past this trip's budget" : priced ? ", named on another day too" : ""
        }`
    ),
    "",
    `Each one ${BUDGET_WORDS[opts.budgetTier ?? "balanced"]}${opts.diets?.length ? `, with good choices for a ${opts.diets.join(" and ")} diet` : ""}, a local place rather than a fast-food chain, and a different restaurant each time.`,
    ...(opts.asked?.trim() ? [`The traveller asked: "${opts.asked.trim().replace(/\s+/g, " ").slice(0, 300)}". Each one must still fit that.`] : []),
    ...(opts.taken?.length ? [`None the plan already has: ${opts.taken.join("; ")}.`] : []),
    `Write each name as Google Maps shows it, its exact coordinates, and the description (about 20 words: what to eat there and why) in ${LANGUAGE_NAMES[opts.language]}.`,
  ].join("\n");
}

/**
 * Other restaurants for each repeat, as the model sees them, asked about a few meals at a time and each part ASKS times
 * at once (lib/ai/in-parts.ts): every first answer's restaurants, then every second's, so a meal no restaurant in the
 * first answer could replace takes the second's. No answer when there is nothing to ask or no key, and none from a
 * question that fails or takes too long: those meals then stay.
 */
export async function askForReplacements(wanted: RepeatWanted[], opts: RepeatOptions): Promise<{ answer: RepeatAnswer; costUsd: number }> {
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
  const askOnce = async (part: RepeatWanted[]): Promise<{ answer: RepeatAnswer; costUsd: number }> => {
    try {
      const result = await withTimeout(model.generateContent(repeatQuestion(part, opts)), TIMEOUT_MS, "Repeated restaurants");
      const usage = result.response.usageMetadata;
      recordGeminiUsage(modelName, usage);
      return { answer: JSON.parse(result.response.text()) as RepeatAnswer, costUsd: geminiCostUsd(modelName, usage) };
    } catch (err) {
      console.warn("[repeated-meals] not asked:", err instanceof Error ? err.message : String(err));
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

/**
 * Where a repeat asked about before the closing days ordered the days is now (lib/ai/closing-days.ts gives each day's
 * stops another date): the day with it at its time and the place it was chosen near, on its date or wherever that
 * order has put it since; else the day on its date. -1 when there is none.
 */
export function dayOfRepeat(
  days: Array<{ date?: string; activities?: Array<{ name?: string; start_time?: string }> }>,
  want: { name: string; date: string; start_time: string; near: string }
): number {
  const holds = (d: (typeof days)[number]) =>
    (d.activities ?? []).some((s) => s.name === want.name && s.start_time === want.start_time) &&
    (d.activities ?? []).some((s) => s.name === want.near);
  const onDate = days.findIndex((d) => d.date === want.date && holds(d));
  const moved = onDate >= 0 ? onDate : days.findIndex(holds);
  return moved >= 0 ? moved : days.findIndex((d) => d.date === want.date);
}

/**
 * Why a meal asked about keeps its place: no answer for it, it is gone from its day by now, the answer costs as much
 * as the meal priced past the budget, is no real place (no name, no pin, or only words any place could have), is
 * farther than 5 km from the place it was chosen near, or is a place the plan already holds.
 */
export type RepeatLeftOut = "unanswered" | "gone" | "pricey" | "unreal" | "far" | "taken";

/**
 * Of the items a step asked about (this file's meals, the visits of lib/ai/repeated-sights.ts, the gaps of
 * lib/ai/long-gaps.ts), how many it left as they were, by why: the first reason an answer for each was turned away
 * for, or "unanswered" when no answer came for it.
 */
export function leftOut<W, R extends string>(
  wanted: W[],
  out: { done: W[]; reasons: Map<W, R> }
): Partial<Record<R | "unanswered", number>> {
  const left: Partial<Record<R | "unanswered", number>> = {};
  for (const want of wanted) {
    if (out.done.includes(want)) continue;
    const reason: R | "unanswered" = out.reasons.get(want) ?? "unanswered";
    left[reason] = (left[reason] ?? 0) + 1;
  }
  return left;
}

/**
 * The days with each meal's first answered restaurant that can go in, in its repeat's place (dayOfRepeat), at the
 * repeat's time and length; the answers after it for that meal are left alone, or one could take the same evening on
 * another day. Left out when it isn't a real place within 5 km of the place it was chosen near, the plan already holds
 * it, the repeat is gone from its day by now, or, for a meal priced past the budget, it costs as much. Pure. `done`:
 * the meals replaced; `reasons`: for each meal an answer was turned away for, the first reason (leftOut counts them).
 */
export function withReplacements<D extends Day>(
  days: D[],
  wanted: RepeatWanted[],
  answer: RepeatAnswer
): { days: D[]; replaced: number; done: RepeatWanted[]; reasons: Map<RepeatWanted, RepeatLeftOut> } {
  let out = days;
  let replaced = 0;
  const done: RepeatWanted[] = [];
  const reasons = new Map<RepeatWanted, RepeatLeftOut>();
  for (const entry of answer.replacements ?? []) {
    const want = typeof entry.n === "number" ? wanted[entry.n - 1] : undefined;
    if (!want || done.includes(want)) continue;
    const turnedAway = (reason: RepeatLeftOut) => void (reasons.has(want) || reasons.set(want, reason));
    const at = dayOfRepeat(out, want);
    const index = at < 0 ? -1 : (out[at].activities ?? []).findIndex((s) => s.name === want.name && s.start_time === want.start_time);
    if (index < 0) {
      turnedAway("gone");
      continue;
    }
    const repeat = out[at].activities![index];
    const cost = Number(entry.cost_per_person_usd);
    if (want.under !== undefined && Number.isFinite(cost) && cost >= want.under) {
      turnedAway("pricey");
      continue;
    }
    const activity = activityOf({
      ...entry,
      type: "restaurant",
      start_time: want.start_time,
      duration_minutes: repeat.duration_minutes || 90,
      ...(Number.isFinite(cost) && cost > 0 ? { estimated_cost: { amount: Math.round(cost), currency: "USD", tier: "moderate" } } : {}),
    });
    const words = activity ? nameTokens(activity.name) : [];
    if (!activity?.coordinates || words.length === 0) {
      turnedAway("unreal");
      continue;
    }
    if (haversineKm(activity.coordinates, want.at) > NEAR_KM) {
      turnedAway("far");
      continue;
    }
    const names = out.flatMap((d) => d.activities ?? []).map((s) => nameTokens(s.name ?? ""));
    if (held(words, names)) {
      turnedAway("taken");
      continue;
    }
    const restaurant = { ...activity, type: "restaurant" } as Activity;
    out = out.map((d, i) => (i === at ? { ...d, activities: (d.activities ?? []).map((s, j) => (j === index ? restaurant : s)) } : d));
    replaced++;
    done.push(want);
  }
  return { days: out, replaced, done, reasons };
}
