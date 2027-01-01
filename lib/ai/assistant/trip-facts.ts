/**
 * Who a trip is for and how it was planned, told to the assistant that edits
 * it, in the planner's own words (lib/ai/trip-prompt.ts): an edit to a
 * family's evening gets no bar, a vegetarian's new lunch is vegetarian, and a
 * relaxed trip isn't packed by a new day. The plan was made with these; without
 * them every edit was made for nobody in particular.
 */

import { ARRIVING, DIET_LABELS, LEAVING, travellersLine } from "@/lib/ai/trip-prompt";
import { paceBudgetPromptClause } from "@/lib/trip/pace";
import { dietsFrom, type Diet } from "@/lib/trips/diet";
import { dietInName, ruledOutStops } from "@/lib/trips/diet-text";
import {
  childAgeBands,
  isArrival,
  isChosenTripIntent,
  isDeparture,
  type Arrival,
  type ChildAgeBand,
  type ChosenTripIntent,
  type Departure,
} from "@/lib/wizard/answers";
import { isBudgetTier, TRIP_PACES, type BudgetTier, type GettingAround, type ItineraryDay, type TripPace } from "@/types";

export interface TripFacts {
  tripIntent?: ChosenTripIntent;
  /** A family's children's ages, as the planner asks them. */
  childrenAges?: ChildAgeBand[];
  pace?: TripPace;
  budgetTier?: BudgetTier;
  dietary?: Diet[];
  /** When they arrive on the first day and leave on the last, as the planner asks them. */
  arrival?: Arrival;
  departure?: Departure;
  /** How the owner gets between stops, set with the trip page's switch: the page draws the legs that way. */
  gettingAround?: GettingAround;
}

const isPace = (value: unknown): value is TripPace => (TRIP_PACES as readonly unknown[]).includes(value);
const isGettingAround = (value: unknown): value is GettingAround => value === "transit" || value === "car";

/**
 * What a page says the trip is (the planner's assistant sends its answers), keeping only what each fact may be.
 * Anything else is left out, never refused: a fact is help for the edit, not a condition of it.
 */
export function readTripFacts(raw: unknown): TripFacts {
  if (!raw || typeof raw !== "object") return {};
  const { tripIntent, childrenAges, pace, budgetTier, dietary, arrival, departure, gettingAround } = raw as Record<string, unknown>;
  const ages = tripIntent === "family" ? childAgeBands(childrenAges) : [];
  const diets = dietsFrom(dietary);
  return {
    ...(isChosenTripIntent(tripIntent) ? { tripIntent } : {}),
    ...(ages.length > 0 ? { childrenAges: ages } : {}),
    ...(isPace(pace) ? { pace } : {}),
    ...(isBudgetTier(budgetTier) ? { budgetTier } : {}),
    ...(diets.length > 0 ? { dietary: diets } : {}),
    ...(isArrival(arrival) ? { arrival } : {}),
    ...(isDeparture(departure) ? { departure } : {}),
    ...(isGettingAround(gettingAround) ? { gettingAround } : {}),
  };
}

/** A saved trip's facts: its trip_meta, and the budget column's tier when the meta has none. */
export function tripFactsFromMeta(meta: unknown, budget: unknown): TripFacts {
  const m = (meta && typeof meta === "object" ? meta : {}) as Record<string, unknown>;
  const tier = (budget && typeof budget === "object" ? (budget as { tier?: unknown }).tier : undefined) ?? undefined;
  return readTripFacts({
    tripIntent: m.trip_intent,
    childrenAges: m.children_ages,
    pace: m.pace,
    budgetTier: m.budget_tier ?? tier,
    dietary: m.dietary,
    arrival: m.arrival,
    departure: m.departure,
    gettingAround: m.getting_around,
  });
}

/**
 * What may be said of whether the plan's places suit the diet. The assistant
 * reads names, not kitchens: asked "is the food all halal?", it answered yes for
 * a plan whose own tips said to order the pork.
 */
function dietAnswerLine(diets: Diet[], days: readonly ItineraryDay[]): string {
  const list = (stops: { day: number; name: string }[]) => stops.map((s) => `${s.name} (Day ${s.day})`).join(", ");
  const against = ruledOutStops(days, diets);
  const named = dietInName(days, diets).filter((s) => !against.some((a) => a.day === s.day && a.name === s.name));
  return (
    "Nobody has checked the kitchens of the places in the plan. Only when they ask whether the food or a place suits the diet, never say that all of it does, or that a place is certified or safe: " +
    `${named.length > 0 ? `say that only these have it in their name: ${list(named)}` : "say that no place in the plan has it in its name"}; that the other places are not confirmed; and to ask each restaurant before eating there` +
    (against.length > 0
      ? `. The plan's own notes mention pork at ${list(against)}: say so plainly, and offer to replace ${against.length > 1 ? "them" : "it"}.`
      : ", and offer to replace any they doubt.") +
    " When they ask for anything else, leave all of this out of the reply."
  );
}

/** The prompt's lines for them, or nothing when nothing is known. */
export function tripFactsLines(facts: TripFacts, days: readonly ItineraryDay[] = []): string {
  const lines = [
    travellersLine({ tripIntent: facts.tripIntent, childrenAges: facts.childrenAges }),
    facts.budgetTier ? `Budget: ${facts.budgetTier}` : "",
    facts.pace ? `Pace: ${facts.pace}. A day you plan from scratch: ${paceBudgetPromptClause(facts.pace)}.` : "",
    facts.dietary?.length
      ? `Diet: ${facts.dietary.map((d) => DIET_LABELS[d] ?? d).join(", ")}. Every place to eat or drink you add must suit it.`
      : "",
    facts.dietary?.length ? dietAnswerLine(facts.dietary, days) : "",
    facts.arrival ? ARRIVING[facts.arrival] : "",
    facts.departure ? LEAVING[facts.departure] : "",
  ].filter(Boolean);
  if (lines.length === 0) return "";
  return `Who the trip is for, as it was planned (every day you change or add must fit it, unless the traveller asks for something else):\n${lines.map((l) => `- ${l}`).join("\n")}\n`;
}
