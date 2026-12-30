/**
 * Plans put sights on days they're shut. Writing a whole plan, the model gets
 * weekly closing days wrong that it gets right when asked about one place at a
 * time. So once a plan is written, one short question asks on which weekdays
 * each of its sights, markets, gardens and shops is shut, and the days are put in the order
 * that leaves the fewest of them on such a day. Each date keeps its place and
 * number; the days' contents move. Meals are not asked about: the model's word
 * on a restaurant's closing day is unreliable.
 *
 * Holidays close sights whatever their weekday, and a plan puts them there even
 * when told the holiday (the Louvre on Christmas Day, the Statue of Liberty on
 * Thanksgiving). So the same question also asks which of the plan's holiday
 * dates each place is shut on.
 *
 * A moved day's words were written for its old date; those that name it are
 * re-worded for the new one (lib/ai/moved-day-words.ts).
 *
 * Some plans have no order that keeps every sight open: on Christmas Day each
 * day may hold a museum shut that day. A stop still shut after the reorder
 * moves on its own to a day it is open, when one has room for it in the day,
 * or trades days with a sight of that day. One the traveller asked for by name
 * takes the place of a sight they didn't, when nothing else gets it to a day
 * it is open. One with nowhere to go (shut on every date of the trip, or every
 * open day full) is swapped for an open place, when the route asks for that
 * (lib/ai/closed-swaps.ts).
 *
 * When they said when they arrive or leave, that day is planned for the hours
 * they are there: it keeps its date, and takes a moved stop only inside those
 * hours (lib/ai/travel-days.ts).
 */
import { easterSunday } from "@/lib/ai/easter";
import { withClosingNotes, withKnownClosings, type OpenHours } from "@/lib/ai/known-closings";
import { insideHours, keepInsideHours, knownHoursFor, type InsideHours } from "@/lib/ai/visit-hours";
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor, type GeminiModelId } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { rewordMovedDays, type WordDay, type WordStop } from "@/lib/ai/moved-day-words";
import { askSeasonalClosings, placesForTheSeason, tripDates, withSeasonalClosings } from "@/lib/ai/seasonal-closings";
import { festiveMarketsOpen } from "@/lib/ai/festive-markets";
import { isTravelDay, outsideTravel, type Travel } from "@/lib/ai/travel-days";
import {
  isDaytimeSight,
  keepsToTheDay,
  notBefore,
  plannedMinutes,
  shortenedToFit,
  startsApart,
  withRoomClearedFor,
  withStopAt,
  type RoomRules,
  type TimedStop as DayRoomStop,
} from "@/lib/trip/day-room";
import { isMealStop } from "@/lib/trip/pace";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** A place's name, lower-cased, to the weekdays it is shut. */
export type Closings = Map<string, Weekday[]>;
/** A place's name, lower-cased, to the plan's dates (YYYY-MM-DD) it is shut on besides its weekdays. */
export type ShutDates = Map<string, string[]>;
/** What the closing step found shut: weekly closing days and shut dates, the season included. */
export type Shut = { closings: Closings; shutDates: ShutDates };
/** The model saying nothing: what the checked list makes of a plan on its own. */
const NO_ANSWER: { closings: Closings; shutDates: ShutDates } = { closings: new Map(), shutDates: new Map() };

type Day = WordDay;

/**
 * The kinds of stop asked about. Gardens close on holidays (a botanical garden on Christmas Day) and so do shops (a
 * department store on New Year's Day); open-air parks come back open. Nature stops (a hike, a waterfall) are open,
 * but a garden, zoo or aquarium can come typed as one too: those are asked by their name.
 */
