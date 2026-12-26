/**
 * Whether a day eats at midday, as the step that gives a plan's full days their lunch counts it (lib/ai/lunches.ts),
 * and by when a day's ride gets in for lunch to follow it there. Pure and light: a ride timed to the day it begins
 * (lib/ai/transfer-legs.ts, also on the trip page) asks the same, so a day the lunch step feeds keeps its lunch.
 */
import { isMealStop } from "@/lib/trip/pace";

type Stop = { name?: string; type?: string; start_time?: string; duration_minutes?: number };

/** A meal by three that is still on at half past eleven is lunch: a brunch, a lunch, a late lunch. */
const MEAL_BY = 15 * 60;
const MEAL_ON_AT = 11 * 60 + 30;
/** A food market, hall or tour by half past two that is still on at noon is where the day eats. */
const FOOD_PLACE = /\bmarket|mercad|mercat|march[eé]|hawker|\bfood\b/i;
const FOOD_PLACE_BY = 14 * 60 + 30;
/** One visit from noon to two (a day trip, a theme park) has its lunch there. */
const NOON = 12 * 60;
const TWO = 14 * 60;
/** A visit's length when the plan gives none, as lib/trip/day-room.ts counts it. */
const DEFAULT_MINUTES = 90;

/** A day's one ride getting in by one o'clock leaves lunch to the new place; one getting in later has none there. */
export const LUNCH_FOLLOWS_RIDE_IN_BY = 13 * 60;

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Whether a day eats at midday: a meal around then, a food market by half past two, or one visit from noon to two. */
export function eatsAtMidday(stops: Stop[]): boolean {
  return stops.some((stop) => {
    const start = minutesOf(stop.start_time);
    if (start === null) return false;
    const end = start + (stop.duration_minutes || DEFAULT_MINUTES);
    if (isMealStop(stop)) return start <= MEAL_BY && end > MEAL_ON_AT;
    if (FOOD_PLACE.test(`${stop.name ?? ""} ${stop.type ?? ""}`) && start <= FOOD_PLACE_BY && end > NOON) return true;
    return start <= NOON && end >= TWO;
  });
}
