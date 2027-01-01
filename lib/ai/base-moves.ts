/**
 * A long trip planned as one place moves its base on the way ("Turkey", two weeks: Istanbul, then Cappadocia), and
 * nothing in the plan took them there. The morning of a move gets the card a route's next city has
 * (lib/ai/transfer-legs.ts): how most travellers go, the ride's time, and the day making room for it. The two towns
 * and the way are asked in one short question beside the plan's other ones, so it isn't slower; without an answer the
 * card has the first stop's area and the estimate from the distance. A day out and back is lib/ai/day-trips.ts's, and
 * a day that begins at the old base or a move with its own ride stays as it is.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { areaOf } from "@/lib/ai/day-trips";
import { withCarried } from "@/lib/ai/multi-city-core";
import { ARRIVAL_BUFFER_MINUTES, arrivalDay, buildTransferActivity, middleOf, slotOf, type KnownHop } from "@/lib/ai/transfer-legs";
import { HOP_MODES, hopsOf, TRAIN_RULE } from "@/lib/ai/transfer-question";
import { formatMinutesToTime } from "@/lib/datetime/format";
import { haversineKm, type LatLng } from "@/lib/map/geo";
import { isDaytimeSight, keepsToTheDay, withStopAt } from "@/lib/trip/day-room";
import { isMealStop } from "@/lib/trip/pace";
import { isRide } from "@/lib/trip/far-pins";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import type { Activity, ItineraryDay } from "@/types";

/** Two days in a row this far apart, middle to middle: the base moved. */
const MOVED_KM = 100;
/** Stops this near a day's middle are at its base, and so is the same base found again. */
const AT_BASE_KM = 50;
/** At most this many moves in one question, and places named on each side of one. */
const MAX_MOVES = 8;
const MAX_PLACES = 4;
const TIMEOUT_MS = 8000;

export interface BaseMove {
  from: LatLng;
  to: LatLng;
  /** The places of the day before and of the day after, for the question. */
  before: string[];
  after: string[];
}

/** A move as answered: the towns' names, and how the hop is made when that could be read. */
export interface MoveAnswer {
  from: string;
  to: string;
  hop?: KnownHop;
}

const byTime = (day: ItineraryDay): Activity[] => [...(day.activities ?? [])].sort((a, b) => (a.start_time ?? "99").localeCompare(b.start_time ?? "99"));
const pinned = (day: ItineraryDay) => byTime(day).filter((a) => isRealPoint(a.coordinates));
const near = (a: LatLng, b: LatLng) => haversineKm(a, b) < AT_BASE_KM;
// A cable car, a funicular or a gondola: the plan may call it transport, and it is a sight of the town it is in.
const SIGHT_RIDE =
  /rope ?way|cable ?car|cableway|funicular|gondol|chair ?lift|telef[eé]ric|telecabin|cabinovia|funivia|funicolare|seggiovia|bondinho/i;
/** A ride that can take them to another base. */
const isWayThere = (stop: Activity) => isRide(stop) && !SIGHT_RIDE.test(stop.name ?? "");
/** The day begins with the ride to its base. One after its first stop on the map is another ride. */
const beginsOnRide = (day: ItineraryDay) => {
  const stops = byTime(day);
  const ride = stops.findIndex(isWayThere);
  return ride >= 0 && !stops.slice(0, ride).some((a) => isRealPoint(a.coordinates));
};
/** The day ends on a ride: to the next base. One before its last stop brought them to that day's own places. */
const endsOnRide = (day: ItineraryDay) => {
  const last = byTime(day).at(-1);
  return !!last && isWayThere(last);
};

const isAt = (day: ItineraryDay, base: LatLng) => {
  const middle = middleOf([day]);
  return !!middle && near(middle, base);
};

/** The day with the sight as its first stop off the ride, when all of it still keeps its hours; else as it was. */
function withStopOnArriving(day: ItineraryDay, sight: Activity): ItineraryDay {
  const ride = (day.activities ?? []).find((a) => isRide(a));
  const leaves = /^(\d{1,2}):(\d{2})/.exec(ride?.start_time ?? "");
  if (!ride || !leaves) return day;
  const at = Number(leaves[1]) * 60 + Number(leaves[2]) + (ride.duration_minutes || 0) + ARRIVAL_BUFFER_MINUTES;
  const stop = { ...sight, start_time: formatMinutesToTime(at), time_slot: slotOf(at) };
  if (isDaytimeSight(stop) && !keepsToTheDay(stop)) return day;
  return withStopAt(day, stop, { keepShape: true }) ?? day;
}

