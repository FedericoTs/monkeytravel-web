// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The JSON route (trips through several cities, plans around fixed commitments) fills a full day's three free hours
 * as the stream does: a place near the stop before them, on a day with fewer sights than its pace.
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

const stop = (start_time: string, name: string, type: string, lat = 35.0, lng = 135.77) => ({
  name,
  type,
  start_time,
  duration_minutes: 90,
  description: "",
  location: "Kyoto",
  coordinates: { lat, lng },
});
// Kyoto and Osaka, Monday 5 to Wednesday 7 April 2027: the Tuesday in Kyoto has two sights, and nothing from 15:30
// to dinner at 19:00. Its Fushimi Inari is a second visit: the Monday went there first.
const plan = () => ({
  destination: { name: "Kyoto & Osaka", country: "Japan" },
  days: [
    [stop("09:00", "Kinkaku-ji", "attraction"), stop("14:00", "Fushimi Inari", "attraction"), stop("19:00", "Gion Karyo", "restaurant")],
    [stop("09:00", "Fushimi Inari", "attraction"), stop("12:00", "Vermillion Cafe", "cafe"), stop("14:00", "Gion", "attraction", 35.0037, 135.7788), stop("19:00", "Kikunoi", "restaurant", 35.0006, 135.7812)],
    [stop("09:00", "Osaka Castle", "landmark", 34.6873, 135.5262)],
  ].map((activities, i) => ({ day_number: i + 1, date: `2027-04-0${5 + i}`, theme: "t", city: i < 2 ? "Kyoto" : "Osaka", activities })),
});
vi.mock("@/lib/gemini", () => ({ generateItinerary: async () => plan() }));
vi.mock("@/lib/ai/multi-city", () => ({ validateLegs: () => {}, generateMultiCityItinerary: async () => plan() }));
const gapQuestions: string[] = [];
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        const gaps = question.startsWith("Some days of this trip have a few hours with nothing planned.");
        if (gaps) gapQuestions.push(question);
        const yasaka = { name: "Yasaka Shrine", description: "Lanterns at dusk.", location: "Gion", coordinates: { lat: 35.0036, lng: 135.7786 }, type: "landmark", minutes: 60 };
        const answer = gaps ? { gaps: [{ n: 1, places: [yasaka] }] } : { places: [] };
        return { response: { text: () => JSON.stringify(answer), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } };
      },
    }),
  },
}));

const { POST } = await import("./route");

beforeEach(() => {
  logged.length = 0;
  gapQuestions.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the JSON route", () => {
  it("puts a place in a full day's three free hours on a trip through several cities, and logs it", async () => {
    const res = await POST(
      new NextRequest("https://monkeytravel.app/api/ai/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          startDate: "2027-04-05",
          endDate: "2027-04-07",
          vibes: ["cultural"],
          destination: "Kyoto & Osaka",
          destinations: [{ city: "Kyoto", nights: 2 }, { city: "Osaka", nights: 1 }],
        }),
      })
    );
    expect(res.status).toBe(200);
    const days = (await res.json()).itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>;
    expect(days[1].activities.map((a) => `${a.start_time} ${a.name}`)).toEqual(["09:00 Fushimi Inari", "12:00 Vermillion Cafe", "14:00 Gion", "16:00 Yasaka Shrine", "19:00 Kikunoi"]);
    // Asked twice at once (ASKS in lib/ai/in-parts.ts).
    expect(gapQuestions).toHaveLength(2);
    expect(gapQuestions[1]).toBe(gapQuestions[0]);
    expect(gapQuestions[0]).toContain("1. Kyoto, Tuesday 2027-04-06, free from 15:30 to 19:00");
    expect(logged.find((row) => row.status === 200)?.metadata?.long_gaps).toEqual({ found: 1, filled: 1, left: {} });
    // The Tuesday's Fushimi Inari, asked about twice: no answer named another place for it.
    expect(logged.find((row) => row.status === 200)?.metadata?.repeated_sights).toEqual({ found: 1, replaced: 0, left: { unanswered: 1 } });
  });
});
