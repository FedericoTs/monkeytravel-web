import type { ItineraryDay } from "@/types";
import { haversineKm } from "@/lib/map/geo";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { isPlacePhoto } from "@/lib/images/shown-photo";
import { wikimediaSheetSrc } from "@/lib/images/wikimedia-credit";

/** Activity types whose photo shows the place itself rather than a meal, a bed or a bus. */
const SIGHT_TYPES = new Set([
  "attraction", "landmark", "sightseeing", "cultural", "cultural_attraction",
  "museum", "nature", "park", "urban", "adventure",
]);

/** Never a cover: a station, an airport or a hotel says nothing about the trip. */
const NOT_A_COVER = new Set(["transport", "transportation", "travel", "accommodation"]);

/**
 * A cover from the trip's own photos, at the largest size there is: the first sight with a real
 * place photo, else the first real place photo that is not transport or lodging. Null when
 * the itinerary has only curated stand-ins, which never become a cover.
 */
export function pickCoverFromItinerary(days: ItineraryDay[] | null | undefined): string | null {
  let other: string | null = null;
  for (const day of days ?? []) {
    for (const activity of day?.activities ?? []) {
      if (!isPlacePhoto(activity?.image_url)) continue;
      const type = String(activity.type ?? "").toLowerCase();
      if (SIGHT_TYPES.has(type)) return wikimediaSheetSrc(activity.image_url);
      if (!other && !NOT_A_COVER.has(type)) other = activity.image_url;
    }
  }
  return other ? wikimediaSheetSrc(other) : null;
}

/**
 * Where the trip is, for its cover ("lat,lng,km": the middle of its stops and
 * how far they spread), so a photo of another place with the destination's
 * name isn't taken (lib/images/destination-photos.ts). None without a real point.
 */
export function tripNear(days: Pick<ItineraryDay, "activities">[] | undefined): string | undefined {
  const points = (days ?? []).flatMap((d) => (d.activities ?? []).map((a) => a.coordinates)).filter(isRealPoint);
  if (!points.length) return undefined;
  const middle = { lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length, lng: points.reduce((sum, p) => sum + p.lng, 0) / points.length };
  const km = Math.ceil(Math.max(...points.map((p) => haversineKm(middle, p))));
  return `${middle.lat.toFixed(4)},${middle.lng.toFixed(4)},${km}`;
}
