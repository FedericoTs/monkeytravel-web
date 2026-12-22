/**
 * What a plan needs that the server can work out itself, so the model's word is
 * not taken for it: the days' numbers and dates, booking links, each activity's
 * part of the day, booking_required when the model left it out, each stop over
 * by the next one's start, and the state or region the traveller named in the
 * place's name.
 */
import { addIsoDays, tripSpanDays } from "@/lib/dates/iso-date";
import { shortestCut } from "@/lib/trip/day-room";
import { isRide } from "@/lib/trip/far-pins";
import { isMealStop } from "@/lib/trip/pace";
import { determineTimeSlot } from "@/lib/utils/activity-id";
import { isSameDestination } from "@/lib/trips/sameDestination";
import { countryCode, foldText } from "./destination-key";
import { bookingLinksFor } from "./booking-links";
import type { Activity, GeneratedItinerary, TripCreationParams } from "@/types";

export { bookingLinksFor };

type TripDates = Pick<TripCreationParams, "destination" | "startDate" | "endDate">;

/**
 * Days numbered and dated by their place in the trip, whatever the model wrote:
 * it can count a month wrong ("Nov 31") and repeat a day to reach the end date.
 * `range` says which of the trip's days these are; any beyond it go.
 */
export function placeDays<T extends object>(days: T[], range: { from: number; to: number }, startDate: string): T[] {
  return days.slice(0, range.to - range.from + 1).map(
    (day, i) =>
      ({
        ...day,
        day_number: range.from + i,
        date: addIsoDays(startDate, range.from - 1 + i) ?? (day as { date?: string }).date,
      }) as T
  );
}

/**
 * A day's activities with their part of the day, from the start time, booking_required false unless the model said
 * true, and each one over by the next one's start (endByNextStop).
 */
export function withActivityDefaults<T extends { activities?: Partial<Activity>[] }>(day: T): T {
  for (const activity of day.activities ?? []) {
    if (typeof activity.start_time === "string" && /^\d{1,2}:\d{2}/.test(activity.start_time)) {
      activity.time_slot = determineTimeSlot(activity.start_time);
    }
    activity.booking_required ??= false;
  }
  endByNextStop(day.activities ?? []);
  return day;
}

/** A day out this long with a meal planned inside it has the meal there: lunch on a day tour. */
const MEAL_THERE_MINUTES = 240;

const minutesOf = (time: unknown): number | null => {
  const m = typeof time === "string" ? /^(\d{1,2}):(\d{2})/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Each stop the model wrote to run on after the day's next one starts (a museum from 12:00 for two hours, lunch at
 * 13:30) ends when that one starts, cut in whole five minutes and never under an hour or half its length
 * (lib/trip/day-room.ts shortestCut). A ride keeps its length, and so does a day out of four hours or more with a meal
 * inside it; so does a stop that can't be cut that far, or that starts with the next one, and a traveller's own fixed
 * plan (locked).
 */
function endByNextStop(stops: Partial<Activity>[]): void {
  const starts = stops.map((stop) => minutesOf(stop.start_time));
  stops.forEach((stop, i) => {
    const start = starts[i];
    const length = stop.duration_minutes;
    if (start === null || typeof length !== "number" || isRide(stop) || stop.locked === true) return;
    const after = starts.flatMap((at, j) => (at !== null && at > start ? [{ at, next: stops[j] }] : []));
    if (after.length === 0) return;
    const { at, next } = after.reduce((soonest, one) => (one.at < soonest.at ? one : soonest));
    if (start + length <= at || (length >= MEAL_THERE_MINUTES && isMealStop(next))) return;
    const room = Math.floor((at - start) / 5) * 5;
    if (room >= shortestCut(length)) stop.duration_minutes = room;
  });
}

/**
 * The place as the traveller gave it. A state or region they named ("Seaside, Florida, United States", "Paris, Texas")
 * stays in the plan's name when the model wrote the bare town ("Seaside"): the title, the cover photo and a re-plan
 * for new dates are built from that name and its country, and without the state they find another place of the name.
 * A last part that names a country is the country, whatever else it could be ("Atlanta, Georgia" stays as written).
 */
export function withAskedRegion<T extends { name?: string; country?: string }>(destination: T, asked: string): T {
  const name = (destination.name ?? "").trim();
  if (!name || name.includes(",") || !isSameDestination(name, asked)) return destination;
  const parts = asked.split(",").map((p) => p.trim()).filter(Boolean);
  const named = parts.length > 1 ? countryCode(parts[parts.length - 1]) : null;
  const country = named ?? countryCode(destination.country);
  // The country said in any way is no region; a state that is also a country's name is one when the country follows.
  const region = parts
    .slice(1)
    .find((part) => (countryCode(part) === null ? foldText(part) !== foldText(destination.country ?? "") : countryCode(part) !== country));
  return region ? { ...destination, name: `${name}, ${region}` } : destination;
}

/** A plan with what the model no longer writes filled in. */
export function withServerFields(itinerary: GeneratedItinerary, params: TripDates): GeneratedItinerary {
  const span = tripSpanDays(params.startDate, params.endDate);
  if (span > 0 && itinerary.days) itinerary.days = placeDays(itinerary.days, { from: 1, to: span }, params.startDate);
  for (const day of itinerary.days ?? []) withActivityDefaults(day);
  itinerary.booking_links ??= bookingLinksFor(params);
  if (itinerary.destination) itinerary.destination = withAskedRegion(itinerary.destination, params.destination);
  return itinerary;
}