/** The days (by index) that begin at a new base with no ride to it on them or at the end of the day before. */
function moveDays(days: ItineraryDay[]): number[] {
  const mids = days.map((day) => middleOf([day]));
  const far = (i: number) => !!mids[i - 1] && !!mids[i] && haversineKm(mids[i - 1]!, mids[i]!) >= MOVED_KM;
  // A day far out with the days around it at one base is a day out.
  const dayOut = (i: number) => !!mids[i - 1] && !!mids[i + 1] && far(i) && near(mids[i - 1]!, mids[i + 1]!);
  return days.flatMap((day, i) => {
    if (i === 0 || !far(i) || dayOut(i) || dayOut(i - 1) || beginsOnRide(day) || endsOnRide(days[i - 1])) return [];
    // The move is made within a day when that day ends or begins at the other base: a morning ride would be wrong.
    const last = pinned(days[i - 1]).at(-1)!;
    const first = pinned(day)[0];
    return near(last.coordinates!, mids[i - 1]!) && near(first.coordinates!, mids[i]!) ? [i] : [];
  });
}

const placesOf = (day: ItineraryDay) => {
  const sights = pinned(day).filter((a) => !isMealStop(a));
  return (sights.length > 0 ? sights : pinned(day)).map((a) => a.name).slice(0, MAX_PLACES);
};

/** Each move of the trip's base with no way there. */
export function baseMoves(days: ItineraryDay[]): BaseMove[] {
  return moveDays(days)
    .slice(0, MAX_MOVES)
    .map((i) => ({ from: middleOf([days[i - 1]])!, to: middleOf([days[i]])!, before: placesOf(days[i - 1]), after: placesOf(days[i]) }));
}

const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    hops: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        properties: {
          n: { type: SchemaType.INTEGER, description: "The move's number in the list" },
          from: { type: SchemaType.STRING, description: "The town the first places are visited from" },
          to: { type: SchemaType.STRING, description: "The town the next places are visited from" },
          mode: { type: SchemaType.STRING, enum: [...HOP_MODES] },
          minutes: { type: SchemaType.INTEGER, description: "How long the ride itself usually takes" },
        },
        required: ["n", "from", "to", "mode", "minutes"],
      },
    },
  },
  required: ["hops"],
};

interface MoveOptions {
  destination: string;
  language: SupportedLanguage;
  /** They said they go by car. */
  byCar?: boolean;
}

const pointText = (p: LatLng) => `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`;

export function moveQuestion(moves: BaseMove[], { destination, language, byCar }: MoveOptions): string {
  return [
    `A trip through ${destination} stays in one area, then in another. For each move below, name the town or resort travellers stay in for the first places and for the next ones, and say how most travellers get from one to the other and how long the ride itself usually takes, in minutes, on the usual direct or fast service.`,
    ...moves.map((m, i) => `${i + 1}. from ${m.before.join(", ")} (${pointText(m.from)}) to ${m.after.join(", ")} (${pointText(m.to)})`),
    "",
    byCar
      ? "They travel by car: answer car wherever a road or a car ferry makes it."
      : `Answer train, flight, bus, car or ferry for each. ${TRAIN_RULE} Where the way over land takes more than about 6 hours and there is a direct flight, answer the flight.`,
    `Write each town's name alone, as people call it in ${LANGUAGE_NAMES[language]}, without its country.`,
  ].join("\n");
}

const townName = (value: unknown): string | null => {
  const name = typeof value === "string" ? value.split(",")[0].trim() : "";
  return name.length >= 2 && name.length <= 40 ? name : null;
};

