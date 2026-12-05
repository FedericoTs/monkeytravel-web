import type { ItineraryDraft } from "@/hooks/useItineraryDraft";
import type { SessionTripData, SessionTripSnapshot } from "@/hooks/useSessionTripStack";
import type { KeptPlan } from "@/lib/plans/kept-plan";
import type { TripIntent } from "@/lib/posthog/events";
import { dietsFrom, type Diet } from "@/lib/trips/diet";
import { readStay } from "@/lib/trips/stay";
import type { GeneratedItinerary, TripAnchor, TripStay, TripVibe, BudgetTier, TripPace } from "@/types";
import { FRESH_ANSWERS, type WizardAnswers } from "./answers";
import { childAgeBands, isArrival, isChosenTripIntent, isDeparture, tripOccasion, type Arrival, type ChildAgeBand, type Departure, type Occasion } from "./answers";

/** Where a restored draft goes: the wizard's fields, and the session tray. */
export interface DraftTargets {
  setDestination: (value: string) => void;
  setStartDate: (value: string) => void;
  setEndDate: (value: string) => void;
  setPace: (value: TripPace) => void;
  setSelectedVibes: (value: TripVibe[]) => void;
  setBudgetTier: (value: BudgetTier) => void;
  setMustDos: (value: string[]) => void;
  setDietary: (value: Diet[]) => void;
  setTravelStyle: (value: "classic" | "backpacker") => void;
  setAnchors: (value: TripAnchor[]) => void;
  setTripIntent: (value: TripIntent) => void;
  setArrival: (value: Arrival | null) => void;
  setDeparture: (value: Departure | null) => void;
  setChildrenAges: (value: ChildAgeBand[]) => void;
  setOccasion: (value: Occasion | null) => void;
  setOccasionDate: (value: string | null) => void;
  setFlexibleDates: (value: boolean) => void;
  setStay: (value: TripStay | null) => void;
  setGeneratedItinerary: (value: GeneratedItinerary) => void;
  /** Makes the restored trip the tray's current one, adopting a matching entry. */
  registerRestore: (trip: SessionTripData) => void;
}

/** The wizard's fields for its answers. */
export type AnswerTargets = Omit<DraftTargets, "setGeneratedItinerary" | "registerRestore">;

/** Every answer onto the wizard's fields, in place of what is there. */
export function applyAnswers(answers: WizardAnswers, to: AnswerTargets): void {
  to.setDestination(answers.destination);
  to.setStartDate(answers.startDate);
  to.setEndDate(answers.endDate);
  to.setPace(answers.pace);
  to.setSelectedVibes(answers.vibes);
  to.setBudgetTier(answers.budgetTier);
  to.setTravelStyle(answers.travelStyle);
  to.setAnchors(answers.anchors);
  to.setMustDos(answers.mustDos);
  to.setDietary(answers.dietary);
  to.setTripIntent(answers.tripIntent);
  to.setArrival(answers.arrival);
  to.setDeparture(answers.departure);
  to.setChildrenAges(answers.childrenAges);
  to.setOccasion(answers.occasion);
  to.setOccasionDate(answers.occasionDate);
  to.setFlexibleDates(answers.flexibleDates);
  to.setStay(answers.stay);
}

/**
 * Put a stored draft back into the wizard. The silent restore after sign-in
 * and the banner's Restore both use it, so neither can drop a field the other
 * keeps. A field an older draft lacks keeps the wizard's default. Coordinates
 * are not stored: they are fetched again when needed.
 */
export function applyDraft(draft: ItineraryDraft, to: DraftTargets): void {
  to.setDestination(draft.destination);
  to.setStartDate(draft.startDate);
  to.setEndDate(draft.endDate);
  to.setPace(draft.pace as TripPace);
  to.setSelectedVibes(draft.vibes as TripVibe[]);
  to.setBudgetTier(draft.budgetTier as BudgetTier);
  if (Array.isArray(draft.mustDos)) to.setMustDos(draft.mustDos);
  to.setDietary(dietsFrom(draft.dietary));
  if (draft.travelStyle === "backpacker") to.setTravelStyle("backpacker");
  if (draft.anchors && draft.anchors.length > 0) to.setAnchors(draft.anchors);
  if (isChosenTripIntent(draft.tripIntent)) to.setTripIntent(draft.tripIntent);
  if (isArrival(draft.arrival)) to.setArrival(draft.arrival);
  if (isDeparture(draft.departure)) to.setDeparture(draft.departure);
  const childrenAges = childAgeBands(draft.childrenAges);
  if (childrenAges.length > 0) to.setChildrenAges(childrenAges);
  const occasion = tripOccasion(draft.tripIntent, draft.occasion, draft.occasionDate);
  if (occasion) {
    to.setOccasion(occasion.occasion);
    to.setOccasionDate(occasion.occasionDate ?? null);
  }
  if (draft.flexibleDates) to.setFlexibleDates(true);
  const stay = readStay(draft.stay);
  if (stay) to.setStay(stay);
  if (draft.generatedItinerary) {
    to.setGeneratedItinerary(draft.generatedItinerary);
    to.registerRestore({
      destination: draft.destination,
      startDate: draft.startDate,
      endDate: draft.endDate,
      dayCount: draft.generatedItinerary.days.length,
      itinerary: draft.generatedItinerary,
      pace: draft.pace,
      vibes: draft.vibes,
      budgetTier: draft.budgetTier,
      travelStyle: draft.travelStyle === "backpacker" ? "backpacker" : "classic",
      ...(draft.anchors && draft.anchors.length > 0 ? { anchors: draft.anchors } : {}),
      ...(Array.isArray(draft.mustDos) ? { mustDos: draft.mustDos } : {}),
      dietary: dietsFrom(draft.dietary),
      ...(isChosenTripIntent(draft.tripIntent) ? { tripIntent: draft.tripIntent } : {}),
      ...(isArrival(draft.arrival) ? { arrival: draft.arrival } : {}),
      ...(isDeparture(draft.departure) ? { departure: draft.departure } : {}),
      ...(childrenAges.length > 0 ? { childrenAges } : {}),
      ...(occasion ?? {}),
      ...(draft.flexibleDates ? { flexibleDates: true } : {}),
      ...(stay ? { stay } : {}),
    });
  }
}

