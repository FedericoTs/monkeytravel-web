import type { RouteStop } from "@/components/trips/MultiCityRouteBuilder";
import type { Diet } from "@/lib/trips/diet";
import type { SeasonalContext, TripCreationParams } from "@/types";
import type { WizardAnswers } from "./answers";
import { familyAges, isArrival, isChosenTripIntent, isDeparture, tripOccasion, type Arrival, type Departure, type Occasion } from "./answers";
import { tidyTypedPlace } from "./place-name";
import { factsEngineFits, type PlanEngine } from "@/lib/ai/plan-engine";
import { tripSpanDays } from "@/lib/dates/iso-date";

/**
 * A route's filled rows (a city and at least one night), as the legs the server
 * plans one by one. A city typed in lower case is written the way the place is
 * (lib/wizard/place-name.ts): it heads the plan's days and its transfer cards.
 */
export function routeLegs(rows: RouteStop[]): RouteStop[] {
  return rows.filter((r) => r.city.trim() && r.nights > 0).map((r) => ({ city: tidyTypedPlace(r.city), nights: r.nights }));
}

export interface GenerationRequest {
  // Arrival and departure go as their words; the server puts them on the trip's dates (TripCreationParams). The
  // occasion goes as its words and the day picked; the server gives it its evening (TripCreationParams.occasion).
  body: Omit<TripCreationParams, "stay" | "arrival" | "departure" | "occasion"> & {
    locale: string;
    dietary?: Diet[];
    fresh?: true;
    destinationCoords?: { latitude: number; longitude: number };
    /** Where they're staying, in their words; the server reads it with lib/trips/stay.ts. */
    stay?: string;
    stayCoords?: { latitude: number; longitude: number };
    /** The place typed before step 1's offered route was taken ("Thailand"); logged with the plan. */
    routeFrom?: string;
    /** When they arrive and leave; the server puts them on the trip's first and last dates (lib/ai/generation-caller.ts). */
    arrival?: Arrival;
    departure?: Departure;
    /** A long trip to one place written from facts (lib/ai/plan-engine.ts), the plan_engine draw's arm. */
    engine?: "facts";
    /** A special trip, and the day they picked for it; the server gives its evening a day (lib/ai/generation-caller.ts). */
    occasion?: Occasion;
    occasionDate?: string;
  };
  /** Multi-city and anchored trips come back as one merged JSON body, not a stream. */
  stream: boolean;
  /** More than one leg: /api/ai/generate fans the trip out per city. */
  isMultiCity: boolean;
  isAnchored: boolean;
}

/**
 * What a Generate sends. A route of more than one leg is planned per city and
 * leaves the anchors out: the anchor panel is hidden in multi-city mode, so
 * any left in state are stale. Must-dos, anchors and diets go only when there
 * are some (each makes the plan personal, which skips the shared cache
 * server-side), and a regenerate asks for a fresh plan. The page locale picks
 * the itinerary's language.
 */
export function generationRequest(
  answers: WizardAnswers,
  extra: {
    legs: RouteStop[];
    interests: string[];
    seasonalContext: SeasonalContext | null;
    requirements: string;
    locale: string;
    fresh?: boolean;
    /** Where the destination is, when it was picked from a list; the server works out its sunrise and sunset. */
    coordinates?: { latitude: number; longitude: number } | null;
    /** The place a route offered on step 1 was taken for (hooks/useMultiCityRoute.ts). */
    routeFrom?: string | null;
    /** The plan_engine draw's arm: "facts" goes for a long trip to one place that streams, and nothing else. */
    engine?: PlanEngine;
  }
): GenerationRequest {
  const { destination, startDate, endDate, budgetTier, pace, vibes, mustDos, travelStyle, tripIntent, anchors, dietary, stay } = answers;
  const isMultiCity = extra.legs.length > 1;
  const isAnchored = !isMultiCity && anchors.length > 0;
  const fromFacts = extra.engine === "facts" && factsEngineFits(tripSpanDays(startDate, endDate), !isMultiCity && !isAnchored);
  // Ages picked before switching away from a family stay on screen, but don't go.
  const childrenAges = familyAges(tripIntent, answers.childrenAges);
  // A special trip offered to who's coming; one picked for another answer stays on screen but doesn't go.
  const occasion = tripOccasion(tripIntent, answers.occasion, answers.occasionDate);
  // The stay travels as its words and its place (below), which the server reads back.
  const params: Omit<TripCreationParams, "stay" | "arrival" | "departure" | "occasion"> = {
    destination,
    startDate,
    endDate,
    budgetTier,
    pace,
    vibes,
    seasonalContext: extra.seasonalContext || undefined,
    interests: extra.interests,
    requirements: extra.requirements || undefined,
    ...(mustDos.length > 0 ? { mustDos } : {}),
    travelStyle,
    ...(isChosenTripIntent(tripIntent) ? { tripIntent } : {}),
    ...(childrenAges.length > 0 ? { childrenAges } : {}),
    ...(isMultiCity ? { destinations: extra.legs } : {}),
    ...(isAnchored ? { anchors } : {}),
  };
  return {
    body: {
      ...params,
      locale: extra.locale,
      ...(dietary.length > 0 ? { dietary } : {}),
      ...(extra.fresh ? { fresh: true as const } : {}),
      ...(!isMultiCity && extra.coordinates
        ? { destinationCoords: { latitude: extra.coordinates.latitude, longitude: extra.coordinates.longitude } }
        : {}),
      // A stay is in one city, so a trip through several leaves it out.
      ...(!isMultiCity && stay ? { stay: stay.name } : {}),
      ...(!isMultiCity && stay?.coordinates
        ? { stayCoords: { latitude: stay.coordinates.lat, longitude: stay.coordinates.lng } }
        : {}),
      ...(isMultiCity && extra.routeFrom ? { routeFrom: extra.routeFrom } : {}),
      ...(isArrival(answers.arrival) ? { arrival: answers.arrival } : {}),
      ...(isDeparture(answers.departure) ? { departure: answers.departure } : {}),
      ...(fromFacts ? { engine: "facts" as const } : {}),
      ...(occasion ?? {}),
    },
    stream: !isMultiCity && !isAnchored,
    isMultiCity,
    isAnchored,
  };
}
