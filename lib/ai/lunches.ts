/**
 * A plan is asked for lunch on every full day (lib/ai/trip-prompt.ts) and still leaves it out of some: a day goes
 * from a morning sight to an afternoon one with nothing to eat between. So each full day without a midday meal gets
 * one: a real restaurant a short walk from the visit before it, from one short question for all such days, asked
 * while the days are settled so the plan isn't slower. It goes in twenty minutes after that visit ends, from noon and
 * by half past two, and the day's later stops move on to make room as for any stop put in (lib/trip/day-room.ts):
 * never a sight past the afternoon, a booked stop or a dated event. A restaurant that isn't a real place near that
 * visit (after a visit out of town, in the nearest village, never back in the city), or one the plan already holds,
 * is left out, and the day stays as it was. A day that eats at a food market at
 * midday, or spends it on one long visit (a day trip, a theme park), has its lunch; the first and last days are left as
 * they are, and so is a day with a ride, unless its one ride gets in by one o'clock (a ride leaving once lunch would be
 * over, an evening train or the way back from a day out, doesn't count): a route's ride to the next city gets in at
 * lunchtime, so lunch follows it there (or the stop where it gets in, its station), looked for near the first place
 * visited on arriving. That afternoon is already planned: when making room would push one of its sights out of it,
 * the first place visited on arriving is cut instead. A day with no room for lunch even so has a visit cut as little
 * as it takes, an hour and half its length at least, and the stops after it move on, still in by the late afternoon
 * and over by the evening: the first place visited on arriving, or the visit lunch follows, so lunch comes sooner.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { OUT_OF_TOWN_KM, townOf } from "@/lib/ai/dinners";
import { activityOf, held } from "@/lib/ai/must-dos";
import { nameTokens } from "@/lib/ai/assistant/saved-activities";
import { isMealStop } from "@/lib/trip/pace";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { isRide } from "@/lib/trip/far-pins";
import { shortenedToFit, shortestCut, withStopAt } from "@/lib/trip/day-room";
import { eatsAtMidday, LUNCH_FOLLOWS_RIDE_IN_BY } from "@/lib/trip/midday";
import { haversineKm } from "@/lib/map/geo";
import { formatMinutesToTime } from "@/lib/datetime/format";
import type { Activity, BudgetTier } from "@/types";

type Stop = Partial<Activity> & { name?: string; type?: string; start_time?: string; duration_minutes?: number; locked?: boolean };
type Day = { day_number?: number; date?: string; city?: string; activities?: Stop[] };

/** The earliest a lunch goes in, the hour it is best at, and the latest it may start. */
const EARLIEST = 12 * 60;
const BEST = 13 * 60;
const LATEST = 14 * 60 + 30;
/** From the end of the visit before it to lunch: the walk lib/trip/day-room.ts leaves between stops. */
const AFTER_MINUTES = 20;
const LUNCH_MINUTES = 60;
/** After a morning's ride, a quicker lunch on arriving: the afternoon there is already planned. */
const ARRIVAL_LUNCH_MINUTES = 45;
/** A visit's length when the plan gives none, as lib/trip/day-room.ts counts it. */
const DEFAULT_MINUTES = 90;
/** How far from the visit before it a lunch may be. */
const NEAR_KM = 3;
/**
 * After a visit out of town (lib/ai/dinners.ts OUT_OF_TOWN_KM), the nearest village's: as far as the twenty minutes
 * after the visit drive at a country pace (1.5 minutes a kilometre, as the dinners count the ride back to town).
 */
