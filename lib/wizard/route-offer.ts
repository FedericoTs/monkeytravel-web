/**
 * Step 1's route offer: a destination typed as a whole country or region
 * ("Thailand", 14 days) gets the bases most travellers use, from
 * /api/wizard/route-plan, to take as a trip through several cities. A place
 * picked from the suggestions gets it from a longer stay: a region picked as
 * one place ("North Island, New Zealand") moves base, and the question answers
 * a city alone, which offers nothing. Client-safe.
 */
import type { RouteStop } from "@/components/trips/MultiCityRouteBuilder";
import { tripSpanDays } from "@/lib/dates/iso-date";
import { MAX_TRIP_DAYS, MAX_TRIP_DAYS_MULTI } from "@/lib/trips/request-limits";

/** Shorter trips stay in one place: a route needs a few days in each base. */
export const ROUTE_OFFER_MIN_DAYS = 5;

/** A picked place is asked about from this long a stay: a city's long trip still stays in the city. */
export const PICKED_ROUTE_MIN_DAYS = 8;

type RoutePlaceState = {
  /** Multi-city planning is switched on for the site. */
  enabled: boolean;
  multiCityMode: boolean;
  destination: string;
  /** step 1's own check of the destination: null when it would go on. */
  destinationProblem: string | null;
  /** The destination is the text a picked suggestion put in the field. */
  picked: boolean;
};

/**
 * The destination as a route may be asked for it, whatever the dates, or null:
 * a place picked from the suggestions (a city, a town or an island), a trip
 * through several cities already, or a destination step 1 won't take.
 */
export function routePlace(state: RoutePlaceState): string | null {
  if (!state.enabled || state.multiCityMode || state.picked || state.destinationProblem !== null) return null;
  return state.destination.replace(/\s+/g, " ").trim() || null;
}

/**
 * The place and length to ask a route for, or null when step 1 offers none: no
 * place a route may be asked for (routePlace; a picked one from
 * PICKED_ROUTE_MIN_DAYS), no dates yet, a trip too short to move, or longer
 * than a trip through several cities may be.
 */
export function routeOfferAsk(state: RoutePlaceState & { startDate: string; endDate: string }): { place: string; days: number } | null {
  if (!state.startDate || !state.endDate) return null;
  const days = tripSpanDays(state.startDate, state.endDate);
  if (!(days >= ROUTE_OFFER_MIN_DAYS && days <= MAX_TRIP_DAYS_MULTI)) return null;
  const place = routePlace(state) ?? (state.picked && days >= PICKED_ROUTE_MIN_DAYS ? routePlace({ ...state, picked: false }) : null);
  return place ? { place, days } : null;
}

/**
 * The most days step 1 takes: `dates`, what the calendar lets through, and
 * `gate`, what Continue goes on with. A trip through several cities runs to its
 * own limit. The dates of a place a route may still take (a country typed, not
 * kept as one place) run there too, but one place's limit holds Continue until
 * the route is shown, since Continue then plans it.
 */
export function stepOneMaxDays(state: { routeLegs: number; mayRoute: boolean; routeShown: boolean }): { dates: number; gate: number } {
  if (state.routeLegs > 1) return { dates: MAX_TRIP_DAYS_MULTI, gate: MAX_TRIP_DAYS_MULTI };
  return {
    dates: state.mayRoute ? MAX_TRIP_DAYS_MULTI : MAX_TRIP_DAYS,
    gate: state.routeShown ? MAX_TRIP_DAYS_MULTI : MAX_TRIP_DAYS,
  };
}

/** How long the page waits for a route before offering none. */
export const ROUTE_TIMEOUT_MS = 10_000;

/**
 * The bases for the place, or none when there's no route to offer or the
 * question failed. `signal` ends it early (the place or dates changed); the
 * caller times it out with the same signal.
 */
export async function fetchRouteOffer(
  ask: { place: string; days: number; startDate: string; locale: string },
  signal: AbortSignal
): Promise<RouteStop[]> {
  try {
    const response = await fetch("/api/wizard/route-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ask),
      signal,
    });
    if (!response.ok) return [];
    const route = ((await response.json()) as { route?: unknown }).route;
    if (!Array.isArray(route)) return [];
    return route.filter(
      (r): r is RouteStop => !!r && typeof r.city === "string" && r.city.trim() !== "" && Number.isInteger(r.nights) && r.nights > 0
    );
  } catch {
    return [];
  }
}