const ASKED = new Set(["museum", "landmark", "attraction", "market", "entertainment", "tour", "spa", "activity", "park", "shopping"]);
/** A name with gates and opening days, without accents, lower case: a botanical garden, a zoo, an aquarium. */
const GATED = /\b(?:botani\w*|gardens?|jardin\w*|giardin\w*|jardim\w*|\w*garten|gyoen|zoo|zoolog\w*|ac?quari\w*|arboret\w*|conservator\w*|hortus)\b/;
const isAsked = (stop: { name?: string; type?: string }): boolean =>
  ASKED.has(String(stop.type)) ||
  (stop.type === "nature" && GATED.test((stop.name ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()));
/** At most this many of a plan's places asked about. */
const MAX_PLACES = 40;
const TIMEOUT_MS = 5000;
/**
 * A question with dates goes to a stronger model (model-router.ts, holiday-closings): on sights whose own pages give
 * their holiday hours, the plans' model called open ones shut on a holiday far more often, and missed more of the
 * real closures. Asked a whole plan's places at once it answers too slowly for the plan to wait, so it gets them a few
 * to a question, all asked at once, each question with its own time limit.
 */
const DATED_GROUP = 5;
const DATED_TIMEOUT_MS = 8000;

const placeKey = (name: string) => name.trim().toLowerCase();

/** The plan's sights, markets, parks and shops, each once, in plan order. */
export function placesToAsk(days: Day[]): string[] {
  const places = new Map<string, string>();
  for (const day of days) {
    for (const stop of day.activities ?? []) {
      const name = stop.name?.trim();
      if (name && isAsked(stop) && !places.has(placeKey(name))) places.set(placeKey(name), name);
    }
  }
  return [...places.values()].slice(0, MAX_PLACES);
}

/**
 * The plan's dates on which sights close for a holiday whatever their weekday:
 * Christmas to Epiphany, the first of May, Easter Sunday (the Western and the
 * Orthodox one: the Acropolis shuts on Greece's) and Thanksgiving (the fourth
 * Thursday of November). Each is asked about by its date.
 */
export function holidayDatesToAsk(days: Day[]): string[] {
  const dates = new Set<string>();
  for (const day of days) if (day.date && isHolidayDate(day.date)) dates.add(day.date);
  return [...dates];
}

function isHolidayDate(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const [month, dom] = [Number(m[2]), Number(m[3])];
  return (month === 12 && dom >= 24) || (month === 1 && dom <= 6) || holidayName(date) !== null;
}

const NAMED_DAYS: Record<string, string> = {
  "12-24": "Christmas Eve",
  "12-25": "Christmas Day",
  "12-26": "St Stephen's Day",
  "12-31": "New Year's Eve",
  "01-01": "New Year's Day",
  "01-06": "Epiphany",
  "05-01": "May Day",
};

/**
 * The holiday a date is, as the question names it: told only the date and its weekday, the model passes over closures
 * it knows (a museum shut on Christmas Day). None for the days between (27 to 30 December, 2 to 5 January).
 */
function holidayName(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const year = Number(m[1]);
  if (date === easterSunday(year, "western")) return "Easter Sunday";
  if (date === easterSunday(year, "orthodox")) return "Orthodox Easter Sunday";
  const firstThursday = ((4 - new Date(Date.UTC(year, 10, 1)).getUTCDay() + 7) % 7) + 1;
  if (m[2] === "11" && Number(m[3]) === firstThursday + 21) return "Thanksgiving Day in the United States";
  return NAMED_DAYS[`${m[2]}-${m[3]}`] ?? null;
}

function schemaFor(dates: string[]): ResponseSchema {
  return {
    type: SchemaType.OBJECT,
    properties: {
      places: {
        type: SchemaType.ARRAY,
        items: {
          type: SchemaType.OBJECT,
          properties: {
            n: { type: SchemaType.INTEGER },
            closed: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING, enum: [...WEEKDAYS] } },
            ...(dates.length > 0 ? { shutOn: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING, enum: dates } } } : {}),
          },
          required: ["n", "closed"],
        },
      },
    },
    required: ["places"],
  };
}

/** The question about some of a plan's places, numbered from 1. */
function closingQuestion(destination: string, places: string[], dates: string[]): string {
  return [
    `On which days of the week is each of these places in ${destination} closed to visitors, every week? Leave out public holidays and seasonal closures. A place open every day has an empty list.`,
    ...(dates.length > 0
      ? [
          `Also, in "shutOn", the dates among these on which each place is closed to visitors, for a holiday or any other reason: ${dates
            .map((date) => `${date} (${[weekdayOf(date), holidayName(date)].filter(Boolean).join(", ")})`)
            .join(", ")}. Leave out a date when it is open that day.`,
        ]
      : []),
    ...places.map((place, i) => `${i + 1}. ${place}`),
  ].join("\n");
}

type Entry = { n?: unknown; closed?: unknown; shutOn?: unknown };