const OUT_OF_TOWN_NEAR_KM = 12;
/** Farther than this from where its city's days come back to, a visit isn't a day out: the city is a region or a label. */
const DAY_OUT_KM = 100;
/** A day's one ride getting in by then leaves lunch to the new place; a ride timed to the day keeps to it. */
const RIDE_IN_BY = LUNCH_FOLLOWS_RIDE_IN_BY;
/** A stop of the ride kind starting this soon after a ride ends is where it gets in (its station), not another ride. */
const GETS_IN_WITHIN = 45;
/** A ride leaving once the latest lunch would be over (an evening train, the way back from a day out) is none at midday. */
const AFTER_LUNCH = LATEST + LUNCH_MINUTES;
/** At most this many days in one question. */
const MAX_DAYS = 10;
const TIMEOUT_MS = 8000;
/** Asked twice at once, as dinners are (lib/ai/dinners.ts): a second answer fills days the first couldn't. */
const ASKS = 2;

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const endOf = (stop: Stop, start: number) => start + (stop.duration_minutes || DEFAULT_MINUTES);
const endsAt = (stop: Stop): number | null => {
  const start = minutesOf(stop.start_time);
  return start === null ? null : endOf(stop, start);
};
const byTime = (stops: Stop[]) => [...stops].sort((a, b) => (minutesOf(a.start_time) ?? 24 * 60) - (minutesOf(b.start_time) ?? 24 * 60));

/**
 * When lunch would start after a visit: twenty minutes after it ends, from noon, in whole quarter hours. On a packed
 * day the next stop starts sooner than that (a day put in time by code leaves ten minutes between stops): lunch then
 * takes that stop's start, from noon, and the stop moves on after it. None after half past two.
 */
function lunchAfter(visit: Stop, next?: Stop): number | null {
  const start = minutesOf(visit.start_time);
  if (start === null) return null;
  const end = endOf(visit, start);
  let time = Math.ceil(Math.max(EARLIEST, end + AFTER_MINUTES) / 15) * 15;
  const nextStarts = minutesOf(next?.start_time);
  if (nextStarts !== null && nextStarts < time && nextStarts >= EARLIEST && nextStarts >= end) time = nextStarts;
  return time <= LATEST ? time : null;
}

/**
 * The day with `lunch` right after `visit`, its later stops moved on to make room (lib/trip/day-room.ts). Null when
 * another stop starts between that visit and lunch, a sight would leave the afternoon, or a booked stop or a dated
 * event would move.
 */
function placedAfter<D extends Day>(day: D, visit: Stop, lunch: Stop): D | null {
  const order = byTime(day.activities ?? []);
  const at = order.indexOf(visit);
  const lunchStarts = minutesOf(lunch.start_time);
  if (at < 0 || lunchStarts === null) return null;
  const nextStarts = minutesOf(order[at + 1]?.start_time);
  if (nextStarts !== null && nextStarts < lunchStarts) return null;
  const made = withStopAt({ ...day, activities: order }, lunch, { keepShape: true }, at + 1);
  if (!made) return null;
  const kept = new Set(order);
  return (made.activities ?? []).some((stop) => stop.locked && !kept.has(stop)) ? null : made;
}

/**
 * As placedAfter; and on arriving (`onArriving`), when making room would push a sight out of the afternoon there, the
 * first place visited is cut instead, to end a short walk before the stop after it, an hour and half its length at
 * least (lib/trip/day-room.ts shortenedToFit): the afternoon keeps its times. Never a meal, a ride or a booked stop.
 */
function withLunchAfter<D extends Day>(day: D, visit: Stop, lunch: Stop, onArriving = false): D | null {
  const made = placedAfter(day, visit, lunch);
  if (made || !onArriving) return made;
  const order = byTime(day.activities ?? []);
  const at = order.indexOf(visit);
  const next = order[at + 1];
  const lunchStarts = minutesOf(lunch.start_time);
  if (at < 0 || !next || lunchStarts === null || next.locked || isMealStop(next) || isRide(next)) return null;
  // Where the first place starts once lunch is in: a short walk after lunch, which starts a short walk after `visit`.
  const lunchFrom = Math.max(lunchStarts, (endsAt(visit) ?? lunchStarts) + AFTER_MINUTES);
  const starts = lunchFrom + (lunch.duration_minutes || LUNCH_MINUTES) + AFTER_MINUTES;
  const cut = shortenedToFit({ ...next, start_time: formatMinutesToTime(starts) }, order.slice(at + 2));
  if (!cut || cut.duration_minutes === next.duration_minutes) return null;
  const activities = order.map((stop) => (stop === next ? { ...next, duration_minutes: cut.duration_minutes } : stop));
  return placedAfter({ ...day, activities }, visit, lunch);
}

