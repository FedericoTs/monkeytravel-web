// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The log row of a plan says when each step after the writing was done (steps_ms), on the JSON route as on the
 * stream. The questions asked together are noted as each answer comes, so the one the plan waited on shows: here
 * the dinner question and the photos take a while.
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
const SLOW_MS = 40;
const slow = () => new Promise((resolve) => setTimeout(resolve, SLOW_MS));
vi.mock("@/lib/images/activity", () => ({ fetchActivityImages: async () => slow() }));
vi.mock("@/lib/ai/observability", () => ({ recordAiOutcome: async () => {} }));
vi.mock("@/lib/trips/request-validation", () => ({ validateTripParams: () => ({ valid: true }) }));
vi.mock("@/lib/ai/known-places", () => ({ knownPlacesFor: async () => [] }));

// The middle day has no dinner: the dinner question is asked.
const SIGHTS: Array<[string, number, number]> = [
  ["Real Alcázar", 37.3831, -5.9902],
  ["Plaza de España", 37.3772, -5.9869],
  ["Seville Cathedral", 37.3858, -5.9931],
];
const plan = () => ({
  destination: { name: "Seville", country: "Spain" },
  days: SIGHTS.map(([name, lat, lng], i) => ({
    day_number: i + 1,
    date: `2026-11-${27 + i}`,
    theme: name,
    activities: [{ name, type: "landmark", start_time: "10:00", duration_minutes: 120, description: "", location: "Seville", coordinates: { lat, lng } }],
  })),
});
vi.mock("@/lib/gemini", () => ({ generateItinerary: async () => plan() }));
vi.mock("@/lib/ai/multi-city", () => ({ validateLegs: () => {}, generateMultiCityItinerary: async () => plan() }));
const dinnerAsked = vi.fn();
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        if (question.startsWith("Name one real restaurant for dinner")) {
          dinnerAsked();
          await slow();
        }
        return { response: { text: () => JSON.stringify({ places: [] }), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } };
      },
    }),
  },
}));

const { POST } = await import("./route");

const steps = async () => {
  const res = await POST(
    new NextRequest("https://monkeytravel.app/api/ai/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Seville, Spain", startDate: "2026-11-27", endDate: "2026-11-29", vibes: ["cultural"] }),
    })
  );
  expect(res.status).toBe(200);
  return logged.find((row) => row.status === 200)?.metadata?.steps_ms as Record<string, number>;
};

beforeEach(() => {
  logged.length = 0;
  dinnerAsked.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the times of a plan's steps, on the JSON route", () => {
  it("notes each step done in turn, and each question asked together as its answer comes", async () => {
    const ms = await steps();
    const inTurn = ["model", "must_dos", "names", "closing_days", "lunches", "currency"];
    expect(Object.keys(ms).slice(0, inTurn.length)).toEqual(inTurn);
    // The questions asked together, in the order their answers came; then the photos and the last prices.
    expect(Object.keys(ms).slice(inTurn.length, -2).sort()).toEqual(["dinners", "gaps", "repeats", "sights"]);
    expect(Object.keys(ms).slice(-2)).toEqual(["photos", "currency_last"]);
    const times = Object.values(ms);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("shows which question the plan waited on, and the wait for the photos", async () => {
    const ms = await steps();
    expect(dinnerAsked).toHaveBeenCalled();
    expect(ms.dinners - ms.currency).toBeGreaterThanOrEqual(SLOW_MS - 5);
    // The other questions had their answers before the dinner one.
    expect(Math.max(ms.repeats, ms.sights, ms.gaps)).toBeLessThan(ms.dinners);
    expect(ms.photos - ms.dinners).toBeGreaterThanOrEqual(SLOW_MS - 5);
  });
});
