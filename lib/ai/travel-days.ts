/**
 * How a plan fits when they arrive and leave (TripCreationParams.arrival and departure): the stops on the first day
 * before they can be there, and on the last day after they must be gone. The journey itself (the arrival, a transfer,
 * the check-in, the way to the airport or station) never counts. Read for the plan's log and for the evals.
 */

import { heldToHours, JOURNEY, minutesOf } from "@/lib/ai/assistant/travel-times";
import type { Arrival, Departure } from "@/lib/wizard/answers";
import type { ItineraryDay, TripCreationParams } from "@/types";

/** From when the first day can hold a stop, by when they arrive: the times the prompt's words give. */
export const ARRIVAL_FROM: Record<Arrival, number> = {
  morning: 11 * 60,
  afternoon: 15 * 60 + 30,
  evening: 19 * 60 + 30,
  night: 24 * 60,
};

/** By when the last day's stops are over, by when they leave. */
export const DEPARTURE_BY: Record<Departure, number> = {
  morning: 9 * 60 + 30,
  afternoon: 12 * 60 + 30,
  evening: 16 * 60,
};

/** A quarter of an hour either side is still the time asked. */
const SLACK = 15;

/** When they arrive and leave, on the trip's first and last dates: either, both or neither. */
export type Travel = Pick<TripCreationParams, "arrival" | "departure">;

/** What reading a day against the travel needs of it: any plan's day, whatever else its stops carry. */
interface TimedDay {
  date?: string;
  activities?: Array<{ name?: string; type?: string; start_time?: string; duration_minutes?: number }>;
}

const isJourney = (a: { name?: string; type?: string }) => a.type === "transport" || a.type === "accommodation" || JOURNEY.test(a.name ?? "");

export interface TravelDaysFit {
  arrival?: Arrival;
  departure?: Departure;
  /** Stops on the arrival day that start before they can be there. */
  early: number;
  /** Stops on the leaving day still going after they must be gone. */
  late: number;
}

/** The fit, or null when the plan was asked for neither. A day the plan doesn't hold counts nothing. */
export function travelDaysFit(days: TimedDay[], { arrival, departure }: Travel): TravelDaysFit | null {
  if (!arrival && !departure) return null;
  const first = arrival ? days.find((d) => d.date === arrival.date) : undefined;
  const last = departure ? days.find((d) => d.date === departure.date) : undefined;
  const early = first && arrival
    ? (first.activities ?? []).filter((a) => !isJourney(a) && minutesOf(a.start_time) < ARRIVAL_FROM[arrival.when] - SLACK).length
    : 0;
  const late = last && departure
    ? (last.activities ?? []).filter(
        (a) => !isJourney(a) && minutesOf(a.start_time) + (a.duration_minutes ?? 0) > DEPARTURE_BY[departure.when] + SLACK
      ).length
    : 0;
  return { ...(arrival ? { arrival: arrival.when } : {}), ...(departure ? { departure: departure.when } : {}), early, late };
}

/** Whether a day is the one they arrive or leave on, when they said when: planned for the hours they are there. */
export const isTravelDay = (day: TimedDay, { arrival, departure }: Travel): boolean =>
  day.date !== undefined && (day.date === arrival?.date || day.date === departure?.date);

/** How many of a day's stops are before they arrive or after they leave. */
export function outsideTravel(day: TimedDay, travel: Travel): number {
  const fit = travelDaysFit([day], travel);
  return fit ? fit.early + fit.late : 0;
}

/** The plan held to when they arrive and leave, and what that did to it, by stop name. */
export interface TravelDaysHeld {
  days: ItineraryDay[];
  moved: string[];
  shortened: string[];
  left: string[];
}

/**
 * The plan held to when they arrive and leave, in code: told in words, the model still often planned the first day
 * before they get there, or the last after they're gone. The arrival day's
 * stops before they can be there move to the first gap after it or come out; the leaving day's that run past when
 * they must be gone end then or come out (lib/ai/assistant/travel-times.ts heldToHours); the journey keeps its time.
 * A day that already fits is the same day. Null when neither was asked. Pure.
 */
export function fitTravelDays(days: ItineraryDay[], { arrival, departure }: Travel): TravelDaysHeld | null {
  if (!arrival && !departure) return null;
  const held: TravelDaysHeld = { days, moved: [], shortened: [], left: [] };
  held.days = days.map((day) => {
    const arrives = arrival && day.date === arrival.date ? arrival : undefined;
    const leaves = departure && day.date === departure.date ? departure : undefined;
    const outside = arrives || leaves ? travelDaysFit([day], { arrival: arrives, departure: leaves }) : null;
    if (!outside || outside.early + outside.late === 0) return day;
    const from = arrives ? ARRIVAL_FROM[arrives.when] : undefined;
    const until = leaves ? DEPARTURE_BY[leaves.when] : undefined;
    const before = (day.activities ?? []).filter((a) => !isJourney(a));
    const activities = heldToHours(day.activities ?? [], { from, until, journey: from !== undefined && until !== undefined && until < from });
    const kept = new Map(activities.map((a) => [a.name, a]));
    for (const a of before) {
      const now = kept.get(a.name);
      if (!now) held.left.push(a.name);
      else if (now.start_time !== a.start_time) held.moved.push(a.name);
      else if (now.duration_minutes !== a.duration_minutes) held.shortened.push(a.name);
    }
    return { ...day, activities };
  });
  return held;
}

/** What holding the plan changed, for the plan's log: counts of stops moved, shortened and left out; none when nothing. */
export function travelHeldLog(held: TravelDaysHeld | null): { held?: { moved: number; shortened: number; left: number } } {
  if (!held || held.moved.length + held.shortened.length + held.left.length === 0) return {};
  return { held: { moved: held.moved.length, shortened: held.shortened.length, left: held.left.length } };
}
