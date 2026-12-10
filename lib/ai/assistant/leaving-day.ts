/**
 * The day a trip was planned to leave on: its last day, with stops and no dinner, when most of the days between the
 * first and it have one. A longer trip whose new days go after it keeps it so, ending early with no dinner in the
 * middle of the trip, unless it comes back with its afternoon and evening planned too (the prompt's longer-trip rule,
 * the engine's "longer_last_day"). Pure.
 */
import { isEveningMeal } from "@/lib/ai/evening-meal";
import type { ItineraryDay } from "@/types";

/** The last day's number when it was planned as the day they leave, or null. */
export function leavingDay(days: ItineraryDay[]): number | null {
  const last = days.at(-1);
  const stops = last?.activities ?? [];
  if (!last || stops.length === 0 || stops.some(isEveningMeal)) return null;
  const between = days.slice(1, -1).filter((d) => (d.activities ?? []).length > 0);
  const dined = between.filter((d) => d.activities.some(isEveningMeal)).length;
  return dined * 2 > between.length ? (last.day_number ?? days.length) : null;
}
