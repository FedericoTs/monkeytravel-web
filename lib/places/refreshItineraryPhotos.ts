import "server-only";
import { normalizeActivityKey } from "@/lib/images/activity";
import { standInPhoto } from "@/lib/images/curated";
import { cachedLandmarkPhotos } from "@/lib/images/landmark-photos";
import { isPlacePhoto, shownPhoto } from "@/lib/images/shown-photo";
import type { ItineraryDay } from "@/types";

interface ActivityLike {
  name?: string;
  type?: string;
  image_url?: string | null;
}

interface DayLike {
  activities?: ActivityLike[];
}

/**
 * A stored trip's stops with only photos the site may show (lib/images/shown-photo.ts): any other a trip still
 * names gives way to the stop's stand-in, or to none. For this read; the stored trip is not changed. Its owner
 * opening the trip looks up a photo of the place itself (hooks/useKeptTripPhotos.ts).
 */
export async function refreshItineraryPhotos<T extends DayLike>(days: T[] | undefined | null): Promise<T[]> {
  if (!Array.isArray(days)) return [];
  const hidden = (a: ActivityLike) => !!a.image_url && !shownPhoto(a.image_url);
  if (!days.some((day) => Array.isArray(day.activities) && day.activities.some(hidden))) return days;
  return days.map((day) =>
    Array.isArray(day.activities)
      ? { ...day, activities: day.activities.map((a) => (hidden(a) ? { ...a, image_url: standInPhoto(a.name ?? "", a.type) ?? null } : a)) }
      : day,
  );
}

/**
 * Convenience wrapper for the canonical ItineraryDay shape used by the
 * trip detail pages. Keeps the call sites short.
 *
 * The cast preserves the full ItineraryDay structure — refreshItineraryPhotos
 * only mutates `image_url` strings, so every other field flows through
 * unchanged. Cast is safe because the generic preserves the input type.
 */
export async function refreshTripItinerary(
  itinerary: ItineraryDay[] | undefined | null,
  destination?: string
): Promise<ItineraryDay[]> {
  const days = itinerary ?? [];
  // Which stops show no photo of their own is known from the trip as stored.
  const standIns = destination ? standInKeys(days, destination) : new Map<string, string>();
  const [refreshed, found] = await Promise.all([
    refreshItineraryPhotos(days).then((shown) => shown as unknown as ItineraryDay[]),
    foundLandmarkPhotos(standIns),
  ]);
  return withLandmarkPhotos(refreshed, standIns, found);
}

/**
 * The stops that show a stand-in or no picture, by name, with the key their
 * found photo is stored under: name and destination, as the plan was keyed.
 */
function standInKeys(days: ItineraryDay[], destination: string): Map<string, string> {
  const keys = new Map<string, string>();
  for (const day of days) {
    for (const a of day.activities ?? []) {
      if (a.name && !isPlacePhoto(a.image_url)) keys.set(a.name, normalizeActivityKey(a.name, destination));
    }
  }
  return keys;
}

/**
 * The Wikimedia photos found for those places since the plan was made
 * (lib/images/landmark-photos.ts). None when nothing shows a stand-in, or when
 * the cache can't be read.
 */
async function foundLandmarkPhotos(keys: Map<string, string>): Promise<Map<string, string | null>> {
  if (keys.size === 0) return new Map();
  try {
    return await cachedLandmarkPhotos([...new Set(keys.values())]);
  } catch {
    return new Map();
  }
}

/**
 * Stand-in images replaced by the photos found for them. For this read only;
 * the stored trip is not changed, and a real photo is never replaced.
 */
function withLandmarkPhotos(days: ItineraryDay[], keys: Map<string, string>, found: Map<string, string | null>): ItineraryDay[] {
  if (![...found.values()].some(Boolean)) return days;
  return days.map((day) => ({
    ...day,
    activities: (day.activities ?? []).map((a) => {
      const url = a.name && !isPlacePhoto(a.image_url) ? found.get(keys.get(a.name) ?? "") : null;
      return url ? { ...a, image_url: url } : a;
    }),
  }));
}
