/**
 * Where a typed place is: the curated destination of that name first, as the destination search ranks it, then the
 * cities table (./city-points.ts). The table's biggest "Bali" is a town in India and its "Goa" a town in the
 * Philippines; the curated ones are the island and the Indian state travellers mean. What is asked for, and in which
 * country, is ./place-names.ts's: "Roma" is asked for as Rome, in Italy, and "Paris, Texas" not at all.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cacheAdminDb } from "@/lib/supabase/cache-admin";
import { logReadError } from "@/lib/supabase/log-read-error";
import { cityPointsFor, type CityPoint } from "./city-points";
import { countryCode, foldText } from "./destination-key";
import { placeAsk } from "./place-names";

/** What a name may not hold to be read as itself in an ILIKE: its pattern characters, PostgREST's `*` among them. */
const PATTERN = /[%_*\\]/;

const cleaned = (name: string) => name.replace(/\s+/g, " ").trim();

/** The curated destination of exactly that name, or null: none, no location, in another country, or a failed read. */
async function curatedNamed(name: string, country: string | null, db: SupabaseClient): Promise<CityPoint | null> {
  if (PATTERN.test(name)) return null;
  try {
    // ILIKE with no wildcard is a case-insensitive equality; curated names are unique.
    const { data } = logReadError("place point", await db.from("destinations").select("latitude, longitude, country").ilike("name", name).limit(1));
    const row = (Array.isArray(data) ? data[0] : null) as { latitude?: unknown; longitude?: unknown; country?: unknown } | null;
    if (!row || typeof row.latitude !== "number" || typeof row.longitude !== "number") return null;
    const named = typeof row.country === "string" && row.country ? row.country : null;
    // The curated Paris is not "Paris, United States".
    const code = countryCode(named);
    if (country && code && code !== country) return null;
    return { lat: row.latitude, lng: row.longitude, ...(named ? { country: named } : {}) };
  } catch {
    // The cities table answers instead.
    return null;
  }
}

/** The curated destination's point for a typed name: by the name it is asked for, then as typed. */
export async function curatedPointFor(name: string, db: SupabaseClient | null = cacheAdminDb()): Promise<CityPoint | null> {
  const ask = placeAsk(name);
  if (!ask || !db) return null;
  const found = await curatedNamed(ask.name, ask.country, db);
  if (found || foldText(ask.typed) === foldText(ask.name)) return found;
  return curatedNamed(ask.typed, ask.country, db);
}

/** The place's point, or null when neither the curated destinations nor the cities table has it, or it can't be told. */
export async function placePointFor(name: string, db: SupabaseClient | null = cacheAdminDb()): Promise<CityPoint | null> {
  const place = cleaned(name);
  if (!place || !placeAsk(place)) return null;
  const curated = await curatedPointFor(place, db);
  if (curated) return curated;
  const [point] = await cityPointsFor([place], db);
  return point;
}
