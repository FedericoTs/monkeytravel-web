import { NextRequest } from "next/server";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { readJsonBody } from "@/lib/api/json-body";
import { PEXELS_API_BASE } from "@/lib/constants/externalApis";
import { findCuratedImage, normalizeDestination } from "@/lib/images/curated-destinations";
import { destinationPhotos, readNear } from "@/lib/images/destination-photos";

// Pexels API endpoint
const PEXELS_API_URL = `${PEXELS_API_BASE}/search`;

// Cache for destination images (in-memory, per-instance)
// In production, you'd use Redis or similar
const imageCache = new Map<string, { url: string; timestamp: number }>();
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days - images rarely change

// Generic travel fallback
const FALLBACK_IMAGE = "https://images.pexels.com/photos/2007401/pexels-photo-2007401.jpeg?auto=compress&cs=tinysrgb&w=800&h=600&fit=crop";

/**
 * Fetch image from Pexels API
 */
async function fetchFromPexels(destination: string): Promise<string | null> {
  const apiKey = process.env.PEXELS_API_KEY;

  if (!apiKey) {
    console.warn("[Images Destination] PEXELS_API_KEY not configured");
    return null;
  }

  try {
    const query = encodeURIComponent(`${destination} travel landmark city`);
    const response = await fetch(
      `${PEXELS_API_URL}?query=${query}&per_page=5&orientation=landscape`,
      {
        headers: {
          Authorization: apiKey,
        },
      }
    );

    if (!response.ok) {
      console.error("[Images Destination] Pexels API error:", response.status);
      return null;
    }

    const data = await response.json();

    if (data.photos && data.photos.length > 0) {
      // Pick from the top 5 deterministically, seeded by the destination name.
      // Math.random() here meant the same destination could resolve to a
      // different photo on every call — and because the cache is per-instance,
      // two serverless instances would disagree. Anything that persisted the
      // result then froze whichever photo it happened to get. Hashing the name
      // keeps variety ACROSS destinations while being stable FOR one.
      const pool = Math.min(data.photos.length, 5);
      let hash = 0;
      for (let i = 0; i < destination.length; i++) {
        hash = (hash * 31 + destination.charCodeAt(i)) | 0;
      }
      const photo = data.photos[Math.abs(hash) % pool];

      // Use the "large" size for good quality without being too heavy
      return photo.src.large || photo.src.medium || photo.src.original;
    }

    return null;
  } catch (error) {
    console.error("[Images Destination] Error fetching from Pexels:", error);
    return null;
  }
}

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const destination = searchParams.get("destination");

  if (!destination) {
    return errors.badRequest("Destination parameter is required");
  }

  const cacheKey = normalizeDestination(destination);

  // Cache-Control headers for CDN caching at Vercel Edge (reduces server requests by 50%+)
  // Extended to 48h for better cost efficiency - destination images rarely change
  const cacheHeaders = {
    "Cache-Control": "public, s-maxage=172800, stale-while-revalidate=86400", // 48h CDN, 24h stale
  };

  // Check cache first
  // Asked for a trip (near its stops), this instance's memory of the
  // destination is neither read nor written: it may be another place's.
  const near = readNear(searchParams.get("near"));
  const cached = near ? undefined : imageCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return apiSuccess({
      url: cached.url,
      source: "cache",
      destination: cacheKey
    }, { headers: cacheHeaders });
  }

  // Try curated images first (fastest, most reliable)
  const curatedUrl = findCuratedImage(destination);
  if (curatedUrl) {
    if (!near) imageCache.set(cacheKey, { url: curatedUrl, timestamp: Date.now() });
    return apiSuccess({
      url: curatedUrl,
      source: "curated",
      destination: cacheKey
    }, { headers: cacheHeaders });
  }

  // Then Wikimedia: a photo of the place itself, stored and credited. The
  // Pexels search below matches on words and has put London on a Trieste trip.
  const wiki = await destinationPhotos(destination, request, near);
  if (wiki) {
    if (!near) imageCache.set(cacheKey, { url: wiki.cover, timestamp: Date.now() });
    return apiSuccess({
      url: wiki.cover,
      source: "wikimedia",
      destination: cacheKey
    }, { headers: cacheHeaders });
  }

  // Try Pexels API for uncurated destinations
  const pexelsUrl = await fetchFromPexels(destination);
  if (pexelsUrl) {
    if (!near) imageCache.set(cacheKey, { url: pexelsUrl, timestamp: Date.now() });
    return apiSuccess({
      url: pexelsUrl,
      source: "pexels",
      destination: cacheKey
    }, { headers: cacheHeaders });
  }

  // Fallback to generic travel image
  return apiSuccess({
    url: FALLBACK_IMAGE,
    source: "fallback",
    destination: cacheKey
  }, { headers: cacheHeaders });
}

export async function POST(request: NextRequest) {
  const { body, invalidBody } = await readJsonBody(request);
  if (invalidBody) return invalidBody;
  const { destination } = body;

  if (!destination) {
    return errors.badRequest("Destination is required");
  }

  // Redirect to GET with destination as query param
  const url = new URL(request.url);
  url.searchParams.set("destination", destination);

  return GET(new NextRequest(url));
}
