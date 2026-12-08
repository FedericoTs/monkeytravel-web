import type { SessionTripData } from "@/hooks/useSessionTripStack";
import type { KeptPlan } from "@/lib/plans/kept-plan";
import type { TripIntent } from "@/lib/posthog/events";
import type { Diet } from "@/lib/trips/diet";
import type { TripFormState } from "@/lib/trips/persistTrip";
import type { GeneratedItinerary, TripAnchor, TripStay, TripVibe, BudgetTier, TripPace } from "@/types";
import { REQUIREMENTS_MAX } from "@/lib/trips/request-limits";
import { addIsoDays, isValidIsoDate, tripSpanDays } from "@/lib/dates/iso-date";

/**
 * The requirements with the pasted plan items that have no day added as
 * sentences: they can't be fixed plans, but they are still the traveller's
 * plan, so generation should honour them. Clamped to REQUIREMENTS_MAX, since
 * the requirements field sits in a folded section and an unclamped paste would
 * fail every generate with the overflow out of sight.
 */
export function withUndatedItems(requirements: string, items: string[]): string {
  const addition = items.join(". ");
  const merged = requirements.trim() ? `${requirements.trim()}. ${addition}` : addition;
  return merged.slice(0, REQUIREMENTS_MAX);
}

/** The requirements with a trip described in the destination field kept as a sentence of them. */
export function withNote(requirements: string, note: string): string {
  return withUndatedItems(requirements, [note.trim()]);
}

/** The answers to "Who's coming?" the wizard offers. "unspecified" is no answer, so it isn't one. */
export const CHOSEN_TRIP_INTENTS = ["solo", "couple", "family", "group"] as const;
export type ChosenTripIntent = (typeof CHOSEN_TRIP_INTENTS)[number];

/**
 * Whether a trip's people are shared with as a group: the share link opens on
 * the vote, and the reminder emails ask to add the people coming. Friends and
 * a family are; one person isn't, and a couple gets the plain link.
 */
export function sharesAsGroup(intent: unknown): boolean {
  return intent === "group" || intent === "family";
}

/** The children's ages a family trip can carry, youngest first. */
export const CHILD_AGE_BANDS = ["under3", "3to6", "7to12", "teen"] as const;
export type ChildAgeBand = (typeof CHILD_AGE_BANDS)[number];

/** The special trips the planner offers: a plan gives its evening to one of them (lib/ai/trip-prompt.ts). */
export const OCCASIONS = ["honeymoon", "anniversary", "birthday"] as const;
export type Occasion = (typeof OCCASIONS)[number];

/** When they arrive on the trip's first day, when they said: the planner fits that day to it. */
export const ARRIVALS = ["morning", "afternoon", "evening", "night"] as const;
export type Arrival = (typeof ARRIVALS)[number];

/** When they leave on the trip's last day, when they said. */
export const DEPARTURES = ["morning", "afternoon", "evening"] as const;
export type Departure = (typeof DEPARTURES)[number];

export function isArrival(value: unknown): value is Arrival {
  return (ARRIVALS as readonly unknown[]).includes(value);
}

export function isDeparture(value: unknown): value is Departure {
  return (DEPARTURES as readonly unknown[]).includes(value);
}

/** Whether a value is one of the special trips offered; anything else stays out of the plan and the prompt. */
export function isOccasion(value: unknown): value is Occasion {
  return (OCCASIONS as readonly unknown[]).includes(value);
}

const BIRTHDAY: readonly Occasion[] = ["birthday"];

/** The special trips offered to who's coming: a couple's three, a birthday for anyone else who said; none before they say. */
export function occasionsFor(tripIntent: unknown): readonly Occasion[] {
  if (tripIntent === "couple") return OCCASIONS;
  return isChosenTripIntent(tripIntent) ? BIRTHDAY : [];
}

/**
 * The special trip a link opens the planner with: one offered to who's coming as the same link says it (a honeymoon
 * only with a couple), none otherwise. A planner page's button sets up the trip it is about this way.
 */
export function linkedOccasion(who: unknown, occasion: unknown): Occasion | null {
  return isOccasion(occasion) && occasionsFor(who).includes(occasion) ? occasion : null;
}

/**
 * The special trip a plan is made for: one offered to who's coming, with the day they asked for when it's an
 * anniversary's or a birthday's and a real date; nothing otherwise. A honeymoon is the whole trip.
 */
export function tripOccasion(tripIntent: unknown, occasion: unknown, date: unknown): { occasion: Occasion; occasionDate?: string } | null {
  if (!isOccasion(occasion) || !occasionsFor(tripIntent).includes(occasion)) return null;
  return occasion !== "honeymoon" && typeof date === "string" && isValidIsoDate(date) ? { occasion, occasionDate: date } : { occasion };
}

/**
 * The evening a special trip's day is on: the day asked for when it falls on the trip, else the day before the
 * last (the last on a trip of one or two days). The planner and the saved trip use this one rule.
 */
