/** The Google Places call of the place search (lib/places/places-to-eat.ts), logged at the price of its SKU. */
import { placesCostForCall } from "@/lib/api-gateway/places-sku";
import { logApiCall } from "@/lib/api-gateway";
import { checkApiAccess } from "@/lib/api-gateway/api-control";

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