/** The towns and the way of each move, by its place in the list. Empty when nothing moves, or the question fails. */
export async function askForMoves(moves: BaseMove[], opts: MoveOptions): Promise<{ answers: Array<MoveAnswer | undefined>; costUsd: number }> {
  if (moves.length === 0 || !process.env.GOOGLE_AI_API_KEY) return { answers: [], costUsd: 0 };
  const modelName = getModelForPurpose("transfers");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      maxOutputTokens: 1024,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  try {
    const result = await withTimeout(model.generateContent(moveQuestion(moves, opts)), TIMEOUT_MS, "Moves");
    const usage = result.response.usageMetadata;
    recordGeminiUsage(modelName, usage);
    const answer = JSON.parse(result.response.text()) as { hops?: unknown };
    const hops = hopsOf(answer, moves.length);
    const entries = Array.isArray(answer.hops) ? (answer.hops as Array<Record<string, unknown> | null>) : [];
    return {
      answers: moves.map((_, i) => {
        const entry = entries.find((e) => e?.n === i + 1);
        const [from, to] = [townName(entry?.from), townName(entry?.to)];
        if (!from || !to || from.toLowerCase() === to.toLowerCase()) return undefined;
        return { from, to, ...(hops[i] ? { hop: hops[i] } : {}) };
      }),
      costUsd: geminiCostUsd(modelName, usage),
    };
  } catch (err) {
    console.warn("[moves] not asked:", err instanceof Error ? err.message : String(err));
    return { answers: [], costUsd: 0 };
  }
}

/**
 * The days with a ride on the morning of each move, the day's stops making room for it and a sight that no longer fits
 * put on another day at that base (as a route's arrival day does), or right after getting in with the rest of the day
 * later, when it can still keep its hours. `asked` and `answers` go together; the days may
 * have moved since, so an answer is found by the two bases. A stop they asked for by name (`asksFor`) keeps its day
 * before the others do, and a day that can't hold it with the ride stays as it was. `found`: the moves with no ride;
 * `added`: the rides put in.
 */
export function withMoveRides<D extends ItineraryDay>(
  days: D[],
  asked: BaseMove[],
  answers: Array<MoveAnswer | undefined>,
  {
    destination,
    language,
    currency,
    asksFor = () => false,
  }: { destination: string; language?: string; currency: string; asksFor?: (stop: Activity) => boolean }
): { days: D[]; found: number; added: number } {
  const moves = moveDays(days);
  const country = destination.split(",")[0].trim();
  let out: ItineraryDay[] = days;
  let added = 0;
  moves.forEach((i, m) => {
    const [before, after] = [days[i - 1], days[i]];
    const [from, to] = [middleOf([before])!, middleOf([after])!];
    const known = answers[asked.findIndex((a) => near(a.from, from) && near(a.to, to))];
    const ride = buildTransferActivity({
      fromCity: known?.from ?? areaOf(pinned(before).at(-1)!, country),
      toCity: known?.to ?? areaOf(pinned(after)[0], country),
      fromDays: [before],
      toDays: [after],
      currency,
      language,
      known: known?.hop,
    });
    const stay = out.slice(i, moves[m + 1] ?? days.length);
    const stops = stay[0].activities ?? [];
    const settle = (first: Activity[], spare: Activity[] = []) => {
      const arrival = arrivalDay(ride, first, { daytime: true, lunchOnArriving: true, noStationStop: true, timedToTheDay: true });
      const spares = [...arrival.left, ...spare];
      // The days until the next move can go on to another town, too near for a card: a sight here isn't for those.
      const here = stay.map((day, d) => (d === 0 || isAt(day, to) ? d : -1)).filter((d) => d >= 0);
      const carried = withCarried([{ ...stay[0], activities: arrival.activities }, ...here.slice(1).map((d) => stay[d])], spares);
      const plan = stay.map((day, d) => (here.includes(d) ? carried[here.indexOf(d)] : day));
      const inPlan = (s: Activity) => plan.some((d) => (d.activities ?? []).some((a) => a.name === s.name));
      return [spares.filter((s) => !inPlan(s)).reduce(withStopOnArriving, plan[0]), ...plan.slice(1)];
    };
    const holds = (plan: ItineraryDay[]) => stops.filter(asksFor).every((s) => plan.some((d) => d.activities.some((a) => a.name === s.name)));
    const first = (a: Activity) => asksFor(a) || isMealStop(a);
    const settled = [() => settle(stops), () => settle(stops.filter(first), stops.filter((a) => !first(a)))].map((plan) => plan()).find(holds);
    if (!settled) return;
    added++;
    out = [...out.slice(0, i), ...settled, ...out.slice(i + stay.length)];
  });
  return { days: out as D[], found: moves.length, added };
}
