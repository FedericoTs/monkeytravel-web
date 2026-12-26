/**
 * Dinner for the days a longer trip made: each new day, and the old last day the change planned on (leaving-day.ts),
 * that came back with no meal from 17:00, from the plan's own dinner step (lib/ai/dinners.ts), near the day's last
 * place. Only when most of the trip's full days have dinner, as a plan made with dinners does, and when what they
 * asked says nothing about food: "street food only" or "we'll eat where we stay" stays theirs. The new last day is
 * the day they leave, and the dinner step leaves it. Pure: the engine asks (askForDinners) and puts them in.
 */
import { daysWithoutDinner, withDinners, type DinnerAnswer, type DinnerWanted } from "@/lib/ai/dinners";
import { dinesMostDays } from "@/lib/ai/evening-meal";
import { eatsEarly } from "@/lib/ai/meal-hours";
import type { ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { addDaysISO } from "./structural";
import type { TripFacts } from "./trip-facts";
import { planDeparture } from "./travel-times";

/** Words about eating, in the planner's languages: a message with one has said how they want to eat. */
const FOOD_WORDS = [
  // English
  "restaurants?", "dinners?", "lunch(?:es)?", "breakfasts?", "brunch", "supper", "meals?", "foods?", "foodies?", "seafood",
  "eat(?:s|ing)?", "din(?:e|ing)", "cook(?:s|ing)?", "cuisine",
  // Italian
  "ristorant[ei]", "trattori[ae]", "osteri[ae]", "cen(?:a|e|are|iamo)", "pranz(?:o|i|are|iamo)", "colazione", "past[oi]",
  "mangi(?:are|amo)", "cibo", "cucina",
  // Spanish
  "restaurantes?", "cen(?:as|ar|amos)", "almuerzos?", "almorz(?:ar|amos)", "desayunos?", "comidas?", "com(?:er|emos)", "cocina",
  // Portuguese
  "jant(?:ar|ares|amos)", "almo[çc](?:o|os|ar|amos)", "refei[çc](?:[ãa]o|[õo]es)", "cozinha",
];
const FOOD = new RegExp(`(?<![\\p{L}])(?:${FOOD_WORDS.join("|")})(?![\\p{L}])`, "iu");

/** Whether they said something about eating: how they want to is then theirs (kept-meals.ts reads it too). */
export const speaksOfFood = (text: string): boolean => FOOD.test(text);

/** The trip as it was, and what they asked: the message, and the one a "yes" answers. */
type Input = { days: ItineraryDay[]; said: string; destination: string; startDate?: string; facts?: TripFacts };

export interface LongerTripDinners {
  /** The trip with the change made, every day dated: what the dinners are asked about and put into. */
  days: ItineraryDay[];
  wanted: DinnerWanted[];
}

/**
 * The dinners a longer trip asks for, with the trip they go into. `changed` is the trip with the edits made, new days
 * at the end, undated; nothing is asked unless the change makes it longer.
 */
export function longerTripDinners(input: Input, changed: ItineraryDay[], edits: DayEdit[], tripLength: number | undefined): LongerTripDinners {
  const current = input.days.length;
  if (tripLength === undefined || tripLength <= current || speaksOfFood(input.said) || !dinesMostDays(input.days)) {
    return { days: changed, wanted: [] };
  }
  const first = addDaysISO(input.days[0]?.date, 0) ?? addDaysISO(input.startDate, 0);
  const days = changed.slice(0, tripLength).map((d) => (d.date ? d : { ...d, date: addDaysISO(first, d.day_number - 1) ?? "" }));
  // The old last day still holding its way home is still the day they leave: no dinner after the ride to the airport.
  const home = planDeparture(input.days)?.name;
  const made = new Set(
    edits
      .filter((e) => e.day_number >= current && !(home && e.activities.some((a) => a.name === home)))
      .map((e) => days.find((d) => d.day_number === e.day_number)?.date)
      .filter((date): date is string => !!date),
  );
  const early = !!input.facts && eatsEarly(input.facts);
  return { days, wanted: daysWithoutDinner(days, input.destination, early).filter((w) => made.has(w.date)) };
}

/** The edits with the answer's dinners in, and how many of their days got one: each day asked about is an edit's. */
export function withLongerTripDinners(edits: DayEdit[], asked: LongerTripDinners, answer: DinnerAnswer): { edits: DayEdit[]; added: number } {
  const fed = withDinners(asked.days, asked.wanted, answer);
  const byDay = new Map(fed.days.map((d) => [d.day_number, d.activities]));
  const out = edits.map((e) => {
    const activities = byDay.get(e.day_number);
    return !activities || activities === e.activities ? e : { ...e, activities };
  });
  return { edits: out, added: fed.added };
}
