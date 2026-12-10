/**
 * The times a traveller arrives or leaves on a day, and the activities a reply
 * plans outside them.
 */

import { formatMinutesToTime } from "@/lib/datetime/format";
import { arrivalDay } from "@/lib/ai/transfer-legs";
import type { Activity, ItineraryDay } from "@/types";
import { clockTime, num, type DayEdit } from "./edit-validation";
import { TELLS_TIME } from "./message-asks";

/** A time the traveller arrives or leaves on a day ("travel_times"). */
export interface TravelTime {
  day: number;
  arrives?: string;
  leaves?: string;
  by?: string;
}

// Minutes from arriving to being free, and from setting off to the departure. A train, bus or boat stops where the
// day goes on: the sight beside the stop is fine minutes after it comes in, and the stop is a short walk away.
const TRAVEL_MARGIN: Record<string, { after: number; before: number }> = {
  flight: { after: 90, before: 180 },
  train: { after: 20, before: 30 },
  bus: { after: 20, before: 30 },
  boat: { after: 20, before: 30 },
  car: { after: 30, before: 30 },
};
// The journey itself: getting from the airport, checking in, getting there.
export const JOURNEY =
  /(?<![\p{L}])(?:airports?|aeropuertos?|aeroport[oi]s?|aéroport|transfers?|traslados?|trasferiment[oi]|translados?|arrival|arrive|arriving|arriv[oi]|llegadas?|chegadas?|departure|depart|departing|salidas?|partenz[ae]|partidas?|check[\s-]?(?:in|out)|flights?|vuelos?|vol[oi]|voos?|stations?|estaci[oó]n|stazion[ei]|esta[cç][aã]o|luggage|baggage|equipaje|bagagli|bagagem)(?![\p{L}])/iu;
/** Slack before a time counts as outside it. */
const TRAVEL_SLACK = 15;

