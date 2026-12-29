/**
 * Server-side activity photos. The generate routes call it before responding, so
 * photos are in the itinerary before the user can save it. A place shows its
 * Wikimedia photo (lib/images/landmark-photos.ts), else a stand-in or none:
 * nothing here is paid, and no Google photo is used.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { landmarkPhotos, type LandmarkLookup } from "@/lib/images/landmark-photos";
import { isMeal, standInPhoto } from "@/lib/images/curated";
import { isPlacePhoto } from "@/lib/images/shown-photo";
import { namesAgree, placeName } from "@/lib/images/wikimedia-landmark";

// Free Wikimedia photos for places Wikidata knows, on unless
// WIKIMEDIA_LANDMARK_PHOTOS is "false".
const LANDMARK_PHOTOS = process.env.WIKIMEDIA_LANDMARK_PHOTOS !== "false";
// New Wikimedia lookups per call, and how long a saved trip waits for them;
// lookups still running go on in the background for the next save.
const MAX_NEW_LANDMARKS = 12;
const LANDMARK_WAIT_MS = 5000;
// A plan being generated waits for none: every place is looked up in the
// background, and the planner picks the photos up (/api/images/landmarks).
const MAX_NEW_LANDMARKS_IN_BACKGROUND = 40;
// Activity types that are never a place with a photo of its own.
const NOT_A_PLACE_TYPES = new Set(["transport", "travel", "flight", "transfer", "accommodation", "hotel"]);

/**
 * Normalize an activity name + destination into a stable cache key.
 * Lowercased, trimmed, punctuation stripped, internal whitespace collapsed.
 * Two activities that differ only in casing or punctuation share the same key.
 *
 * Examples:
 *   "Colosseum, Rome" + "Rome, Italy"   → "colosseum rome|rome italy"
 *   "colosseum  rome" + "rome, italy"   → "colosseum rome|rome italy"
 *   "The Colosseum!"  + "Rome"          → "the colosseum|rome"
 */
export function normalizeActivityKey(name: string, destination: string): string {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")  // strip combining accents
      .replace(/[^\p{L}\p{N}\s|]/gu, " ") // drop punctuation (keep letters/numbers/whitespace)
      .replace(/\s+/g, " ")
      .trim();

  return `${clean(name)}|${clean(destination)}`;
}

/** What places_v2 knows of a place Google found for an activity earlier. */
interface CachedPlace {
  display_name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

// The keys travel in the lookup's URL, so a very long trip is split into a
// few lookups rather than one URL longer than the proxies on the way accept.
const LOOKUP_URL_KEY_CHARS = 6000;

/**
 * The cached places_v2 row of every key that has one: one joined SELECT for
 * the whole trip. A lookup per activity, all fired at once, queued on the
 * database's small connection pool far longer than the queries ran. Their
 * names and coordinates help find the place on Wikimedia.
 */
async function lookupCachedPlaces(keys: string[]): Promise<Map<string, CachedPlace>> {
  const supabase = createAdminClient();
  const batches: string[][] = [[]];
  let chars = 0;
  for (const key of keys) {
    // The key as it is encoded in the URL, plus its encoded comma.
    const size = encodeURIComponent(key).length + 3;
    if (chars + size > LOOKUP_URL_KEY_CHARS && batches[batches.length - 1].length > 0) {
      batches.push([]);
      chars = 0;
    }
    batches[batches.length - 1].push(key);
    chars += size;
  }

  const results = await Promise.all(
    batches.map((batch) =>
      supabase
        .from("places_v2_lookup")
        .select("normalized_key, places_v2(display_name, latitude, longitude)")
        .in("normalized_key", batch)
    )
  );

  const hits = new Map<string, CachedPlace>();
  for (const { data, error } of results) {
    // A failed lookup leaves its keys to the miss path, as it always did.
    if (error || !data) continue;
    for (const row of data) {
      // `places_v2` is a 1:1 join → supabase-js returns the related row as an
      // object (or array depending on version). Normalize both shapes.
      const cached = Array.isArray(row.places_v2) ? row.places_v2[0] : row.places_v2;
      if (cached) hits.set(row.normalized_key, cached);
    }
  }

  return hits;
}

export interface ActivityWithImage {
  name: string;
  type: string;
  image_url?: string;
  coordinates?: { lat: number; lng: number };
}

const isPoint = (lat: unknown, lng: unknown): lat is number =>
  typeof lat === "number" && typeof lng === "number" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);