export function occasionEvening(asked: unknown, startDate: string, endDate: string): string {
  if (typeof asked === "string" && isValidIsoDate(asked) && asked >= startDate && asked <= endDate) return asked;
  return tripSpanDays(startDate, endDate) >= 3 ? (addIsoDays(endDate, -1) ?? endDate) : endDate;
}

/** The age bands in a value, once each and youngest first; none for anything that isn't a list of them. */
export function childAgeBands(value: unknown): ChildAgeBand[] {
  if (!Array.isArray(value)) return [];
  return CHILD_AGE_BANDS.filter((band) => value.includes(band));
}

/** The children's ages a plan is made for: a family's, as childAgeBands reads them; none for anyone else. */
export function familyAges(tripIntent: unknown, ages: unknown): ChildAgeBand[] {
  return tripIntent === "family" ? childAgeBands(ages) : [];
}

/**
 * Whether a value is an answer to "Who's coming?". Every place a plan carries
 * the answer keeps it only then: "unspecified", and any string from a request
 * body or a stored draft, stay out of the plan and the model's prompt.
 */
export function isChosenTripIntent(value: unknown): value is ChosenTripIntent {
  return (CHOSEN_TRIP_INTENTS as readonly unknown[]).includes(value);
}

/**
 * The wizard's answers that travel with a plan. A draft, the saved trip and
 * the session tray keep them all, and a kept plan all but the anchors, each
 * built here from the same answers.
 */
export interface WizardAnswers {
  destination: string;
  startDate: string;
  endDate: string;
  pace: TripPace;
  vibes: TripVibe[];
  budgetTier: BudgetTier;
  travelStyle: "classic" | "backpacker";
  anchors: TripAnchor[];
  mustDos: string[];
  dietary: Diet[];
  tripIntent: TripIntent;
  /** When they arrive on the first day and leave on the last, when they said (step 2). */
  arrival: Arrival | null;
  departure: Departure | null;
  /** The children's ages, when a family said. They stay if the answer above changes, but a plan is made for them only while it's a family. */
  childrenAges: ChildAgeBand[];
  /** A special trip, when they said; a plan is made for it only while it's offered to who's coming (tripOccasion). */
  occasion: Occasion | null;
  /** The day of an anniversary or a birthday, when they picked one. */
  occasionDate: string | null;
  flexibleDates: boolean;
  /** Where they're staying, when they said: the plan starts and ends each day near it. */
  stay: TripStay | null;
}

/** A fresh wizard's answers, which Start Over puts back. */
export const FRESH_ANSWERS: WizardAnswers = {
  destination: "",
  startDate: "",
  endDate: "",
  pace: "moderate",
  vibes: [],
  budgetTier: "balanced",
  travelStyle: "classic",
  anchors: [],
  mustDos: [],
  dietary: [],
  tripIntent: "unspecified",
  arrival: null,
  departure: null,
  childrenAges: [],
  occasion: null,
  occasionDate: null,
  flexibleDates: false,
  stay: null,
};

/** The form fields a saved trip is written from (lib/trips/persistTrip.ts). */
export function tripFormState(
  answers: WizardAnswers,
  extra: { derivedInterests: string[]; locale: string }
): TripFormState {
  return { ...answers, ...extra };
}

/** A signed-out planner's kept plan: every answer but the anchors, which it does not hold. */
export function keptPlanOf(answers: WizardAnswers, itinerary: GeneratedItinerary): KeptPlan {
  const { destination, startDate, endDate, pace, vibes, budgetTier, travelStyle, tripIntent, flexibleDates, mustDos, dietary, stay } =
    answers;
  const childrenAges = familyAges(tripIntent, answers.childrenAges);
  const occasion = tripOccasion(tripIntent, answers.occasion, answers.occasionDate);
  return {
    destination,
    startDate,
    endDate,
    itinerary,
    pace,
    vibes,
    budgetTier,
    travelStyle,
    ...(isChosenTripIntent(tripIntent) ? { tripIntent } : {}),
    ...(isArrival(answers.arrival) ? { arrival: answers.arrival } : {}),
    ...(isDeparture(answers.departure) ? { departure: answers.departure } : {}),
    ...(childrenAges.length > 0 ? { childrenAges } : {}),
    ...(occasion ?? {}),
    ...(flexibleDates ? { flexibleDates: true } : {}),
    ...(mustDos.length > 0 ? { mustDos } : {}),
    ...(dietary.length > 0 ? { dietary } : {}),
    ...(stay ? { stay } : {}),
  };
}

/** The session tray's entry for a plan: every answer, so switching back to it brings them all back. */
export function sessionTripOf(answers: WizardAnswers, itinerary: GeneratedItinerary): SessionTripData {
  return { ...answers, dayCount: itinerary.days.length, itinerary };
}
