/**
 * A changed day's stop for the sunset, at its day's sunset, as the plan's own are (lib/ai/sun-stops.ts): asked for
 * "the Colosseum at sunset" on a December day, a reply put it at 17:30, after dark. A day's date is the plan's, or
 * counted from the trip's start; a day with neither stays as it came, and so does a day they travel on, which the
 * times they gave hold (travel-times.ts). Each day keeps its other fields, and gets no date. Pure.
 */
import { atTheSunset, type SunStops } from "@/lib/ai/sun-stops";
import type { ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { addDaysISO } from "./structural";

/** A stop moved to its day's sunset: the day's number, the stop's name, the sunset and when the stop starts now. */
export type SunsetMove = SunStops<unknown>["moves"][number];

/** The day's date in the plan, or counted from the trip's start. */
function dateOfDay(days: ItineraryDay[], dayNumber: number, startDate?: string): string | undefined {
  const day = days.find((d) => d.day_number === dayNumber);
  return addDaysISO(day?.date, 0) ?? addDaysISO(startDate, dayNumber - 1) ?? undefined;
}

/**
 * Each changed day with the date it falls on, for the steps that keep its times (here, and hours-edits.ts): none on a
 * day they travel, which the times they gave hold.
 */
export function datedEdits<E extends Pick<DayEdit, "day_number">>(
  edits: E[],
  plan: { days: ItineraryDay[]; startDate?: string },
  travelDays: number[] = [],
): (E & { date: string | undefined })[] {
  return edits.map((e) => ({
    ...e,
    date: travelDays.includes(e.day_number) ? undefined : dateOfDay(plan.days, e.day_number, plan.startDate),
  }));
}

export function sunsetOnEdits<E extends Pick<DayEdit, "day_number" | "activities" | "city">>(
  edits: E[],
  plan: { days: ItineraryDay[]; startDate?: string; destination: string },
  travelDays: number[] = [],
): SunStops<E> {
  const dated = datedEdits(edits, plan, travelDays);
  const out = atTheSunset(dated, plan.destination);
  return {
    ...out,
    days: edits.map((e, i) => (out.days[i] === dated[i] ? e : { ...e, activities: out.days[i].activities })),
    moves: out.moves.map((m) => ({ ...m, day: edits[m.day].day_number })),
  };
}