/**
 * For a day with no room for lunch as it is: lunch after `visit` once a visit is cut as little as it takes, in whole
 * five minutes, an hour and half its length at least (lib/trip/day-room.ts shortestCut), the stops after it moving on,
 * each sight still in by the late afternoon and over by the evening. On arriving (`onArriving`) the first place visited
 * is cut and lunch keeps its time; otherwise `visit` is, and lunch comes sooner, twenty minutes after it as ever. With
 * the time lunch starts. Never a booked stop, a meal or a ride.
 */
function withCutFor<D extends Day>(day: D, visit: Stop, lunch: Stop, onArriving = false): { day: D; time: number } | null {
  const order = byTime(day.activities ?? []);
  const at = order.indexOf(visit);
  const cut = onArriving ? order[at + 1] : visit;
  if (at < 0 || !cut || cut.locked || isMealStop(cut) || isRide(cut)) return null;
  const length = cut.duration_minutes || DEFAULT_MINUTES;
  for (let minutes = Math.floor((length - 1) / 5) * 5; minutes >= shortestCut(length); minutes -= 5) {
    const shorter = { ...cut, duration_minutes: minutes };
    const activities = order.map((stop) => (stop === cut ? shorter : stop));
    const time = onArriving ? minutesOf(lunch.start_time) : lunchAfter(shorter, order[at + 1]);
    if (time === null) return null;
    const meal = { ...lunch, start_time: formatMinutesToTime(time) };
    const made = placedAfter({ ...day, activities }, onArriving ? visit : shorter, meal);
    if (made) return { day: made, time };
  }
  return null;
}

const lunchAt = (time: number, minutes = LUNCH_MINUTES): Stop => ({ name: "Lunch", type: "restaurant", start_time: formatMinutesToTime(time), duration_minutes: minutes });

/** A day without lunch: the stop lunch follows, where it is looked for, and when lunch starts after it. */
export interface LunchWanted {
  /** The stop lunch follows: a visit, looked for near it, or the day's ride. */
  after: string;
  /** After a ride, the first place visited on arriving, which `at` is: the ride has no pin. */
  near?: string;
  at: { lat: number; lng: number };
  date: string;
  city: string;
  time: string;
  /** A visit out of town: how far, in km, from where its city's days come back to (lib/ai/dinners.ts townOf). */
  outOfTown?: number;
}

/**
 * The full days (not the plan's first or last) that don't eat at midday, each with the stop lunch follows: of those
 * that leave room for it, the one it comes nearest one o'clock after, and when none does, the first that does once a
 * visit is cut as little as it takes (withCutFor), at the time lunch then starts. A day with a ride counts only when
 * its one ride gets in by one o'clock (the stop where it gets in, its station, is part of it; a ride leaving from half
 * past three doesn't count), and then only what comes after arriving: the visits there, and the ride itself or that
 * stop, after which lunch is looked for near the first place visited on arriving.
 */
/** Which of the plan's first and last days count as full days: those the traveller gave no time of arriving or leaving for. */
export interface FullEnds {
  first?: boolean;
  last?: boolean;
}

/** The first and last days are full days when the trip gives no time for arriving on the one or leaving on the other. */
export const fullEnds = (params: { arrival?: unknown; departure?: unknown }): FullEnds => ({ first: !params.arrival, last: !params.departure });

/**
 * Out all day: a visit or a ride by half past eleven, and something from five (a dinner counts). A half day isn't.
 * A day begun on a ride is then read as any day of arriving: lunch after it when it gets in by one.
 */
const OUT_BY = 11 * 60 + 30;
const OUT_FROM = 17 * 60;
function outAllDay(stops: Stop[]): boolean {
  return (
    stops.some((stop) => !isMealStop(stop) && (minutesOf(stop.start_time) ?? 24 * 60) <= OUT_BY) &&
    stops.some((stop) => (minutesOf(stop.start_time) ?? -1) >= OUT_FROM)
  );
}

