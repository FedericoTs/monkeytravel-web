/**
 * The Google Places calls of the place search (lib/places/places-to-eat.ts) and of a place's own photo gallery
 * (app/api/places/photo). Each call is logged at the price of its SKU. Trip stops and covers use none of them.
 */
import { placesCostForCall } from "@/lib/api-gateway/places-sku";
import { logApiCall } from "@/lib/api-gateway";
import { checkApiAccess } from "@/lib/api-gateway/api-control";

// Asking for the photos alone keeps the call in Google's free IDs Only tier (lib/api-gateway/places-sku.ts).
const PHOTOS_FIELD_MASK = "photos";

const GOOGLE_PLACES_API_KEY = process.env.GOOGLE_PLACES_API_KEY || "";

/**
 * One Text Search: the places Google found for `body`, or null when there is
 * no key or the call failed. Every call is logged under `endpoint` (callers
 * reach this only on a cache miss), priced by the SKU its field mask selects;
 * a call Google refused or never answered is not billed, so it logs at $0.
 * Fire-and-forget logging, so it never adds latency. The key is read per call.
 */
export async function textSearch<Place>(
  body: Record<string, unknown>,
  fieldMask: string,
  endpoint: string,
  signal?: AbortSignal
): Promise<Place[] | null> {
  const key = process.env.GOOGLE_PLACES_API_KEY || "";
  if (!key) return null;
  if (!(await checkApiAccess("google_places_search")).allowed) return null;
  const startedAt = Date.now();
  let httpStatus = 0;
  try {
    const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fieldMask },
      body: JSON.stringify(body),
      signal,
    });
    httpStatus = response.status;
    if (!response.ok) return null;
    return ((await response.json()) as { places?: Place[] }).places ?? [];
  } catch {
    return null;
  } finally {
    void logApiCall({
      apiName: "google_places_search",
      endpoint,
      status: httpStatus || 500,
      responseTimeMs: Date.now() - startedAt,
      cacheHit: false,
      costUsd: httpStatus >= 200 && httpStatus < 300 ? placesCostForCall({ kind: "textSearch", fieldMask }).usd : 0,
      exactCost: true,
    });
  }
}

/** One entry of a place's photo list; `name` is the photo resource name. */
export type PlacePhoto = { name?: string };

/**
 * A place's whole photo list (up to 10), or null when the call fails. One call serves every photo of a place, so
 * callers that need several can share it. `endpointLabel` names the caller in api_request_logs.
 */
export async function fetchPlacePhotos(
  placeId: string,
  opts: { endpointLabel?: string } = {}
): Promise<PlacePhoto[] | null> {
  // Asking ONLY for `photos` — the minimum to get a photo_resource_name.
  const details = await placeDetails(placeId, PHOTOS_FIELD_MASK, opts.endpointLabel);
  return details ? (Array.isArray(details.photos) ? (details.photos as PlacePhoto[]) : []) : null;
}

/** One Place Details call for these fields: Google's answer, or null when it failed. */
async function placeDetails(
  placeId: string,
  fieldMask: string,
  endpointLabel = "places/{id}:photos (activity)"
): Promise<Record<string, unknown> | null> {
  if (!GOOGLE_PLACES_API_KEY) {
    return null;
  }
  if (!(await checkApiAccess("google_places_details")).allowed) return null;
  const startedAt = Date.now();
  let httpStatus = 0;

  try {
    const detailsResponse = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
      {
        method: "GET",
        headers: {
          "X-Goog-Api-Key": GOOGLE_PLACES_API_KEY,
          "X-Goog-FieldMask": fieldMask,
        },
      }
    );
    httpStatus = detailsResponse.status;

    if (!detailsResponse.ok) {
      return null;
    }

    return (await detailsResponse.json()) as Record<string, unknown>;
  } catch (err) {
    // Photo fetch failed — log but don't fail the whole resolution.
    console.warn(
      `[places_v2] Place Details (photos) failed for ${placeId}:`,
      err instanceof Error ? err.message : err
    );
    return null;
  } finally {
    void logApiCall({
      apiName: "google_places_details",
      endpoint: endpointLabel,
      status: httpStatus || 500,
      responseTimeMs: Date.now() - startedAt,
      cacheHit: false,
      costUsd: placesCostForCall({ kind: "details", fieldMask }).usd,
      exactCost: true,
    });
  }
}

/** The first usable photo from `photoIndex` on, with its proxy URL. */
export function pickPlacePhoto(
  photos: PlacePhoto[],
  photoIndex = 0
): { photo_resource_name: string; photo_url: string } | null {
  // Minimum hash length empirically distinguishes "this resource name
  // works at /media" from "Google returned a token that 400s". Full
  // hashes are typically 300-450 chars; pathological ones run ~80-120.
  const MIN_PHOTO_TOKEN_LEN = 200;
  const usable = (p: PlacePhoto) => typeof p?.name === "string" && p.name.length >= MIN_PHOTO_TOKEN_LEN;
  // Take the first photo whose name is long enough to be a real token, not
  // just [0]: Place Details sometimes returns short names that /media
  // rejects with a 400, which renders as a broken image. From `photoIndex`
  // onwards; a list shorter than that falls back to the first.
  const photoResourceName: string | null =
    (photos.slice(photoIndex).find(usable) ?? photos.find(usable))?.name ?? null;

  if (!photoResourceName) {
    return null;
  }

  // Browsers can't load Google's /media URLs or the lh3.googleusercontent.com
  // URLs they redirect to (both return 504), so photos go through our
  // proxy, which fetches server-side and sets CDN cache headers.
  return {
    photo_resource_name: photoResourceName,
    photo_url: `/api/places/photo?name=${encodeURIComponent(photoResourceName)}&w=600&h=400`,
  };
}