/** One question's answer and what it cost, or null when it fails or takes too long: its places are left unchecked. */
async function askOnce(
  model: ReturnType<typeof genAI.getGenerativeModel>,
  modelName: GeminiModelId,
  question: string,
  timeoutMs: number
): Promise<{ places: Entry[]; costUsd: number } | null> {
  try {
    const result = await withTimeout(model.generateContent(question), timeoutMs, "Closing days");
    const usage = result.response.usageMetadata;
    recordGeminiUsage(modelName, usage);
    const answer = JSON.parse(result.response.text()) as { places?: unknown };
    const places = Array.isArray(answer.places) ? answer.places.filter((entry): entry is Entry => !!entry && typeof entry === "object") : [];
    return { places, costUsd: geminiCostUsd(modelName, usage) };
  } catch (err) {
    console.warn("[closing-days] not checked:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

const inGroupsOf = <T>(size: number, items: T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/**
 * Each place's weekly closing days, and which of the given holiday dates it is
 * shut on. None when there is no key, or the question fails or takes too
 * long: the plan then keeps its order. Asked with dates, the places go a few
 * to a question, and a question that fails leaves only its own places
 * unchecked. The cost goes to the running request's meter, and is returned
 * for a route that sums its own.
 */
export async function askClosingDays(
  destination: string,
  places: string[],
  dates: string[] = []
): Promise<{ closings: Closings; shutDates: ShutDates; costUsd: number }> {
  const closings: Closings = new Map();
  const shutDates: ShutDates = new Map();
  if (places.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { closings, shutDates, costUsd: 0 };
  const dated = dates.length > 0;
  const modelName = getModelForPurpose(dated ? "holiday-closings" : "trip-generation");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: schemaFor(dates),
      maxOutputTokens: 2048,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  const groups = dated ? inGroupsOf(DATED_GROUP, places) : [places];
  const answers = await Promise.all(
    groups.map((group) => askOnce(model, modelName, closingQuestion(destination, group, dates), dated ? DATED_TIMEOUT_MS : TIMEOUT_MS))
  );
  let costUsd = 0;
  answers.forEach((answer, g) => {
    if (!answer) return;
    costUsd += answer.costUsd;
    for (const entry of answer.places) {
      // Each question numbers its own places from 1.
      const place = typeof entry.n === "number" ? groups[g][entry.n - 1] : undefined;
      if (!place) continue;
      const days = Array.isArray(entry.closed)
        ? WEEKDAYS.filter((weekday) => (entry.closed as unknown[]).includes(weekday))
        : [];
      if (days.length > 0) closings.set(placeKey(place), days);
      const shut = Array.isArray(entry.shutOn) ? dates.filter((date) => (entry.shutOn as unknown[]).includes(date)) : [];
      if (shut.length > 0) shutDates.set(placeKey(place), shut);
    }
  });
  return { closings, shutDates, costUsd };
}

const weekdayOf = (date?: string): Weekday | null =>
  date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] : null;

/** Whether a stop is shut on a date: on its weekday, or on that date itself. */
export function stopShutOn(stop: WordStop, date: string | undefined, closings: Closings, shutDates: ShutDates): boolean {
  if (!stop.name) return false;
  const key = placeKey(stop.name);
  const weekday = weekdayOf(date);
  return Boolean((weekday && closings.get(key)?.includes(weekday)) || (date && shutDates.get(key)?.includes(date)));
}

/** How many of a day's stops are shut on a date. */
function shutOn(day: Day, date: string | undefined, closings: Closings, shutDates: ShutDates): number {
  return (day.activities ?? []).filter((stop) => stopShutOn(stop, date, closings, shutDates)).length;
}

/** How many of the days' stops fall on a day they're shut. */
export function shutStops(days: Day[], closings: Closings, shutDates: ShutDates = new Map()): number {
  return days.reduce((sum, day) => sum + shutOn(day, day.date, closings, shutDates), 0);
}

/** order[slot] is the index of the day whose contents go to that slot. Lower is better: stops shut, ends moved, days moved. */
function score(order: number[], shut: number[][]): [number, number, number] {
  const last = order.length - 1;
  return [
    order.reduce((sum, from, slot) => sum + shut[from][slot], 0),
    (order[0] !== 0 ? 1 : 0) + (order[last] !== last ? 1 : 0),
    order.filter((from, slot) => from !== slot).length,
  ];
}

const better = (a: [number, number, number], b: [number, number, number]) =>
  a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2];

/** The best order of all, for a trip short enough to try them all. */
function bestOrder(shut: number[][], movable: boolean[]): number[] {
  const free = movable.flatMap((can, i) => (can ? [i] : []));
  let best = shut.map((_, i) => i);
  let bestScore = score(best, shut);
  const place = (rest: number[], picked: number[]) => {
    if (rest.length === 0) {
      const order = shut.map((_, i) => i);
      free.forEach((slot, k) => (order[slot] = picked[k]));
      const s = score(order, shut);
      if (better(s, bestScore)) [best, bestScore] = [order, s];
      return;
    }
    rest.forEach((day, k) => place([...rest.slice(0, k), ...rest.slice(k + 1)], [...picked, day]));
  };
  place(free, []);
  return best;
}

/** For a longer trip: the swap of two days that does most good, again and again, while one leaves fewer stops shut. */
function swappedOrder(shut: number[][], movable: boolean[]): number[] {
  const order = shut.map((_, i) => i);
  for (;;) {
    let bestSwap: [number, number] | null = null;
    let bestScore = score(order, shut);
    const shutNow = bestScore[0];
    for (let a = 0; a < order.length; a++) {
      for (let b = a + 1; b < order.length; b++) {
        if (!movable[a] || !movable[b]) continue;
        [order[a], order[b]] = [order[b], order[a]];
        const s = score(order, shut);
        if (s[0] < shutNow && better(s, bestScore)) [bestSwap, bestScore] = [[a, b], s];
        [order[a], order[b]] = [order[b], order[a]];
      }
    }
    if (!bestSwap) return order;
    const [a, b] = bestSwap;
    [order[a], order[b]] = [order[b], order[a]];
  }
}

/**
 * Where each day's contents go: order[slot] is the day whose contents take
 * that slot's date. The order that leaves the fewest stops on a day they're
 * shut; among orders as good, the one that keeps the first and last days in
 * place, then the one that moves fewest days. A day with a dated event keeps
 * its date, and so does the day they arrive or leave, when they said when
 * (`travel`): in the middle of the trip it would send them home and go on.
 */
export function closingOrder(days: Day[], closings: Closings, shutDates: ShutDates = new Map(), travel: Travel = {}): number[] {
  if ((closings.size === 0 && shutDates.size === 0) || days.length < 2) return days.map((_, i) => i);
  const shut = days.map((day) => days.map((slot) => shutOn(day, slot.date, closings, shutDates)));
  // A dated event keeps its day, and so does a city's arrival day on a trip through several (its transfer card).
  const movable = days.map(
    (day) =>
      !isTravelDay(day, travel) &&
      !(day.activities ?? []).some((stop) => stop.type === "event" || (stop as { transport_mode?: string }).transport_mode)
  );
  return days.length <= 7 ? bestOrder(shut, movable) : swappedOrder(shut, movable);
}

/** The days in an order. Each date keeps its place and number; the same array when nothing moves. */
function inOrder<T extends Day>(days: T[], order: number[]): T[] {
  if (order.every((from, slot) => from === slot)) return days;
  return order.map((from, slot) => ({ ...days[from], day_number: days[slot].day_number, date: days[slot].date }));
}

/** The days in their closing order (above). */
export function orderAroundClosings<T extends Day>(days: T[], closings: Closings, shutDates: ShutDates = new Map(), travel: Travel = {}): T[] {
  return inOrder(days, closingOrder(days, closings, shutDates, travel));
}

type TimedStop = WordStop & DayRoomStop;

/**
 * A day takes a moved sight only while it keeps its shape: its daytime sights in the day (a museum pushed to the
 * evening is shut) and its meals near their hours.
 */
const KEEPS_SHAPE: RoomRules = { keepShape: true };
/**
 * For a sight the traveller named that nothing else gets to a day it is open: a museum the plan had late may be
 * pushed on to make room. Better the one they didn't ask for late than the one they did swapped away.
 */
const FOR_A_NAMED_SIGHT: RoomRules = { keepShape: true, lateMuseumsMove: true };

/** A stop that may change days to make room: one of the day's sights, not a dated event or a fixed plan. */
const mayChangeDay = (stop: TimedStop) => isDaytimeSight(stop) && stop.type !== "event" && !(stop as { locked?: boolean }).locked;

/** A stop that may make way for a sight the traveller named: never a meal, a dated event, a fixed plan or the journey. */
const mayGiveWay = (stop: TimedStop) =>
  !isMealStop(stop) && stop.type !== "event" && !(stop as { locked?: boolean }).locked && !/transport|accommodation|hotel|lodging/i.test(stop.type ?? "");

/** No stop was named by the traveller. */
const NONE_NAMED = () => false;

/** The hours a stop's place keeps on a date, when the checked list knows them (lib/ai/visit-hours.ts). */
type HoursOn = (stop: TimedStop, date: string | undefined) => OpenHours | null;
const NO_HOURS: HoursOn = () => null;

/** Whether a stop at its time keeps inside the hours its place keeps on a date: any time does when they aren't known. */
function inItsHours(stop: TimedStop, date: string | undefined, hoursOn: HoursOn): boolean {
  const m = /^(\d{1,2}):(\d{2})/.exec(stop.start_time ?? "");
  return !m || insideHours(Number(m[1]) * 60 + Number(m[2]), stop.duration_minutes || 90, hoursOn(stop, date));
}

/** How many of a day's stops start later once one more was put in. */
const startLater = (before: Day, after: Day) => (after.activities ?? []).filter((stop) => !(before.activities ?? []).includes(stop)).length - 1;

/**
 * `home`'s stop at `at` and a sight of `away` trading places, when `away` has no room for the stop as it is: each
 * takes the other's time on the other's day. Of the sights that `give` their place and make both days work, the one
 * whose trade moves the fewest other stops goes, the nearest in time to the stop among equals: a morning sight stays
 * a morning sight where it can. Only a sight of the day trades, at times that keep both in the day, so an evening
 * stop never trades with a morning one, and neither lands outside the hours its place keeps that day (`hoursOn`): one
 * whose new slot begins before its place opens starts at the opening.
 * With `fit`, the stop's visit is cut to the slot it takes when it is longer (shortenedToFit), so it pushes none of
 * the stops after it and ends by its place's closing. None when no sight does.
 */
function tradedDays<T extends Day>(
  home: T,
  at: number,
  away: T,
  gives: (other: TimedStop) => boolean,
  { fit = false, hoursOn = NO_HOURS }: { fit?: boolean; hoursOn?: HoursOn } = {}
): { from: T; into: T } | null {
  const stop = (home.activities ?? [])[at] as TimedStop;
  const rest = { ...home, activities: (home.activities ?? []).filter((_, k) => k !== at) };
  const others = (away.activities ?? [])
    .map((other, k) => ({ other: other as TimedStop, k }))
    .sort((a, b) => startsApart(a.other, stop) - startsApart(b.other, stop));
  let best: { from: T; into: T; later: number } | null = null;
  for (const { other, k } of others) {
    const moved = notBefore({ ...other, start_time: stop.start_time, time_slot: stop.time_slot }, hoursOn(other, home.date)?.open);
    const without = { ...away, activities: (away.activities ?? []).filter((_, j) => j !== k) };
    const whole = notBefore({ ...stop, start_time: other.start_time, time_slot: other.time_slot }, hoursOn(stop, away.date)?.open);
    const placed = fit && isDaytimeSight(whole) ? shortenedToFit(whole, without.activities ?? [], hoursOn(whole, away.date)?.close) : whole;
    if (!placed || !mayChangeDay(other) || !gives(other) || !keepsToTheDay(moved) || (isDaytimeSight(placed) && !keepsToTheDay(placed))) continue;
    if (!inItsHours(placed, away.date, hoursOn) || !inItsHours(moved, home.date, hoursOn)) continue;
    const into = withStopAt(without, placed, KEEPS_SHAPE);
    const from = into && withStopAt(rest, moved, KEEPS_SHAPE);
    if (!into || !from) continue;
    const later = startLater(without, into) + startLater(rest, from);
    if (!best || later < best.later) best = { from, into, later };
    if (later === 0) break;
  }
  return best && { from: best.from, into: best.into };
}

/**
 * Whether a day keeps to the hours they are there once a stop went in: the stop is inside them, and pushes no other
 * past them. A day the plan already ran past them is trimmed later (lib/ai/travel-days.ts), the new stop first.
 */
function addsInTime(before: Day, after: Day, travel: Travel): boolean {
  const had = new Set((before.activities ?? []).map((stop) => stop.name));
  const added = { ...after, activities: (after.activities ?? []).filter((stop) => !had.has(stop.name)) };
  return outsideTravel(added, travel) === 0 && outsideTravel(after, travel) <= outsideTravel(before, travel);
}

/**
 * The days with each stop still shut on its day moved to another day of the
 * trip when it is open then: of those, the day with the least planned time
 * that has room for it, the nearest first among equals. It keeps its own
 * time, or starts at its place's opening that day when that comes later. A day has room while
 * it keeps its shape; when none has, the stop trades places with a sight of a
 * day it is open on, one that is open on the stop's own day (tradedDays).
 * A stop the traveller `named` (a must-do) is never the sight that gives its
 * place, and when nothing else gets it to a day it is open, it takes the place
 * of a sight they didn't ask for, which then stands on a day it may be shut:
 * better that one swapped for an open place than the one they named. When no
 * slot takes its whole visit, it is cut to the slot it takes, never under an
 * hour or half its visit: a shorter visit to a sight they asked for beats none.
 * Making room never pushes a museum into the evening, even one the plan had
 * late in the day, except, last of all, for a sight they named.
 * No trade puts a sight outside the hours its place keeps that day, when the
 * checked list knows them (`hoursOn`). Only
 * the plan's sights are asked about, so a meal never moves. The day they arrive
 * or leave (`travel`) takes no stop outside the hours they are there. A stop with
 * nowhere to go stays where it is. A trip needs no more moves than it has
 * stops: past that count nothing moves.
 */
export function moveShutStops<T extends Day>(
  days: T[],
  closings: Closings,
  shutDates: ShutDates,
  named: (stop: TimedStop) => boolean = NONE_NAMED,
  hoursOn: HoursOn = NO_HOURS,
  /** The shut stops that may move; every one when not given. */
  only?: (stop: TimedStop, date: string | undefined) => boolean,
  travel: Travel = {}
): { days: T[]; moved: number } {
  if ((closings.size === 0 && shutDates.size === 0) || days.length < 2) return { days, moved: 0 };
  let current = days;
  let moved = 0;
  const most = days.reduce((sum, day) => sum + (day.activities ?? []).length, 0);
  for (let d = 0; d < current.length; d++) {
    let s = 0;
    while (s < (current[d].activities ?? []).length) {
      const stop = (current[d].activities ?? [])[s] as TimedStop;
      if (moved >= most || !stopShutOn(stop, current[d].date, closings, shutDates) || (only && !only(stop, current[d].date))) {
        s++;
        continue;
      }
      const options = current
        .map((day, i) => ({ day, i }))
        .filter(({ day, i }) => i !== d && day.date !== undefined && !stopShutOn(stop, day.date, closings, shutDates))
        .sort((a, b) => plannedMinutes(a.day) - plannedMinutes(b.day) || Math.abs(a.i - d) - Math.abs(b.i - d));
      const left = { ...current[d], activities: (current[d].activities ?? []).filter((_, k) => k !== s) };
      const inTime = (before: T, after: T) => addsInTime(before, after, travel);
      // At its own time, or at its place's opening that day when that comes later, on the first day with room; at the
      // opening when its own time would run past the closing. Never at a time its place is shut that day.
      const putIn = (rules: RoomRules): { i: number; into: T; from: T } | null => {
        for (const option of options) {
          const hours = hoursOn(stop, option.day.date);
          const times = hours ? [notBefore(stop, hours.open), notBefore({ ...stop, start_time: "00:00" }, hours.open)] : [stop];
          for (const placed of times) {
            if (!inItsHours(placed, option.day.date, hoursOn)) continue;
            const into = withStopAt(option.day, placed, rules);
            if (into && inTime(option.day, into)) return { i: option.i, into, from: left };
          }
        }
        return null;
      };
      let target = putIn(KEEPS_SHAPE);
      const home = current[d];
      const tradesInTime = (trade: { from: T; into: T }, away: T) => inTime(home, trade.from) && inTime(away, trade.into);
      for (const option of target ? [] : options) {
        const trade = tradedDays(home, s, option.day, (other) => !named(other) && !stopShutOn(other, home.date, closings, shutDates), { hoursOn });
        if (trade && tradesInTime(trade, option.day)) {
          target = { i: option.i, ...trade };
          break;
        }
      }
      // Its whole visit on any open day first; cut to a slot only when none takes it.
      for (const fit of target || !named(stop) ? [] : [false, true]) {
        for (const option of options) {
          const trade = tradedDays(home, s, option.day, (other) => !named(other), { fit, hoursOn });
          if (trade && tradesInTime(trade, option.day)) {
            target = { i: option.i, ...trade };
            break;
          }
        }
        if (target) break;
      }
      // Last, for a sight they named: in at its own time where that only pushes on a museum the plan had late.
      if (!target && named(stop)) target = putIn(FOR_A_NAMED_SIGHT);
      // Last of all, for a sight they named: the room the stops nobody asked for take on a day it is open.
      for (const option of target || !named(stop) ? [] : options) {
        const into = withRoomClearedFor(option.day, stop, (other) => !named(other) && mayGiveWay(other), hoursOn(stop, option.day.date));
        if (into && inTime(option.day, into)) {
          target = { i: option.i, into, from: left };
          break;
        }
      }
      if (!target) {
        s++;
        continue;
      }
      const { i, into, from } = target;
      current = current.map((day, k) => (k === d ? from : k === i ? into : day));
      moved++;
    }
  }
  return { days: current, moved };
}

/** A stop still shut on its own day once the days were ordered and stops moved: nowhere open could take it. */
export interface StuckStop {
  /** The day it is on. */
  day: number;
  date: string;
  name: string;
  start_time?: string;
  duration_minutes?: number;
}

/** The stops shut on their own day, in plan order. */
export function stopsStillShut(days: Day[], closings: Closings, shutDates: ShutDates): StuckStop[] {
  return days.flatMap((day) =>
    (day.activities ?? []).flatMap((stop) => {
      const { start_time, duration_minutes } = stop as TimedStop;
      return day.date && typeof day.day_number === "number" && stop.name && stopShutOn(stop, day.date, closings, shutDates)
        ? [{ day: day.day_number, date: day.date, name: stop.name, start_time, duration_minutes }]
        : [];
    })
  );
}

/**
 * Why a swap left each stuck stop it didn't replace: no place offered for it, every place offered shut that date
 * too, or every open one already in the plan or the stop itself by another name.
 */
export interface SwapMisses {
  unoffered: number;
  offersShut: number;
  offersHeld: number;
}

const NO_MISSES: SwapMisses = { unoffered: 0, offersShut: 0, offersHeld: 0 };

/**
 * Swaps stuck stops for open places (lib/ai/closed-swaps.ts): the days, how many went in, what it cost, and why the
 * rest stayed.
 */
export type SwapStuck = (
  days: Day[],
  stuck: StuckStop[]
) => Promise<{ days: Day[]; swapped: number; costUsd: number; missed?: SwapMisses }>;

/**
 * A plan with its days in the order that keeps its places off their closing
 * days, the moved days' words that name their old date re-worded, a stop still
 * shut moved to a day it is open, one with nowhere to go swapped for an open
 * place when `swap` is given, and what was found.
 */
export async function keepOffClosingDays<T extends { days: Day[] }>(
  itinerary: T,
  destination: string,
  ask: typeof askClosingDays = askClosingDays,
  reword: typeof rewordMovedDays = rewordMovedDays,
  swap?: SwapStuck,
  checked: typeof withKnownClosings = withKnownClosings,
  /** Tells the stops the traveller asked for by name (lib/ai/must-dos.ts askedByName): they keep a day they are open. */
  named?: (stop: WordStop) => boolean,
  /** Asks which places are shut for the whole trip, for the season (lib/ai/seasonal-closings.ts). */
  askSeason: typeof askSeasonalClosings = askSeasonalClosings,
  /** When they arrive and leave, when they said: those days keep their dates and take no stop outside their hours. */
  travel: Travel = {}
): Promise<{
  itinerary: T;
  costUsd: number;
  asked: number;
  /** The plan's holiday dates asked about (holidayDatesToAsk): tells a holiday plan from the rest in the log. */
  holidays: number;
  /** Stops whose closing days came from the checked list. */
  known: number;
  /** Stops shut on their day by their own closing days, the season aside. */
  shutBefore: number;
  /** Of shutBefore, the stops the checked list alone shuts on their day: the place's own page says so. */
  shutListed: number;
  /** Stops shut on their day by the season alone: not counted in shutBefore. */
  seasonal: number;
  shutAfter: number;
  /** The stops still on a day they're shut at the end, as "name (date)": what a miss was. */
  leftShut: string[];
  /** Of leftShut, the sights the traveller named: never swapped, they keep their day and its closed note. */
  namedLeft: number;
  /** Of leftShut, the others, with a swap: why it didn't replace each. */
  missed: SwapMisses;
  reworded: number;
  stopsMoved: number;
  swapped: number;
  /** What it found shut, for a later step that moves a stop (keepVisitsInHours). */
  shut: Shut;
}> {
  const places = placesToAsk(itinerary.days);
  const dates = tripDates(itinerary.days);
  const [answer, season] = await Promise.all([
    ask(destination, places, holidayDatesToAsk(itinerary.days)),
    askSeason(destination, placesForTheSeason(itinerary.days), dates),
  ]);
  // The sights on the checked list are decided by it, not by the model (lib/ai/known-closings.ts).
  // A Christmas market is open every day of its season, whatever the answer says (lib/ai/festive-markets.ts).
  const { closings, shutDates, known } = checked(festiveMarketsOpen(answer), itinerary.days, destination);
  const listed = checked(NO_ANSWER, itinerary.days, destination).shutDates;
  const allShut = withSeasonalClosings(shutDates, season.shut, dates, destination);
  const settled = await settleDays(itinerary.days, closings, allShut, destination, travel, reword, swap, named);
  return report(itinerary, settled, answer.costUsd + season.costUsd, places.length, known, closings, shutDates, allShut, listed, destination);
}

type Settled<D> = {
  days: D[];
  costUsd: number;
  reworded: number;
  stopsMoved: number;
  swapped: number;
  namedLeft: number;
  missed: SwapMisses;
};

/** Days put in their closing order, moved days re-worded, stops still shut moved or swapped: the steps after the question. */
async function settleDays<D extends Day>(
  days: D[],
  closings: Closings,
  shutDates: ShutDates,
  destination: string,
  travel: Travel,
  reword: typeof rewordMovedDays,
  swap?: SwapStuck,
  named?: (stop: WordStop) => boolean
): Promise<Settled<D>> {
  const order = closingOrder(days, closings, shutDates, travel);
  const moves = order.flatMap((from, slot) => (from === slot ? [] : [{ slot, from: days[from].date }]));
  const ordered = inOrder(days, order);
  const words = moves.length > 0 ? await reword(ordered, moves, destination) : { days: ordered, costUsd: 0, reworded: 0 };
  // A trade keeps each sight inside the hours the checked list knows for it, in this city.
  const hoursOn: HoursOn = (stop, date) => (date ? knownHoursFor(stop.name, destination, date) : null);
  const stops = moveShutStops(words.days, closings, shutDates, named, hoursOn, undefined, travel);
  // A sight they named is never swapped for another: still shut, it keeps its day and its closed note.
  const still = stopsStillShut(stops.days, closings, shutDates);
  const namedLeft = still.filter((s) => named?.({ name: s.name })).length;
  const stuck = swap ? still.filter((s) => !named?.({ name: s.name })) : [];
  const swaps = swap && stuck.length > 0 ? await swap(stops.days, stuck) : { days: stops.days, swapped: 0, costUsd: 0 };
  return {
    days: swaps.days as D[],
    costUsd: words.costUsd + swaps.costUsd,
    reworded: words.reworded,
    stopsMoved: stops.moved,
    swapped: swaps.swapped,
    namedLeft,
    missed: swaps.missed ?? NO_MISSES,
  };
}

/** What keepOffClosingDays and keepOffClosingDaysByCity give back. */
function report<T extends { days: Day[] }>(
  itinerary: T,
  settled: Settled<Day>,
  askedUsd: number,
  asked: number,
  known: number,
  closings: Closings,
  shutDates: ShutDates,
  /** shutDates with the places shut for the season shut on every date of the trip. */
  allShut: ShutDates,
  listed: ShutDates,
  destination: string
) {
  // Each listed place shut on a date of the trip says so on the stop, with its official page.
  const days = withClosingNotes(settled.days, destination);
  const shutBefore = shutStops(itinerary.days, closings, shutDates);
  return {
    itinerary: days === itinerary.days ? itinerary : { ...itinerary, days },
    costUsd: askedUsd + settled.costUsd,
    asked,
    holidays: holidayDatesToAsk(itinerary.days).length,
    known,
    shutBefore,
    shutListed: shutStops(itinerary.days, new Map(), listed),
    seasonal: shutStops(itinerary.days, closings, allShut) - shutBefore,
    shutAfter: shutStops(days, closings, allShut),
    leftShut: stopsStillShut(days, closings, allShut).map((stop) => `${stop.name} (${stop.date})`),
    namedLeft: settled.namedLeft,
    missed: settled.missed,
    reworded: settled.reworded,
    stopsMoved: settled.stopsMoved,
    swapped: settled.swapped,
    shut: { closings, shutDates: allShut },
  };
}

/** The runs of days in one city, in order; days with no city run as one. */
function cityRuns<D extends Day>(days: D[]): Array<{ city: string; days: D[] }> {
  const runs: Array<{ city: string; days: D[] }> = [];
  for (const day of days) {
    const city = (day as { city?: string }).city ?? "";
    const last = runs.at(-1);
    if (last && last.city === city) last.days.push(day);
    else runs.push({ city, days: [day] });
  }
  return runs;
}

/**
 * keepOffClosingDays for a trip through several cities: one question for all its places, then each city's own days
 * put in order, re-worded, and its stops moved or swapped there, so a place never goes to another city and the
 * route keeps its days. A city's arrival day (its transfer card) keeps its date. `swapIn` gives the swap for a city.
 */
export async function keepOffClosingDaysByCity<T extends { days: Day[] }>(
  itinerary: T,
  destination: string,
  ask: typeof askClosingDays = askClosingDays,
  reword: typeof rewordMovedDays = rewordMovedDays,
  swapIn?: (city: string) => SwapStuck,
  checked: typeof withKnownClosings = withKnownClosings,
  named?: (stop: WordStop) => boolean,
  askSeason: typeof askSeasonalClosings = askSeasonalClosings,
  travel: Travel = {}
): ReturnType<typeof keepOffClosingDays<T>> {
  const places = placesToAsk(itinerary.days);
  const dates = tripDates(itinerary.days);
  const [answer, season] = await Promise.all([
    ask(destination, places, holidayDatesToAsk(itinerary.days)),
    askSeason(destination, placesForTheSeason(itinerary.days), dates),
  ]);
  const answered = festiveMarketsOpen(answer);
  const { closings, shutDates, known } = checked(answered, itinerary.days, destination);
  const listed = checked(NO_ANSWER, itinerary.days, destination).shutDates;
  const allShut = withSeasonalClosings(shutDates, season.shut, dates, destination);
  const parts = cityRuns(itinerary.days);
  const runs = await Promise.all(
    parts.map((part) => settleDays(part.days, closings, allShut, part.city || destination, travel, reword, swapIn?.(part.city || destination), named))
  );
  // Settling returns a city's own days when nothing in them moved.
  const changed = runs.some((run, i) => run.days !== parts[i].days);
  const settled: Settled<Day> = {
    days: changed ? runs.flatMap((run) => run.days) : itinerary.days,
    costUsd: runs.reduce((sum, run) => sum + run.costUsd, 0),
    reworded: runs.reduce((sum, run) => sum + run.reworded, 0),
    stopsMoved: runs.reduce((sum, run) => sum + run.stopsMoved, 0),
    swapped: runs.reduce((sum, run) => sum + run.swapped, 0),
    namedLeft: runs.reduce((sum, run) => sum + run.namedLeft, 0),
    missed: {
      unoffered: runs.reduce((sum, run) => sum + run.missed.unoffered, 0),
      offersShut: runs.reduce((sum, run) => sum + run.missed.offersShut, 0),
      offersHeld: runs.reduce((sum, run) => sum + run.missed.offersHeld, 0),
    },
  };
  return report(itinerary, settled, answer.costUsd + season.costUsd, places.length, known, closings, shutDates, allShut, listed, destination);
}

/**
 * Why the stops still shut at the end stayed, for the plan's log: sights the traveller named, and what the swap
 * found for the rest. With a swap, the four add up to the stops left. Nothing when none was left.
 */
export function whyLeft(result: { leftShut: string[]; namedLeft: number; missed: SwapMisses }) {
  if (result.leftShut.length === 0) return {};
  const { unoffered, offersShut, offersHeld } = result.missed;
  return { why_left: { named: result.namedLeft, unoffered, offers_shut: offersShut, offers_held: offersHeld } };
}

/**
 * Each visit to a place of known hours kept inside them (keepInsideHours), and a visit its own day can't fit moved to
 * another day of its city where it fits, as a stop shut on its day is (moveShutStops): never to a day it is shut, never
 * pushing a sight it trades with onto a day that one is shut (`shut`, from the closing step), and inside its hours
 * there and those they are there on the day they arrive or leave (`travel`). Then the hours step again on the days
 * that changed. Without `shut` (a trip whose days are kept as planned,
 * around a fixed plan) nothing changes days. The counts are the first pass's, with what the second one did added.
 */
export function keepVisitsInHours<T extends Day>(
  days: T[],
  destination: string,
  shut: Shut | null,
  hoursFor: typeof knownHoursFor = knownHoursFor,
  travel: Travel = {}
): InsideHours<T> & { movedDays: number } {
  const first = keepInsideHours(days, destination, hoursFor);
  if (!shut || first.stuck.length === 0) return { ...first, movedDays: 0 };
  const stuckOn = new Map<string, string[]>();
  for (const { name, date } of first.stuck) stuckOn.set(placeKey(name), [...(stuckOn.get(placeKey(name)) ?? []), date]);
  const shutDates: ShutDates = new Map(shut.shutDates);
  for (const [place, dates] of stuckOn) shutDates.set(place, [...new Set([...(shutDates.get(place) ?? []), ...dates])].sort());
  const isStuck = (stop: TimedStop, date: string | undefined) => Boolean(date && stuckOn.get(placeKey(stop.name ?? ""))?.includes(date));
  let movedDays = 0;
  const runs = cityRuns(first.days).map((part) => {
    const city = part.city || destination;
    const hoursOn: HoursOn = (stop, date) => (date ? hoursFor(stop.name, city, date) : null);
    const out = moveShutStops(part.days, shut.closings, shutDates, NONE_NAMED, hoursOn, isStuck, travel);
    movedDays += out.moved;
    return out.days;
  });
  if (movedDays === 0) return { ...first, movedDays: 0 };
  const again = keepInsideHours(runs.flat(), destination, hoursFor);
  return {
    ...again,
    checked: first.checked,
    outside: first.outside,
    moved: first.moved + again.moved,
    shortened: first.shortened + again.shortened,
    movedDays,
  };
}
