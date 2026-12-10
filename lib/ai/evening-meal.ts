/**
 * A day's dinner as a plan holds it: a meal from 17:00, or a night market or a food hall then, where dinner is had.
 * The plan's dinner step asks for one on a day without (lib/ai/dinners.ts); the assistant tells by it the day a trip
 * was planned to leave on (lib/ai/assistant/leaving-day.ts). Pure.
 */
import { isMealStop } from "@/lib/trip/pace";

type Stop = { name?: string; type?: string; start_time?: string };

/**
 * A night market or a food hall is where dinner is had (Raohe Night Market, Mercado de San Fernando); a Christmas one
 * isn't.
 */
const EATS_THERE = /night ?market|hawker|food (?:court|hall|market|street|tour)|street food|mercado|\bmercat\b/i;
const CHRISTMAS = /christmas|xmas|navidad|natal\b|weihnacht|christkind|no[eë]l\b/i;
const EVENING = 17 * 60;

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const eatsThere = (stop: Stop) => EATS_THERE.test(`${stop.name ?? ""} ${stop.type ?? ""}`) && !CHRISTMAS.test(stop.name ?? "");

/** A meal, a night market or a food hall from 17:00. */
export const isEveningMeal = (stop: Stop): boolean => (isMealStop(stop) || eatsThere(stop)) && (minutesOf(stop.start_time) ?? 0) >= EVENING;

/**
 * Most of a plan's full days have dinner: not its first or last day, nor a free day with nothing planned. A plan made
 * with dinners has one on every full day; a traveller who keeps their evenings has few.
 */
export function dinesMostDays(days: Array<{ activities?: Stop[] }>): boolean {
  const between = days.slice(1, -1).filter((d) => (d.activities ?? []).length > 0);
  return between.filter((d) => (d.activities ?? []).some(isEveningMeal)).length * 2 > between.length;
}