export function daysWithoutLunch(days: Day[], destination: string, ends: FullEnds = {}): LunchWanted[] {
  return days
    .flatMap((day, i) => {
      const stops = day.activities ?? [];
      const firstDay = i === 0;
      const lastDay = i === days.length - 1;
      // The first and last days only when the trip makes them full days and the traveller is out all of it.
      if ((firstDay && !ends.first) || (lastDay && !ends.last) || ((firstDay || lastDay) && !outAllDay(stops))) return [];
      if (!day.date || stops.length === 0 || eatsAtMidday(stops)) return [];
      // A stop of the ride kind with no way of travelling, soon after a ride, is where it gets in (its station): part
      // of that ride, not another one.
      const rides = byTime(stops.filter(isRide));
      const getsIn = (move: Stop, stop: Stop) => {
        const [ends, starts] = [endsAt(move), minutesOf(stop.start_time)];
        return !stop.transport_mode && ends !== null && starts !== null && starts >= ends && starts <= ends + GETS_IN_WITHIN;
      };
      const stations = rides.filter((stop, k) => k > 0 && getsIn(rides[k - 1], stop));
      // A ride leaving after lunch would be over doesn't move the midday: lunch is had where the day is then.
      const moves = rides.filter((stop) => !stations.includes(stop) && (minutesOf(stop.start_time) ?? 0) < AFTER_LUNCH);
      const ride = moves.length === 1 ? moves[0] : undefined;
      const arrives = ride ? endsAt(ride) : null;
      if (moves.length > 0 && (arrives === null || arrives > RIDE_IN_BY)) return [];
      // What lunch follows on arriving: the stop where the ride gets in, or the ride itself.
      const landed = ride ? (stations.find((stop) => getsIn(ride, stop)) ?? ride) : undefined;
      const visits = stops.filter(
        (stop) =>
          stop.name &&
          !isMealStop(stop) &&
          !isRide(stop) &&
          isRealPoint(stop.coordinates) &&
          (arrives === null || (minutesOf(stop.start_time) ?? -1) >= arrives)
      );
      const first = ride ? byTime(visits)[0] : undefined;
      const order = byTime(stops);
      const choices = [...visits, ...(landed && first ? [landed] : [])]
        .map((stop) => ({ stop, time: lunchAfter(stop, order[order.indexOf(stop) + 1]) }))
        .filter((choice): choice is { stop: Stop; time: number } => choice.time !== null)
        .sort((a, b) => Math.abs(a.time - BEST) - Math.abs(b.time - BEST) || a.time - b.time);
      const lunchFor = (stop: Stop, time: number) => lunchAt(time, stop === landed ? ARRIVAL_LUNCH_MINUTES : LUNCH_MINUTES);
      // Where the day has room for lunch as it is; failing that, once a visit is cut as little as it takes, at the time
      // lunch then starts.
      const fits =
        choices.find(({ stop, time }) => withLunchAfter(day, stop, lunchFor(stop, time), stop === landed) !== null) ??
        choices
          .map(({ stop, time }) => ({ stop, time: withCutFor(day, stop, lunchFor(stop, time), stop === landed)?.time ?? null }))
          .find((choice): choice is { stop: Stop; time: number } => choice.time !== null);
      const near = fits?.stop === landed ? first : undefined;
      const point = near ? near.coordinates : fits?.stop.coordinates;
      if (!fits?.stop.name || !isRealPoint(point)) return [];
      const town = townOf(days, day.city);
      const out = town ? haversineKm(point, town) : 0;
      return [
        {
          after: fits.stop.name,
          ...(near?.name ? { near: near.name } : {}),
          at: { lat: point.lat, lng: point.lng },
          date: day.date,
          city: day.city || destination,
          time: formatMinutesToTime(fits.time),
          ...(out > OUT_OF_TOWN_KM && out <= DAY_OUT_KM ? { outOfTown: Math.round(out) } : {}),
        },
      ];
    })
    .slice(0, MAX_DAYS);
}

const PLACE: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    n: { type: SchemaType.INTEGER, description: "The day's number in the list" },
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
  properties: { lunches: { type: SchemaType.ARRAY, items: PLACE } },
  required: ["lunches"],
};

/** What the model answers: each lunch is checked before it goes in (withLunches). */
export interface LunchAnswer {
  lunches?: Array<Record<string, unknown>>;
}

