// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A trip around fixed plans is written in stretches of free days, a path of
 * its own. Its log row says so (how many fixed plans, how many stretches), so
 * what the later steps find on this path can be read apart from other plans.
 */

vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
vi.stubEnv("KV_REST_API_URL", "");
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
const logged: Array<Record<string, unknown>> = [];
vi.mock("@/lib/api-gateway", () => ({
  checkApiAccess: async () => ({ allowed: true }),
  logApiCall: async (entry: { metadata?: Record<string, unknown> }) => {
    logged.push(entry.metadata ?? {});
  },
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

// Each stretch asked for comes back with one stop a day, named for its date.
vi.mock("@/lib/gemini", () => ({
  generateItinerary: async (p: { destination: string; startDate: string; endDate: string }) => ({
    destination: { name: p.destination, country: "Italy" },
    days: Array.from({ length: (Date.parse(p.endDate) - Date.parse(p.startDate)) / 864e5 + 1 }, (_, i) => {
      const date = new Date(Date.parse(p.startDate) + i * 864e5).toISOString().slice(0, 10);
      return {
        day_number: i + 1,
        date,
        theme: "t",
        activities: [{ name: `Walk of ${date}`, type: "attraction", time_slot: "morning", start_time: "10:00", duration_minutes: 90, description: "", location: "" }],
      };
    }),
  }),
}));

const { POST } = await import("./route");

const post = (body: Record<string, unknown>) =>
  POST(
    new NextRequest("https://monkeytravel.app/api/ai/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Trieste, Italy", startDate: "2027-05-10", endDate: "2027-05-14", vibes: ["cultural"], ...body }),
    })
  );

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  logged.length = 0;
});

describe("the JSON route's log of a trip around fixed plans", () => {
  it("says how many fixed plans it has and in how many stretches of free days it was written", async () => {
    // The wedding takes its day: the days before it are one stretch, the days after it another.
    const anchors = [
      { id: "wedding", date: "2027-05-12", type: "event", title: "Wedding" },
      { id: "dinner", date: "2027-05-13", type: "event", time_slot: "evening", title: "Dinner with the newlyweds" },
      { id: "brunch", date: "2027-05-14", type: "meetup", time_slot: "morning", title: "Brunch with the family" },
    ];
    const res = await post({ anchors });
    expect(res.status).toBe(200);
    expect(logged.at(-1)?.fixed_plans).toEqual({ count: 3, stretches: 2 });
  });

  it("counts one stretch when no fixed plan takes a whole day", async () => {
    const res = await post({ anchors: [{ id: "dinner", date: "2027-05-13", type: "event", time_slot: "evening", title: "Dinner" }] });
    expect(res.status).toBe(200);
    expect(logged.at(-1)?.fixed_plans).toEqual({ count: 1, stretches: 1 });
  });

  it("has no such line for a trip without fixed plans", async () => {
    const res = await post({});
    expect(res.status).toBe(200);
    expect(logged.at(-1)).not.toHaveProperty("fixed_plans");
  });
});
