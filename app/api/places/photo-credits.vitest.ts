/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Google's photo policy: a place photo shows its authors with their profile links, and the traveller
 * can open the photo on Google Maps. The place search passes both on with every photo.
 */

process.env.GOOGLE_PLACES_API_KEY = "test-key";

vi.mock("@/lib/supabase/cache-admin", () => ({ cacheAdminDb: () => ({}) }));
vi.mock("@/lib/images/destination-photos", () => ({ destinationPhotos: async () => null }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock("@/lib/api-gateway", () => ({
  checkApiAccess: async () => ({ allowed: true, shouldPassKey: true }),
  logApiCall: vi.fn(async () => {}),
  ApiBlockedError: class extends Error {},
}));
vi.mock("@/lib/usage-limits", () => ({
  checkUsageLimit: vi.fn(async () => ({ allowed: true })),
  incrementUsage: vi.fn(async () => {}),
}));
vi.mock("@/lib/api/auth", () => ({
  getAuthenticatedUser: async () => ({ user: { id: "u1", email: "traveller@example.com" }, errorResponse: null }),
}));

const PROFILE = "https://maps.google.com/maps/contrib/1234567890";
const ON_MAPS = "https://www.google.com/maps/place//data=!3m4!1e2!3m2!1sphoto!2e10";
const GOOGLE_PLACE = {
  id: "ChIJexample",
  displayName: { text: "Example Harbour" },
  formattedAddress: "1 Quay Street, Example Town",
  location: { latitude: 10, longitude: 20 },
  photos: [
    {
      name: "places/ChIJexample/photos/abc",
      widthPx: 800,
      heightPx: 600,
      authorAttributions: [{ displayName: "Ana Pereira", uri: PROFILE }],
      googleMapsUri: ON_MAPS,
    },
    { name: "places/ChIJexample/photos/def", widthPx: 800, heightPx: 600, authorAttributions: [] },
  ],
};

const { POST } = await import("./route");

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ places: [GOOGLE_PLACE] }), { status: 200 }))
  );
});

describe("the place search credits every photo", () => {
  it("passes each photo's authors and its page on Google Maps", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/places", {
        method: "POST",
        body: JSON.stringify({ query: "Example Harbour" }),
        headers: { "Content-Type": "application/json" },
      })
    );
    expect(res.status).toBe(200);
    const { photos } = await res.json();
    expect(photos[0]).toMatchObject({
      attribution: "Ana Pereira",
      authors: [{ name: "Ana Pereira", uri: PROFILE }],
      mapsUri: ON_MAPS,
    });
    expect(photos[1]).toMatchObject({ attribution: "Google", authors: [] });
    expect(photos[1].mapsUri).toBeUndefined();
  });
});