const BUDGET_WORDS: Record<BudgetTier, string> = {
  budget: "inexpensive, where locals eat",
  balanced: "mid-priced",
  premium: "upscale",
};

type LunchOptions = { budgetTier?: BudgetTier; diets?: string[]; language: SupportedLanguage; taken?: string[] };

/**
 * A visit out of town says so: asked only for a lunch a short walk from it, the model named one in the city the day
 * was given, and it was turned away as far.
 */
function outOfTownAsk(w: LunchWanted): string {
  if (!w.outOfTown) return "";
  const city = w.city.split(",")[0].trim();
  return `, ${w.outOfTown} km out of ${city}: the nearest real place to eat to it, in the next village if none is closer, not one back in ${city}`;
}

/** The question: each day's visit, where it is and when lunch starts, the budget and diets, and the places the plan eats at. */
export function lunchQuestion(wanted: LunchWanted[], opts: LunchOptions): string {
  return [
    "Name one real restaurant for lunch on each of these days, a short walk from the place visited just before it, open for lunch at that time on that date:",
    ...wanted.map(
      (w, i) =>
        `${i + 1}. ${w.city}, ${w.date}: lunch at ${w.time}, ${w.near ? `on arriving, a short walk from ${w.near}` : `after ${w.after}`} (${w.at.lat.toFixed(5)}, ${w.at.lng.toFixed(5)})${outOfTownAsk(w)}`
    ),
    "",
    `Each one ${BUDGET_WORDS[opts.budgetTier ?? "balanced"]}${opts.diets?.length ? `, with good choices for a ${opts.diets.join(" and ")} diet` : ""}: a local place rather than a fast-food chain, and a different restaurant each day.`,
    ...(opts.taken?.length ? [`None the plan already has: ${opts.taken.join("; ")}.`] : []),
    `Write each name as Google Maps shows it, its exact coordinates, and the description (about 20 words: what to eat there and why) in ${LANGUAGE_NAMES[opts.language]}.`,
  ].join("\n");
}

/**
 * Lunches for the days without one, as the model sees them: every answer's, the first answer's first, so a later
 * answer's lunch goes in only on a day the earlier ones couldn't fill (withLunches). No answer when there is nothing
 * to ask, no key, or every question fails or takes too long: the days then stay as they were.
 */
