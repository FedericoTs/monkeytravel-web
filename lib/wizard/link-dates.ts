import { isPlausibleTripRange, tripSpanDays } from "@/lib/dates/iso-date";
import { MAX_TRIP_DAYS } from "@/lib/trips/request-limits";
import { pencilledDates } from "./trip-sentence";

/** A trip's first and last day, as "YYYY-MM-DD". */
export interface LinkDates {
  start: string;
  end: string;
}

/**
 * The dates a link plans for (?start=YYYY-MM-DD&end=YYYY-MM-DD: an event's guide sends the days the event is on), or
 * null when they aren't a trip the planner would take: not real days, the end before the start, or longer than one
 * destination's trip. Whether they're still ahead is the planner's to say, on the traveller's own clock.
 */
export function linkDates(start: string | undefined, end: string | undefined): LinkDates | null {
  if (!start || !end || !isPlausibleTripRange(start, end)) return null;
  return tripSpanDays(start, end) <= MAX_TRIP_DAYS ? { start, end } : null;
}

/**
 * The dates the planner opens on for a link: the link's own while they're still ahead, otherwise the length or the
 * month it names, pencilled as a typed "a week in March" is. Null when it names no time at all.
 */
export function linkTripDates(
  link: { dates: LinkDates | null; days: number | null; month: number | null },
  today: string,
): LinkDates | null {
  if (link.dates && link.dates.start >= today) return link.dates;
  return link.days || link.month ? pencilledDates({ days: link.days, month: link.month }, today) : null;
}

/**
 * Whether the planner takes the dates it opened on as the traveller's own, not pencilled in: a long-weekend page sends
 * the days off the reader picked, so they're the trip's, as long as the planner opened on the link's own days. An
 * event's guide sends the event's days, which the reader hasn't chosen: those stay pencilled.
 */
export function linkDatesChosen(
  from: string | null | undefined,
  link: LinkDates | null,
  opened: LinkDates | null,
): boolean {
  return from === "bridge" && link !== null && opened !== null && opened.start === link.start && opened.end === link.end;
}
