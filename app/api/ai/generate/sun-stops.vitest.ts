// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { sunTimes } from "@/lib/sky/sun";

/**
 * The JSON route (trips through several cities, plans around fixed commitments) moves a stop written for the sunset
 * to the sunset as the stream does, and logs it the same way.
 */

vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
vi.stubEnv("KV_REST_API_URL", "");
vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => void Promise.resolve(p).catch(() => {}) }));
vi.mock("@/lib/anonymous/rate-limit", () => ({
  checkAnonymousRateLimit: async () => ({ allowed: true, used: 0, limit: 5, resetAt: Date.now() + 60_000 }),
  recordAnonymousGeneration: async () => {},
  refundAnonymousGeneration: async () => {},
}));
vi.mock("@/lib/ai/user-context", () => ({
  loadUserContext: async () => ({ profilePreferences: {}, userLanguage: "en" }),
}));
const logged: Array<{ status?: number; metadata?: Record<string, unknown> }> = [];
vi.mock("@/lib/api-gateway", () => ({
  checkApiAccess: async () => ({ allowed: true }),
  logApiCall: async (row: (typeof logged)[number]) => void logged.push(row),
}));
vi.mock("@/lib/usage-limits", () => ({
  checkUsageLimit: async () => ({ allowed: true, used: 0, remaining: 10, limit: 10 }),
  incrementUsage: async () => {},
}));
vi.mock("@/lib/ai/cache", () => ({
  getCachedItinerary: async () => null,
  cacheItinerary: async () => {},
  adjustItineraryDates: (itinerary: unknown) => itinerary,
}));
vi.mock("@/lib/api/rate-limit", () => ({
  createRateLimiter: () => ({ check: async () => ({ allowed: true, remaining: 1 }) }),
}));
vi.mock("@/lib/images/activity", () => ({ fetchActivityImages: async () => {} }));
vi.mock("@/lib/ai/observability", () => ({ recordAiOutcome: async () => {} }));
vi.mock("@/lib/trips/request-validation", () => ({ validateTripParams: () => ({ valid: true }) }));
vi.mock("@/lib/ai/known-places", () => ({ knownPlacesFor: async () => [] }));

const FLORENCE = { lat: 43.7696, lng: 11.2558 };
const MICHELANGELO = { lat: 43.7629, lng: 11.265 };
const BOLOGNA = { lat: 44.4949, lng: 11.3426 };
const stop = (start_time: string, name: string, type: string, duration_minutes: number, coordinates: { lat: number; lng: number }, description = "") => ({
  name,
  type,
  start_time,
  duration_minutes,
  description,
  location: "Florence",
  coordinates,
});
// Florence and Bologna, Sunday 20 to Monday 21 June 2027: the square written for the sunset, at six.
const plan = () => ({
  destination: { name: "Florence & Bologna", country: "Italy" },
  days: [
    {
      day_number: 1,
      date: "2027-06-20",
      theme: "t",
      city: "Florence",
      activities: [
        stop("10:00", "Palazzo Vecchio", "landmark", 120, FLORENCE),
        stop("13:00", "Trattoria Mario", "restaurant", 75, FLORENCE),
        stop("18:00", "Piazzale Michelangelo", "landmark", 90, MICHELANGELO, "Climb up for sunset views over the Duomo and the Arno."),
        stop("21:00", "Osteria Santo Spirito", "restaurant", 90, FLORENCE),
      ],
    },
    {
      day_number: 2,
      date: "2027-06-21",
      theme: "t",
      city: "Bologna",
      activities: [stop("11:00", "Piazza Maggiore", "landmark", 90, BOLOGNA), stop("13:00", "Trattoria Anna Maria", "restaurant", 90, BOLOGNA)],
    },
  ],
});
vi.mock("@/lib/gemini", () => ({ generateItinerary: async () => plan() }));
vi.mock("@/lib/ai/multi-city", () => ({ validateLegs: () => {}, generateMultiCityItinerary: async () => plan() }));
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async () => ({
        response: { text: () => JSON.stringify({ places: [] }), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } },
      }),
    }),
  },
}));

const { POST } = await import("./route");

beforeEach(() => {
  logged.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the JSON route", () => {
  it("moves a stop written for the sunset to it on a trip through several cities, and logs it", async () => {
    const res = await POST(
      new NextRequest("https://monkeytravel.app/api/ai/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          startDate: "2027-06-20",
          endDate: "2027-06-21",
          vibes: ["cultural"],
          destination: "Florence & Bologna",
          destinations: [{ city: "Florence", nights: 1 }, { city: "Bologna", nights: 1 }],
        }),
      })
    );
    expect(res.status).toBe(200);
    const days = (await res.json()).itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>;
    const sunset = sunTimes("2027-06-20", MICHELANGELO.lat, MICHELANGELO.lng, "Europe/Rome").sunset as number;
    const start = Math.round((sunset - 75) / 5) * 5;
    const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const michelangelo = days[0].activities.find((a) => a.name === "Piazzale Michelangelo");
    expect(michelangelo?.start_time).toBe(clock(start));
    // Dinner went after it, near its hour.
    expect(days[0].activities.at(-1)).toMatchObject({ name: "Osteria Santo Spirito", start_time: clock(Math.round((start + 90 + 20) / 5) * 5) });
    expect(logged.find((row) => row.status === 200)?.metadata?.sun_stops).toEqual({ found: 1, on_time: 0, moved: 1 });
  });
});
