import { isWithdrawnUrl, WIKIMEDIA_IMAGE_PATH } from "@/lib/images/wikimedia-credit";

/**
 * The photos the site shows, wherever their address comes from: Wikimedia Commons ones it can credit
 * (lib/images/wikimedia-credit.ts), Pexels stock ones, and its own files. A stored trip
 * may name any other: it is left out, or gives way to one of these. Client-safe.
 */
const STOCK = /^https:\/\/images\.pexels\.com\/photos\//;
const OWN = /^\/images\/[\w./-]+$/;

/** Whether it is a photo of the place itself, from Commons: a stock one only stands in for it. */
export function isPlacePhoto(url: unknown): url is string {
  return typeof url === "string" && url.startsWith(WIKIMEDIA_IMAGE_PATH) && !isWithdrawnUrl(url);
}

/** The photo as given when the site may show it, else null. */
export function shownPhoto(url: unknown): string | null {
  if (typeof url !== "string") return null;
  return isPlacePhoto(url) || STOCK.test(url) || OWN.test(url) ? url : null;
}
