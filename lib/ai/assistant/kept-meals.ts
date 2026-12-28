/**
 * A day the assistant rewrote keeps its lunch and its dinner. Asked for a lighter or a cheaper trip, the model takes
 * the meals out along with the sights, and its reply doesn't always say so. The prompt asks it to keep them
 * (edit-prompt.ts); a day that comes back without one it had gets it back here: its own, at its own hour or the
 * nearest the day has room for. A cheaper trip's dinner is asked for first as an inexpensive one near where the day
 * ends (lib/ai/dinners.ts, the engine asks), and the day's own goes back when none comes. A day that now has lunch where
 * it had dinner is asked another place for, and stays without when none comes.
 *
 * Not when what they said is about food, their evenings, a free day, a time or taking something out: the meal can be
 * gone on their ask. Swapping sights for others isn't that: "a park instead of the museum" keeps the day's meals. Nor when they or the reply name the meal, the change has it on another day, the day now goes
 * elsewhere, or it is the first or the last day and they speak of arriving or leaving. Pure.
 */
import { daysWithoutDinner, OUT_OF_TOWN_KM, type DinnerWanted } from "@/lib/ai/dinners";
import { isEveningMeal } from "@/lib/ai/evening-meal";
import { haversineKm } from "@/lib/map/geo";
import { isMealStop } from "@/lib/trip/pace";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import type { Activity, ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { asksToTakeOut } from "./honesty";
import { speaksOfFood } from "./longer-dinners";
import { asksForFreeDay, TELLS_TIME } from "./message-asks";
import { JOURNEY } from "./travel-times";

const minutesOf = (time?: string | null): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Their evenings, in the planner's languages: "keep our evenings free" has said what they want of them. */
const EVENING = /(?<![\p{L}])(?:evenings?|nights?|tonight|ser[ae]|serat[ae]|stasera|nott[ei]|noches?|noites?)(?![\p{L}])/iu;
/** Getting there or going home, said in the planner's languages, beside the words of a journey (travel-times.ts). */
const TRAVELS =
  /(?<![\p{L}])(?:arriv|land(?:s|ed|ing)?(?![\p{L}])|leav|fly|depart|lleg|aterriz|salimos|volamos|atterr|partiamo|chega|sa[ií]mos|partimos)\p{L}*/iu;
/** A cheaper trip asked for, in the planner's languages. */
const CHEAPER = new RegExp(
  `(?<![\\p{L}])(?:${[
    // English
    "cheap(?:er|est)?", "budget", "afford(?:able)?", "expensive", "costs?", "costly", "pric(?:e|es|ey|y)", "spending", "save\\s+money",
    // Italian, Spanish, Portuguese
    "econ[oóô]mic\\p{L}*", "costos[oaie]", "cost[oi]", "spes[ae]", "risparmi\\p{L}*", "prezz[oi]", "car[oi]",
    "barat[oa]s?", "car[oa]s?", "presupuesto", "gast\\p{L}*", "precios?", "ahorr\\p{L}*",
    "or[çc]amento", "custos?", "pre[çc]os?", "economiz\\p{L}*",
  ].join("|")})(?![\\p{L}])`,
  "iu",
);

/** Whether they ask for a cheaper trip: a dinner put back is then an inexpensive one, when there is one. */
export const asksForCheaper = (text: string): boolean => CHEAPER.test(text);

type MealKind = "lunch" | "dinner";
/** Lunch starts from eleven to half past three (lib/ai/lunches.ts), dinner from five (lib/ai/evening-meal.ts). */
const isMidday = (stop: Activity) => {
  const starts = minutesOf(stop.start_time);
  return isMealStop(stop) && starts !== null && starts >= 11 * 60 && starts <= 15 * 60 + 30;
};
const IS: Record<MealKind, (stop: Activity) => boolean> = { lunch: isMidday, dinner: isEveningMeal };
/** The hours a stop has to start in to stand in for a meal. */
const STARTS: Record<MealKind, [number, number]> = { lunch: [11 * 60, 15 * 60 + 30], dinner: [17 * 60, 24 * 60] };
/** A market at a meal's hour that speaks of eating there: "a cheap lunch at the food hall". */
const eatsAtMarket = (stop: Activity, kind: MealKind): boolean => {
  const starts = minutesOf(stop.start_time);
  const [from, to] = STARTS[kind];
  return /market/i.test(stop.type ?? "") && starts !== null && starts >= from && starts <= to && speaksOfFood(`${stop.name} ${stop.description ?? ""}`);
};
/** The hours a meal put back may start at, when its own is taken by now. */
const HOURS: Record<MealKind, [number, number]> = { lunch: [11 * 60 + 30, 14 * 60 + 30], dinner: [18 * 60, 21 * 60 + 30] };

export interface DroppedMeal {
  day_number: number;
  kind: MealKind;
  meal: Activity;
  /** The day has lunch where it had dinner: the evening wants another place. */
  atLunch?: true;
}

/** What they said, now and before a "yes", their message alone, and the reply with the change. */
type Said = { said: string; message: string; reply: string };

/** The lunch and the dinner a changed day had and has no longer, unless they may have asked for that. */
export function droppedMeals(days: ItineraryDay[], edits: DayEdit[], { said, message, reply }: Said): DroppedMeal[] {
  if (speaksOfFood(said) || TELLS_TIME.test(said) || asksToTakeOut(message) || asksForFreeDay(message)) return [];
  const evenings = EVENING.test(said);
  const travels = TRAVELS.test(said) || JOURNEY.test(said);
  const spoken = `${said}\n${reply}`.toLowerCase();
  return edits.flatMap((edit): DroppedMeal[] => {
    const before = days.find((d) => d.day_number === edit.day_number)?.activities ?? [];
    const ends = edit.day_number === 1 || edit.day_number === days.length;
    if (edit.activities.length === 0 || (ends && travels)) return [];
    return (["lunch", "dinner"] as const).flatMap((kind): DroppedMeal[] => {
      if ((kind === "dinner" && evenings) || edit.activities.some(IS[kind])) return [];
      // A market the day didn't have is where they now eat.
      if (edit.activities.some((a) => eatsAtMarket(a, kind) && !before.some((b) => b.name === a.name))) return [];
      const meal = before.filter(IS[kind]).at(-1);
      if (!meal?.name || spoken.includes(meal.name.toLowerCase())) return [];
      const on = edits.filter((e) => e.activities.some((a) => a.name === meal.name)).map((e) => e.day_number);
      const atLunch = kind === "dinner" && on.length === 1 && on[0] === edit.day_number;
      if ((on.length > 0 && !atLunch) || elsewhere(meal, edit.activities)) return [];
      return [{ day_number: edit.day_number, kind, meal, ...(atLunch ? { atLunch } : {}) }];
    });
  });
}

/** Every place the day now holds is a ride away from the meal: a day out of town, another city. */
function elsewhere(meal: Activity, stops: Activity[]): boolean {
  const at = meal.coordinates;
  if (!at || !isRealPoint(at)) return false;
  const pins = stops.flatMap((s) => (s.coordinates && isRealPoint(s.coordinates) ? [s.coordinates] : []));
  return pins.length > 0 && pins.every((p) => haversineKm(p, at) > OUT_OF_TOWN_KM);
}

/** Of those, the dinners to ask another place for, on the trip as changed, every day dated. */
export function dinnersToAsk(changed: ItineraryDay[], dropped: DroppedMeal[], destination: string, early: boolean): DinnerWanted[] {
  const days = new Set(dropped.filter((d) => d.kind === "dinner").map((d) => d.day_number));
  const dates = new Set(changed.filter((d) => days.has(d.day_number)).map((d) => d.date));
  return dates.size === 0 ? [] : daysWithoutDinner(changed, destination, early).filter((w) => dates.has(w.date));
}

/** The edits with each dropped meal back where its day still has none and has room for it, and how many went back. */
export function withMealsBack(edits: DayEdit[], dropped: DroppedMeal[]): { edits: DayEdit[]; back: number } {
  let back = 0;
  const out = edits.map((edit) =>
    dropped
      .filter((d) => d.day_number === edit.day_number && !d.atLunch)
      .reduce((day, { kind, meal }) => {
        const start = day.activities.some(IS[kind]) ? null : freeStart(day.activities, meal, HOURS[kind]);
        if (start === null) return day;
        back++;
        const activities = [...day.activities, { ...meal, start_time: clock(start) }];
        return { ...day, activities: activities.sort((a, b) => (minutesOf(a.start_time) ?? 24 * 60) - (minutesOf(b.start_time) ?? 24 * 60)) };
      }, edit),
  );
  return { edits: out, back };
}

/** The meal's own start when nothing is on then, or else the nearest quarter hour in its hours with nothing on. */
function freeStart(stops: Activity[], meal: Activity, [from, to]: [number, number]): number | null {
  const own = minutesOf(meal.start_time) ?? from;
  const lasts = meal.duration_minutes || 60;
  const free = (start: number) =>
    stops.every((s) => {
      const starts = minutesOf(s.start_time);
      return starts === null || starts >= start + lasts || starts + (s.duration_minutes || 60) <= start;
    });
  const others = Array.from({ length: Math.floor((to - from) / 15) + 1 }, (_, i) => from + i * 15);
  return [own, ...others.sort((a, b) => Math.abs(a - own) - Math.abs(b - own))].find(free) ?? null;
}