/** Minutes into the day of "H:MM", "HH:MM" or "9:30 AM"; NaN when it doesn't read. */
export const minutesOf = (time: unknown) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(clockTime(time) ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/** A day's activities outside the hours around an arrival or a departure. */
export interface OutsideTravelTimes {
  day: number;
  arrives?: string;
  leaves?: string;
  /** Free from, after arriving. */
  from: string | null;
  /** Done by, to set off. */
  until: string | null;
  /** They leave one place and arrive in another that day: what doesn't fit is what falls during the ride. */
  journey?: true;
  /** The activities outside, with their start times. */
  names: string[];
}

// The plan's own way home on its last day: "Flight home", "Train to the airport",
// "Voo de regresso a casa", "Ida para o aeroporto".
const HOMEWARD =
  /(?<![\p{L}])(?:home|airport|aeropuerto|aeroporto|aéroport|flights?|vuelos?|vol[oi]|voos?|departure|depart|salida|partenza|partida|regreso|ritorno|regresso|retorno|volta|casa)(?![\p{L}])/iu;
const BY: Array<[RegExp, string]> = [
  [/(?<![\p{L}])(?:trains?|tren|treno|comboio|trem)(?![\p{L}])/iu, "train"],
  [/(?<![\p{L}])(?:bus|autob[uú]s|autobus|[oô]nibus)(?![\p{L}])/iu, "bus"],
  [/(?<![\p{L}])(?:boat|ferry|barco|traghetto|balsa)(?![\p{L}])/iu, "boat"],
];

/**
 * The plan's own way home: the last transport stop of its last day that
 * names a way home or a departure. When it leaves is when the traveller
 * leaves, as if they had said so; nothing after it can happen.
 */
export function planDeparture(days: ItineraryDay[]): (TravelTime & { id?: string; name: string }) | null {
  const last = days[days.length - 1];
  const leaving = [...(Array.isArray(last?.activities) ? last.activities : [])]
    .reverse()
    .find((a) => a?.type === "transport" && typeof a.name === "string" && HOMEWARD.test(a.name));
  const leaves = clockTime(leaving?.start_time);
  if (!leaving || !leaves) return null;
  const by = BY.find(([re]) => re.test(leaving.name))?.[1] ?? "flight";
  return { day: last.day_number, leaves, by, id: leaving.id, name: leaving.name };
}

/**
 * The times they told, with the plan's own way home on its last day unless they told when they leave then, or the
 * change makes the trip longer (`tripLength`): the way home then goes on the new last day, and the old one is a day
 * like the others.
 */
export function withPlanDeparture(told: TravelTime[], days: ItineraryDay[], tripLength?: number): TravelTime[] {
  const home = planDeparture(days);
  if (!home || (tripLength ?? 0) > days.length || told.some((t) => t.day === home.day && t.leaves)) return told;
  const { id: _id, name: _name, ...time } = home;
  return [...told, time];
}

/**
 * The edits with the plan's way home back at its time, unless the message
 * gives one: a change to the last day may move other stops, not the way home.
 */
export function keepDepartureTime<E extends Pick<DayEdit, "day_number" | "activities">>(days: ItineraryDay[], edits: E[], message: string): E[] {
  const home = planDeparture(days);
  if (!home || TELLS_TIME.test(message)) return edits;
  const saved = days[days.length - 1].activities.find((a) => (home.id ? a.id === home.id : a.name === home.name));
  if (!saved) return edits;
  return edits.map((e) =>
    e.day_number !== home.day
      ? e
      : {
          ...e,
          activities: e.activities.map((a) =>
            (home.id ? a.id === home.id : a.name === home.name)
              ? { ...a, start_time: saved.start_time, time_slot: saved.time_slot, duration_minutes: saved.duration_minutes }
              : a,
          ),
        },
  );
}

/**
 * The travel times the plan is held to: those the traveller gave as a clock time. Told only "leaving early", the
 * model writes a time of its own, and the plan was held to it. And on the first day of a longer trip, leaving alone
 * is setting off for the trip ("we leave home at 10am"), not the end of their day there.
 */
export function toldTravelTimes(times: TravelTime[], told: string, length: number): TravelTime[] {
  if (!TELLS_TIME.test(told)) return [];
  return times.filter((t) => !(t.day === 1 && length > 1 && t.leaves && !t.arrives));
}

/** "travel_times" as the model wrote them, kept when the day and a time read. */
export function readTravelTimes(raw: unknown, length: number): TravelTime[] {
  return (Array.isArray(raw) ? raw : []).flatMap((r) => {
    const t = (r ?? {}) as Record<string, unknown>;
    const day = Math.round(num(t.day, 0));
    const arrives = clockTime(t.arrives) ?? undefined;
    const leaves = clockTime(t.leaves) ?? undefined;
    if (day < 1 || day > length || (!arrives && !leaves)) return [];
    return [{ day, arrives, leaves, by: typeof t.by === "string" ? t.by.trim().toLowerCase() : undefined }];
  });
}

/**
 * Activities the edited days plan before the traveller is free after arriving,
 * or after they must set off (pure; unit-tested): the model will keep lunch
 * on a day with a 14:00 flight home, or plan dinner on a day that lands at
 * 23:00.
 */
export function outsideTravelTimes(
  edits: Pick<DayEdit, "day_number" | "activities">[],
  times: TravelTime[],
): OutsideTravelTimes[] {
  return edits.flatMap((e) => {
    const t = times.find((x) => x.day === e.day_number);
    if (!t) return [];
    const margin = TRAVEL_MARGIN[t.by ?? ""] ?? TRAVEL_MARGIN.flight;
    const from = t.arrives ? minutesOf(t.arrives) + margin.after : 0;
    const until = t.leaves ? minutesOf(t.leaves) - margin.before : 24 * 60;
    // Leaving before arriving: the day goes from one place to another, and only the ride is taken.
    const journey = !!t.arrives && !!t.leaves && minutesOf(t.leaves) < minutesOf(t.arrives);
    const names = e.activities
      .filter((a) => a.type !== "transport" && a.type !== "accommodation" && !a.transport_mode && !JOURNEY.test(a.name))
      .filter((a) => {
        const start = minutesOf(a.start_time);
        if (Number.isNaN(start)) return false;
        const end = start + (a.duration_minutes || 0);
        if (journey) return start < from - TRAVEL_SLACK && end > until + TRAVEL_SLACK;
        return start < from - TRAVEL_SLACK || end > until + TRAVEL_SLACK;
      })
      .map((a) => `${a.name} (${a.start_time})`);
    if (names.length === 0) return [];
    return [{
      day: e.day_number,
      arrives: t.arrives,
      leaves: t.leaves,
      from: t.arrives ? formatMinutesToTime(Math.min(from, 24 * 60 - 1)) : null,
      until: t.leaves ? formatMinutesToTime(Math.max(until, 0)) : null,
      ...(journey ? { journey: true as const } : {}),
      names,
    }];
  });
}

/** What holding a changed day to the traveller's times did to it. */
export interface TravelTimesFit {
  day: number;
  arrives?: string;
  leaves?: string;
  /** Free from, after arriving. */
  from: string | null;
  /** Done by, to set off. */
  until: string | null;
  /** They leave one place and arrive in another that day. */
  journey?: true;
  /** Moved to after the arrival or the ride. */
  moved: string[];
  /** Cut to end before they set off. */
  shortened: string[];
  /** Left out: no time for them around the travel. */
  left: string[];
}

/** The travel itself: the flight, the ride, the transfer, the check-in. It keeps its time. */
const isTravel = (a: Activity) => a.type === "transport" || a.type === "accommodation" || !!a.transport_mode || JOURNEY.test(a.name ?? "");
/** A visit cut for a departure keeps an hour at least, and half its length. */
const SHORTEST_CUT = 60;
/** arrivalDay's own margin after a ride, taken off the ride stood in for the travel so it frees them at `from`. */
const RIDE_BUFFER = 30;
const startOf = (a: Activity) => minutesOf(a.start_time);
const byStart = (a: Activity, b: Activity) => (startOf(a) || 0) - (startOf(b) || 0);

/**
 * A day's activities held to the hours around its travel, in minutes of the day: what starts before `from` moves to
 * the first gap after it, as a ride's arrival day does (by the evening, a sight in the daytime, a meal within its hour
 * and a half), or comes out; on a day that goes from one place to another (`journey`), what falls during the ride
 * does the same; what runs past `until` ends then when an hour of it, and half, is left, or comes out. The travel
 * itself keeps its time. Pure; the plan's arrival and leaving days use it too (lib/ai/travel-days.ts).
 */
export function heldToHours(activities: Activity[], { from, until, journey = false }: { from?: number; until?: number; journey?: boolean }): Activity[] {
  const travel = activities.filter(isTravel);
  let rest = activities.filter((a) => !isTravel(a));
  if (from !== undefined) {
    // The travel stands in as a ride: from midnight, or on a journey day from when they set off.
    const setOff = journey && until !== undefined ? until : 0;
    const ride = { name: "", start_time: formatMinutesToTime(setOff), duration_minutes: Math.max(0, from - setOff - RIDE_BUFFER) } as Activity;
    rest = arrivalDay(ride, rest, { daytime: true }).activities.filter((a) => a !== ride);
  }
  if (until !== undefined && !journey) {
    rest = rest.flatMap((a) => {
      const start = startOf(a);
      const length = a.duration_minutes || 60;
      if (Number.isNaN(start) || start + length <= until + TRAVEL_SLACK) return [a];
      const room = Math.floor((until - start) / 5) * 5;
      return room >= Math.max(SHORTEST_CUT, length / 2) ? [{ ...a, duration_minutes: room }] : [];
    });
  }
  return [...travel, ...rest].sort(byStart);
}

/**
 * The edited days held to the times the traveller gave, in code rather than by asking again (the second try left
 * them outside more often than not), with heldToHours. Days without a time, or that already fit, are as they were;
 * `fits` says what changed, for the reply.
 */
export function fitTravelTimes<E extends Pick<DayEdit, "day_number" | "activities">>(
  edits: E[],
  times: TravelTime[],
): { edits: E[]; fits: TravelTimesFit[] } {
  const fits: TravelTimesFit[] = [];
  const fitted = edits.map((e) => {
    const t = times.find((x) => x.day === e.day_number);
    const outside = t ? outsideTravelTimes([e], [t])[0] : undefined;
    if (!t || !outside) return e;
    const margin = TRAVEL_MARGIN[t.by ?? ""] ?? TRAVEL_MARGIN.flight;
    const from = t.arrives ? minutesOf(t.arrives) + margin.after : 0;
    const until = t.leaves ? minutesOf(t.leaves) - margin.before : 24 * 60;
    const before = new Map(e.activities.filter((a) => !isTravel(a)).map((a) => [a, a.start_time]));
    const activities = heldToHours(e.activities, { from: t.arrives ? from : undefined, until: t.leaves ? until : undefined, journey: !!outside.journey });
    const rest = activities.filter((a) => !isTravel(a));
    const kept = new Map(rest.map((a) => [a.name, a]));
    const fit: TravelTimesFit = {
      day: e.day_number,
      ...(t.arrives ? { arrives: t.arrives } : {}),
      ...(t.leaves ? { leaves: t.leaves } : {}),
      from: outside.from,
      until: outside.until,
      ...(outside.journey ? { journey: true as const } : {}),
      moved: [],
      shortened: [],
      left: [],
    };
    for (const [a, time] of before) {
      const now = kept.get(a.name);
      if (!now) fit.left.push(a.name);
      else if (now.start_time !== time) fit.moved.push(a.name);
      else if (now.duration_minutes !== a.duration_minutes) fit.shortened.push(a.name);
    }
    fits.push(fit);
    return { ...e, activities };
  });
  return { edits: fitted, fits };
}

