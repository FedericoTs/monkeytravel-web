/**
 * A changed day that goes far from where the trip is based gets its way there and back, as a new plan's days do
 * (lib/ai/day-trips.ts): asked for more days with day trips, a reply had a day about 100 km out with a ride there and
 * dinner back in town, no way back between, and another with no ride at all. The plan with the change in tells the
 * base and the days around each one; only a changed day changes, and not one they travel on, which the times they
 * gave hold (travel-times.ts), nor any day of a trip through several cities, each day in its own city. Pure.
 */
import { withDayTripRides } from "@/lib/ai/day-trips";
import type { Activity, ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";

export interface DayTripsOnEdits<E> {
  days: E[];
  /** Changed days out of town missing a ride there or back, and how many got it. */
  found: number;
  added: number;
}

export interface DayTripOptions {
  /** The trip's number of days after the change, when it changes them. */
  tripLength?: number;
  /** Days with a time they gave for arriving or leaving. */
  travelDays?: number[];
  /** They leave on the last day at a time they gave: that day may be the way home. */
  leaving?: boolean;
  currency: string;
  language?: string;
}

export function dayTripsOnEdits<E extends Pick<DayEdit, "day_number" | "activities">>(
  edits: E[],
  plan: { days: ItineraryDay[]; destination: string },
  opts: DayTripOptions,
): DayTripsOnEdits<E> {
  if (edits.length === 0 || plan.days.some((d) => d.city)) return { days: edits, found: 0, added: 0 };
  const changed = new Map(edits.map((e) => [e.day_number, e]));
  const length = opts.tripLength ?? Math.max(plan.days.length, ...edits.map((e) => e.day_number));
  const whole = Array.from({ length }, (_, i) => ({
    day_number: i + 1,
    activities: changed.get(i + 1)?.activities ?? plan.days.find((d) => d.day_number === i + 1)?.activities ?? [],
  }));
  const out = withDayTripRides(whole, {
    destination: plan.destination,
    language: opts.language,
    currency: opts.currency,
    leaving: opts.leaving,
    only: edits.map((e) => e.day_number).filter((n) => !opts.travelDays?.includes(n)),
  });
  const after = new Map(out.days.map((d, i) => [d.day_number, whole[i] === d ? null : d.activities]));
  return {
    days: edits.map((e) => {
      const activities = after.get(e.day_number);
      return activities ? { ...e, activities: activities as Activity[] } : e;
    }),
    found: out.found,
    added: out.added,
  };
}
