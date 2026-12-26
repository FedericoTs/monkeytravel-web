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

/** Two of a route's places this far apart can share a middle: each within FARTHEST_KM of the point between them. */
const TOGETHER_KM = 2 * FARTHEST_KM;

/**
 * Each city's point among the places found for it: only places of the city's own name ("Oban", not "Obando"), and
 * of those the one nearest the middle of the route ("Córdoba" in Spain on a trip through Spain). The middle is where
 * most of the route's cities are: around each place a city could be, and each point the route already knows
 * (`known`: a curated destination's, kept as it is), the cities with a place near enough to share a middle with it.
 * The most of them; on a tie, those with more points the route knows, then those whose places came first for their
 * names (the search puts the biggest first); the median of those places. Namesakes on other continents can't move it
 * there, so a town the table holds only elsewhere in the world gets none. One place alone, when other cities have
 * places of their names and none near it, shows nothing of where the route is: then only the known points are kept.
 * Null for a city with no place of its name, or none within FARTHEST_KM of the middle.
 */
export function chooseCityPoints(found: CityCandidate[][], cities: string[], known: Array<CityPoint | null> = []): Array<CityPoint | null> {
  const places = cities.map((city, i): CityPoint[] => {
    const own = known[i];
    return own ? [own] : (found[i] ?? []).filter((c) => isNamed(c, city)).map(pointOf);
  });
  type Group = { near: CityPoint[]; knownNear: number; rank: number };
  // Above zero when a beats b: more cities, then more known points, then places higher on their names' lists.
  const better = (a: Group, b: Group) => a.near.length - b.near.length || a.knownNear - b.knownNear || b.rank - a.rank;
  let best: Group | null = null;
  for (const around of places.flat()) {
    // Each city's place nearest this one, when near enough; rank sums how far down its name's list each came.
    const group: Group = { near: [], knownNear: 0, rank: 0 };
    places.forEach((options, city) => {
      const at = options
        .map((p, i) => ({ i, km: haversineKm(p, around) }))
        .filter((o) => o.km <= TOGETHER_KM)
        .sort((a, b) => a.km - b.km)[0];
      if (!at) return;
      group.near.push(options[at.i]);
      if (known[city]) group.knownNear++;
      group.rank += at.i;
    });
    if (!best || better(group, best) > 0) best = group;
  }
  const named = places.filter((options) => options.length > 0).length;
  if (!best || (best.near.length === 1 && named > 1)) return cities.map((_, i) => known[i] ?? null);
  const middle = { lat: median(best.near.map((p) => p.lat)), lng: median(best.near.map((p) => p.lng)) };
  return places.map((options, i) => {
    if (known[i]) return known[i];
    const nearest = [...options].sort((a, b) => haversineKm(a, middle) - haversineKm(b, middle))[0];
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
 * lookup fails for, or can't tell ("Paris, Texas"), or every city without a database, is null. `known`: points the
 * route already has (a curated destination's, its name not asked for here), to choose the others' places near.
 */
export async function cityPointsFor(
  cities: string[],
  db: Db | null = cacheAdminDb(),
  known: Array<CityPoint | null> = []
): Promise<Array<CityPoint | null>> {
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
    found.map((f) => f.name),
    known
  );
}