export async function askForLunches(wanted: LunchWanted[], opts: LunchOptions): Promise<{ answer: LunchAnswer; costUsd: number }> {
  if (wanted.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { answer: {}, costUsd: 0 };
  // The dinners' model: the plans' own, which knows the places to eat.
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
  const question = lunchQuestion(wanted, opts);
  const askOnce = async (): Promise<{ answer: LunchAnswer; costUsd: number }> => {
    try {
      const result = await withTimeout(model.generateContent(question), TIMEOUT_MS, "Lunches");
      const usage = result.response.usageMetadata;
      recordGeminiUsage(modelName, usage);
      return { answer: JSON.parse(result.response.text()) as LunchAnswer, costUsd: geminiCostUsd(modelName, usage) };
    } catch (err) {
      console.warn("[lunches] not asked:", err instanceof Error ? err.message : String(err));
      return { answer: {}, costUsd: 0 };
    }
  };
  const answers = await Promise.all(Array.from({ length: ASKS }, askOnce));
  return {
    answer: { lunches: answers.flatMap((a) => (Array.isArray(a.answer.lunches) ? a.answer.lunches : [])) },
    costUsd: answers.reduce((sum, a) => sum + a.costUsd, 0),
  };
}

/**
 * Why a day asked about is still without lunch: no answer for it, the visit it follows has left the plan or has no real
 * pin, lunch would start after half past two, the answer is no real place (no name, no pin), is farther than 3 km from
 * that visit (12 from one out of town), or is a place the plan already holds, or the day has no room for it there
 * (another stop starts first, a sight would leave the afternoon, or a booked stop would move).
 */
export type LunchLeftOut = "unanswered" | "gone" | "unplaced" | "late" | "unreal" | "far" | "taken" | "full";

/** How many days asked about still have no lunch, by why: the first answer turned away for each, or no answer. */
export type LunchesLeft = Partial<Record<LunchLeftOut, number>>;

/** Two or more counts of days left without lunch, as one. */
export function lunchesLeftTogether(...lefts: LunchesLeft[]): LunchesLeft {
  const out: LunchesLeft = {};
  for (const left of lefts) {
    for (const [why, n] of Object.entries(left) as Array<[LunchLeftOut, number]>) out[why] = (out[why] ?? 0) + n;
  }
  return out;
}

/**
 * The days with each answered lunch right after the visit it was chosen near, wherever that visit now is: twenty
 * minutes after it ends, from noon, as a restaurant, the day's later stops moved on. Left out when it isn't a real
 * place within 3 km of that visit (after one out of town, 12: the nearest village), the plan already holds it, it would
 * start after half past two, the day eats at midday by now, or the day has no room for it, even once a visit is cut as
 * little as it takes (withCutFor). `left` says, for the days asked about that still have none, why. Pure.
 */
export function withLunches<D extends Day>(
  days: D[],
  wanted: LunchWanted[],
  answer: LunchAnswer
): { days: D[]; added: number; left: LunchesLeft } {
  let out = days;
  let added = 0;
  // For each day asked about, the first reason an answer for it was turned away; and the days that have lunch now.
  const why = new Map<number, LunchLeftOut>();
  const fed = new Set<number>();
  for (const entry of Array.isArray(answer.lunches) ? answer.lunches : []) {
    const number = entry?.n;
    const n = typeof number === "number" ? number - 1 : -1;
    const want = wanted[n];
    if (!want) continue;
    const turnedAway = (reason: LunchLeftOut) => void (why.has(n) || why.set(n, reason));
    const at = out.findIndex((d) => (d.activities ?? []).some((s) => s.name === want.after));
    if (at < 0) {
      turnedAway("gone");
      continue;
    }
    if (eatsAtMidday(out[at].activities ?? [])) {
      fed.add(n);
      continue;
    }
    const visit = (out[at].activities ?? []).find((s) => s.name === want.after)!;
    const order = byTime(out[at].activities ?? []);
    const time = lunchAfter(visit, order[order.indexOf(visit) + 1]);
    if (time === null) {
      turnedAway("late");
      continue;
    }
    // A ride has no pin: lunch after it is looked for near the first place visited on arriving (want.at).
    if (!want.near && !isRealPoint(visit.coordinates)) {
      turnedAway("unplaced");
      continue;
    }
    const cost = Number(entry.cost_per_person_usd);
    const activity = activityOf({
      ...entry,
      type: "restaurant",
      start_time: formatMinutesToTime(time),
      duration_minutes: want.near ? ARRIVAL_LUNCH_MINUTES : LUNCH_MINUTES,
      ...(Number.isFinite(cost) && cost > 0 ? { estimated_cost: { amount: Math.round(cost), currency: "USD", tier: "moderate" } } : {}),
    });
    const words = activity ? nameTokens(activity.name) : [];
    if (!activity?.coordinates || words.length === 0) {
      turnedAway("unreal");
      continue;
    }
    if (haversineKm(activity.coordinates, want.at) > (want.outOfTown ? OUT_OF_TOWN_NEAR_KM : NEAR_KM)) {
      turnedAway("far");
      continue;
    }
    const names = out.flatMap((d) => d.activities ?? []).map((s) => nameTokens(s.name ?? ""));
    if (held(words, names)) {
      turnedAway("taken");
      continue;
    }
    const meal = { ...activity, type: "restaurant" };
    const onArriving = Boolean(want.near);
    // Failing room as the day is, once a visit is cut as little as it takes.
    const day =
      withLunchAfter(out[at], visit, meal, onArriving) ?? withCutFor(out[at], visit, meal, onArriving)?.day ?? null;
    if (!day) {
      turnedAway("full");
      continue;
    }
    out = out.map((d, i) => (i === at ? day : d));
    added++;
    fed.add(n);
  }
  const left: LunchesLeft = {};
  wanted.forEach((_, n) => {
    if (fed.has(n)) return;
    const reason = why.get(n) ?? "unanswered";
    left[reason] = (left[reason] ?? 0) + 1;
  });
  return { days: out, added, left };
}
