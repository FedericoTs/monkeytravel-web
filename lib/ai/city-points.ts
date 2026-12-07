/**
 * Where each city of a route is, from the cities table the destination search already reads (no paid lookup), so
 * each city is planned with its own sunrise and sunset (lib/ai/daylight.ts): a trip through several cities sends no
 * one place's coordinates, and its sunset stops sat hours from the sun.
 */
import "server-only";
import { cacheAdminDb } from "@/lib/supabase/cache-admin";
import { logReadError } from "@/lib/supabase/log-read-error";
import { haversineKm } from "@/lib/map/geo";
import { foldText } from "./destination-key";
import { placeAsk } from "./place-names";

/** A row of search_geo_cities (supabase/migrations: geo_cities). */
export interface CityCandidate {
  name: string;
  ascii_name: string | null;
  latitude: number;
  longitude: number;
  population: number | null;
  /** ISO 3166 alpha-2, as the table keeps it. */
  country_code?: string | null;
}

type Point = { lat: number; lng: number };

/** A city's point, with its country when the source names it (a code from the cities table, a name when curated). */
export type CityPoint = Point & { country?: string };

/** A city further than this from the middle of the route is a namesake elsewhere in the world, not the one meant. */
const FARTHEST_KM = 3000;

const median = (xs: number[]): number => {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** A place of exactly that name, by its own name or its plain-letters one. */
const isNamed = (c: CityCandidate, name: string): boolean => {
  const wanted = foldText(name);
  return foldText(c.name) === wanted || foldText(c.ascii_name ?? "") === wanted;
};

const pointOf = (c: CityCandidate): CityPoint =>({ lat: c.latitude, lng: c.longitude, ...(c.country_code ? { country: c.country_code } : {}) });

/**
 * Each city's point among the places found for it: only places of the city's own name ("Oban", not "Obando"), and
 * of those the one nearest the middle of the route ("Córdoba" in Spain on a trip through Spain). The middle is taken
 * from each city's first place of its name (the search puts the biggest first), the median of them, so one namesake
 * can't move it. Null for a city with no place of its name, or none within FARTHEST_KM of the middle.
 */
export function chooseCityPoints(found: CityCandidate[][], cities: string[]): Array<CityPoint | null> {
  const named = found.map((candidates, i) => candidates.filter((c) => isNamed(c, cities[i] ?? "")));
  const anchors = named.flatMap((candidates) => candidates.slice(0, 1));
  if (anchors.length === 0) return cities.map(() => null);
  const middle = { lat: median(anchors.map((a) => a.latitude)), lng: median(anchors.map((a) => a.longitude)) };
  return named.map((candidates) => {
    const nearest = candidates.map(pointOf).sort((a, b) => haversineKm(a, middle) - haversineKm(b, middle))[0];
    return nearest && haversineKm(nearest, middle) <= FARTHEST_KM ? nearest : null;
  });
}

type Db = {
  rpc: (fn: string, args: { q: string; lim: number }) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

/** The places the search finds for a name, only those in the country when one is given. */
async function placesFound(name: string, country: string | null, db: Db): Promise<CityCandidate[]> {
  const q = foldText(name).replace(/[%_]/g, " ").replace(/\s+/g, " ").trim();
  if (q.length < 2) return [];
  try {
    // Kept to a country, from as many as the search gives: a town there may come after bigger namesakes elsewhere.
    const { data } = logReadError("city points", await db.rpc("search_geo_cities", { q, lim: country ? 12 : 8 }));
    const found = Array.isArray(data) ? (data as CityCandidate[]) : [];
    return country ? found.filter((c) => c.country_code === country) : found;
  } catch {
    return [];
  }
}

/**
 * The cities' points (chooseCityPoints), each asked for as ./place-names.ts says: "Roma" as Rome, kept to Italy. A
 * name the table keeps differently is asked for again as typed: the cities table calls Seville "Sevilla". A city the
 * lookup fails for, or can't tell ("Paris, Texas"), or every city without a database, is null.
 */
export async function cityPointsFor(cities: string[], db: Db | null = cacheAdminDb()): Promise<Array<CityPoint | null>> {
  if (!db) return cities.map(() => null);
  const found = await Promise.all(
    cities.map(async (city): Promise<{ name: string; places: CityCandidate[] }> => {
      const ask = placeAsk(city);
      if (!ask) return { name: "", places: [] };
      const places = await placesFound(ask.name, ask.country, db);
      if (places.some((c) => isNamed(c, ask.name)) || foldText(ask.typed) === foldText(ask.name)) return { name: ask.name, places };
      return { name: ask.typed, places: await placesFound(ask.typed, ask.country, db) };
    })
  );
  return chooseCityPoints(
    found.map((f) => f.places),
    found.map((f) => f.name)
  );
}