/**
 * Wikimedia photos for the activities that are places, by normalized key. A
 * place Google found earlier lends its name and coordinates; otherwise the
 * activity's own. Without `wait` (a plan being generated), new lookups run
 * after the response, for the planner to pick up.
 */
async function landmarkPhotosFor(
  groups: Map<string, { activity: ActivityWithImage; name: string; type: string }[]>,
  destination: string,
  wait: boolean
): Promise<Map<string, string>> {
  if (!LANDMARK_PHOTOS || groups.size === 0) return new Map();
  try {
    const places = await lookupCachedPlaces([...groups.keys()]).catch(() => new Map<string, CachedPlace>());
    const lookups: LandmarkLookup[] = [];
    for (const [key, [first]] of groups) {
      if (NOT_A_PLACE_TYPES.has(first.type)) continue;
      // Google's place lends its name and point only when it is this place:
      // a "Dinner at Felice a Testaccio" that Google found as the Colosseum
      // would get the Colosseum's photo.
      const found = places.get(key);
      const googleName = found?.display_name ? placeName(found.display_name) : undefined;
      const place = googleName && namesAgree(first.name, googleName) ? found : undefined;
      const [lat, lng] = isPoint(place?.latitude, place?.longitude)
        ? [place?.latitude, place?.longitude]
        : [first.activity.coordinates?.lat, first.activity.coordinates?.lng];
      const names = [place && googleName, first.name].filter((n): n is string => !!n);
      const meal = isMeal(first.name, first.type);
      // Without a point, only a photo already found for this name can come back.
      lookups.push(isPoint(lat, lng) ? { key, names, lat, lng: lng as number, meal, destination } : { key, names, meal });
    }
    // Sights first: a long plan has more places than one call looks up, and few restaurants have a photo there.
    lookups.sort((a, b) => Number(a.meal) - Number(b.meal));
    return await landmarkPhotos(lookups, {
      waitMs: wait ? LANDMARK_WAIT_MS : 0,
      maxNew: wait ? MAX_NEW_LANDMARKS : MAX_NEW_LANDMARKS_IN_BACKGROUND,
    });
  } catch (err) {
    console.warn("[Activity Images] Wikimedia photos unavailable:", err instanceof Error ? err.message : err);
    return new Map();
  }
}

/**
 * Puts a photo on every activity of an itinerary, in place, and returns it. A Wikimedia photo already there is
 * kept; anything else (a stand-in, a photo the site doesn't show, an address the model made up) is looked up
 * again. A name that comes twice is looked up once. `wait`: a saved trip waits a few seconds for new lookups;
 * without it they go on after the response.
 */
export async function fetchActivityImages<T extends { activities: ActivityWithImage[] }>(
  days: T[],
  destination: string,
  opts: { wait?: boolean } = {}
): Promise<T[]> {
  const startTime = Date.now();
  const groups = new Map<string, { activity: ActivityWithImage; name: string; type: string }[]>();
  for (const activity of days.flatMap((day) => day.activities)) {
    if (isPlacePhoto(activity.image_url)) continue;
    activity.image_url = undefined;
    if (!activity.name) continue;
    const key = normalizeActivityKey(activity.name, destination || "");
    groups.set(key, [...(groups.get(key) ?? []), { activity, name: activity.name, type: activity.type || "attraction" }]);
  }

  const landmarks = await landmarkPhotosFor(groups, destination || "", opts.wait ?? false);
  for (const [key, occurrences] of groups) {
    const url = landmarks.get(key) ?? standInPhoto(occurrences[0].name, occurrences[0].type);
    for (const { activity } of occurrences) activity.image_url = url;
  }

  console.log(`[Activity Images] ${groups.size} lookups, ${landmarks.size} Wikimedia photos in ${Date.now() - startTime}ms`);
  return days;
}
