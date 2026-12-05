/**
 * The airports near the cities a trip flies to and home from, for its flight
 * card: from the middle of the plan's stops in each city, the airports with
 * scheduled flights within reach, nearest first. The list
 * (airports-data.json, built by scripts/build-airports.mts) stays on the
 * server: a page hands the cards only the few airports they name.
 */
import "server-only";
import type { ItineraryDay } from "@/types";
import { haversineKm } from "@/lib/map/geo";
import { middleOf } from "@/lib/ai/transfer-legs";
import { airportKey, daysIn, flightLegs, type NearAirport } from "./trip-cards";
import data from "./airports-data.json";

/** [IATA code, latitude, longitude, 1 for a large airport, name]. */
type AirportRow = [string, number, number, number, string];

const AIRPORTS = (data as unknown as { airports: AirportRow[] }).airports;

/**
 * The large airports this close are the ones to fly into. A medium one is
 * named only when no large one is this close: the list calls some fields with
 * few or no airline flights medium, and a city's big airport is the search.
 */
const LARGE_KM = 100;
/** With no large airport that close, the nearest of any within this, so a place far from one still names it. */
const FARTHEST_KM = 250;
/** At most this many, nearest first. */
const MOST = 3;

/** The airports within reach of a point, nearest first, each at least 1 km away as the card writes it. */
export function airportsNear(point: { lat: number; lng: number }): NearAirport[] {
  const byDistance = AIRPORTS.map(([code, lat, lng, large, name]) => ({
    code,
    name,
    large: large === 1,
    km: haversineKm(point, { lat, lng }),
  })).sort((a, b) => a.km - b.km);
  const large = byDistance.filter((airport) => airport.large && airport.km <= LARGE_KM).slice(0, MOST);
  const chosen = large.length ? large : byDistance.filter((airport) => airport.km <= FARTHEST_KM).slice(0, 1);
  return chosen.map(({ code, name, km, large }) => ({ code, name, km: Math.max(1, Math.round(km)), large }));
}

/**
 * The airports near each city the trip's flights go to or leave from, by
 * airportKey(city). A city whose stops have no usable pin names none.
 */
export function flightAirports(days: ItineraryDay[], destination: string): Record<string, NearAirport[]> {
  const byCity: Record<string, NearAirport[]> = {};
  for (const leg of flightLegs(days, destination)) {
    const key = airportKey(leg.city);
    if (byCity[key]) continue;
    const middle = middleOf(daysIn(days, leg.city, destination));
    const near = middle ? airportsNear(middle) : [];
    if (near.length) byCity[key] = near;
  }
  return byCity;
}