/** Where an opened kept plan goes: a draft's targets, and the fields a plan replaces. */
export interface KeptPlanTargets extends DraftTargets {
  setDestinationCoords: (value: null) => void;
  setMultiCityMode: (value: boolean) => void;
}

/**
 * Put a kept plan opened from its link or step 1's list into the wizard, in
 * place of what is there. Unlike a draft, which fills a fresh wizard, a kept
 * plan replaces the trip on screen: a field it does not carry is reset (no
 * anchors, no coordinates, one city, classic style, fixed dates, no wishes,
 * diets or children's ages) instead of kept. Pace, vibes, budget and who's
 * coming keep the wizard's values when the plan has none; `current` holds
 * them for the tray entry.
 */
export function applyKeptPlan(
  plan: KeptPlan,
  to: KeptPlanTargets,
  current: { pace: string; vibes: string[]; budgetTier: string; tripIntent: TripIntent }
): void {
  to.setDestination(plan.destination);
  to.setStartDate(plan.startDate);
  to.setEndDate(plan.endDate);
  if (plan.pace) to.setPace(plan.pace);
  if (plan.vibes?.length) to.setSelectedVibes(plan.vibes);
  if (plan.budgetTier) to.setBudgetTier(plan.budgetTier);
  to.setTravelStyle(plan.travelStyle === "backpacker" ? "backpacker" : "classic");
  if (plan.tripIntent) to.setTripIntent(plan.tripIntent);
  to.setArrival(plan.arrival ?? null);
  to.setDeparture(plan.departure ?? null);
  to.setChildrenAges(plan.childrenAges ?? []);
  to.setOccasion(plan.occasion ?? null);
  to.setOccasionDate(plan.occasionDate ?? null);
  to.setFlexibleDates(plan.flexibleDates === true);
  to.setMustDos(plan.mustDos ?? []);
  to.setDietary(plan.dietary ?? []);
  to.setStay(plan.stay ?? null);
  to.setAnchors([]);
  to.setDestinationCoords(null);
  to.setMultiCityMode(false);
  to.setGeneratedItinerary(plan.itinerary);
  to.registerRestore({
    destination: plan.destination,
    startDate: plan.startDate,
    endDate: plan.endDate,
    dayCount: plan.itinerary.days.length,
    itinerary: plan.itinerary,
    pace: plan.pace ?? current.pace,
    vibes: plan.vibes ?? current.vibes,
    budgetTier: plan.budgetTier ?? current.budgetTier,
    travelStyle: plan.travelStyle === "backpacker" ? "backpacker" : "classic",
    anchors: [],
    mustDos: plan.mustDos ?? [],
    dietary: plan.dietary ?? [],
    tripIntent: plan.tripIntent ?? current.tripIntent,
    arrival: plan.arrival ?? null,
    departure: plan.departure ?? null,
    childrenAges: plan.childrenAges ?? [],
    occasion: plan.occasion ?? null,
    occasionDate: plan.occasionDate ?? null,
    flexibleDates: plan.flexibleDates === true,
    stay: plan.stay ?? null,
  });
}

/**
 * A session tray plan's answers: every answer the entry holds, a fresh wizard's value for those an older entry
 * lacks.
 */
export function sessionTripAnswers(trip: SessionTripSnapshot): WizardAnswers {
  const occasion = tripOccasion(trip.tripIntent, trip.occasion, trip.occasionDate);
  return {
    destination: trip.destination,
    startDate: trip.startDate,
    endDate: trip.endDate,
    pace: trip.pace as WizardAnswers["pace"],
    vibes: trip.vibes as TripVibe[],
    budgetTier: trip.budgetTier as WizardAnswers["budgetTier"],
    travelStyle: trip.travelStyle === "backpacker" ? "backpacker" : "classic",
    anchors: trip.anchors ?? FRESH_ANSWERS.anchors,
    mustDos: trip.mustDos ?? FRESH_ANSWERS.mustDos,
    dietary: dietsFrom(trip.dietary),
    tripIntent: trip.tripIntent ?? FRESH_ANSWERS.tripIntent,
    childrenAges: childAgeBands(trip.childrenAges),
    arrival: isArrival(trip.arrival) ? trip.arrival : null,
    departure: isDeparture(trip.departure) ? trip.departure : null,
    occasion: occasion?.occasion ?? null,
    occasionDate: occasion?.occasionDate ?? null,
    flexibleDates: trip.flexibleDates === true,
    stay: readStay(trip.stay),
  };
}

/**
 * Put a plan from the session tray back on screen, in place of the one there:
 * its answers (sessionTripAnswers), no coordinates and one city. The tray has
 * already made it current.
 */
export function applySessionTrip(trip: SessionTripSnapshot, to: KeptPlanTargets): void {
  applyAnswers(sessionTripAnswers(trip), to);
  to.setDestinationCoords(null);
  to.setMultiCityMode(false);
  to.setGeneratedItinerary(trip.itinerary);
}
