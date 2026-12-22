// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * How the stream route writes a trip: a long one from an outline, in parts (lib/ai/plan-in-parts.ts), kept in the
 * shared cache; a short one in one pass. A page still open from before may ask for another way: it changes nothing.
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
const cached: unknown[] = [];
vi.mock("@/lib/ai/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/cache")>()),
  getCachedItinerary: async () => null,
  cacheItinerary: async (...args: unknown[]) => void cached.push(args),
}));
vi.mock("@/lib/api/rate-limit", () => ({
  createRateLimiter: () => ({ check: async () => ({ allowed: true, remaining: 1 }) }),
}));
vi.mock("@/lib/images/activity", () => ({ fetchActivityImages: async () => {} }));
vi.mock("@/lib/trips/request-validation", () => ({ validateTripParams: () => ({ valid: true }) }));
vi.mock("@/lib/ai/known-places", () => ({ knownPlacesFor: async () => [], knownPlacesUsed: () => 0 }));

const days = (n: number, by: string) =>
  Array.from({ length: n }, (_, i) => ({
    day_number: i + 1,
    date: `2027-04-${String(5 + i).padStart(2, "0")}`,
    theme: by,
    activities: [{ name: `${by} sight ${i + 1}`, type: "attraction", start_time: "10:00", duration_minutes: 90, description: "", location: "Kyoto", coordinates: { lat: 35.0, lng: 135.77 } }],
  }));
const writers: string[] = [];
const writer = (by: string) =>
  async function* (_params: unknown, total: number) {
    writers.push(by);
    const all = days(total, by);
    for (const day of all) yield { type: "day" as const, day };
    yield {
      type: "done" as const,
      itinerary: { destination: { name: "Kyoto", country: "Japan", description: "", best_for: [], weather_note: "" }, days: all, trip_summary: { total_estimated_cost: 0, currency: "JPY", highlights: [], packing_suggestions: [] } },
      costUsd: 0.01,
      parts: 2,
      retries: 0,
    };
  };
vi.mock("@/lib/ai/plan-in-parts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/plan-in-parts")>()),
  writeInParts: (...args: [unknown, number]) => writer("parts")(...args),
}));
vi.mock("@/lib/ai/trip-outline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/trip-outline")>()),
  generateTripOutline: async (_p: unknown, total: number) => ({ days: Array.from({ length: total }, (_, i) => ({ day_number: i + 1, theme: "t", area: "a", places: [] })), costUsd: 0 }),
}));
vi.mock("@/lib/gemini", () => ({
  generateItineraryStream: async function* () {
    const text = JSON.stringify({ destination: { name: "Kyoto", country: "Japan" }, days: days(1, "one pass") });
    writers.push("one pass");
    yield { text, done: false };
    yield { text: "", done: true, fullText: text, latencyMs: 1 };
  },
}));
vi.mock("@/lib/ai/itinerary-text", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/itinerary-text")>()),
  parseStreamedItinerary: (text: string) => JSON.parse(text),
}));

const { POST } = await import("./route");

/** A plan asked for; the `complete` event's plan and the log row. */
const plan = async (body: Record<string, unknown>) => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Kyoto, Japan", startDate: "2027-04-05", endDate: "2027-04-12", vibes: ["cultural"], budgetTier: "budget", ...body }),
    }),
  );
  const text = await res.text();
  await vi.waitFor(() => expect(logged.length).toBeGreaterThan(0));
  const complete = text.split("\n\n").find((block) => block.includes("event: complete"));
  const data = JSON.parse(complete?.split("data: ")[1] ?? "{}") as { itinerary?: { engine?: string } };
  return { itinerary: data.itinerary, row: logged[logged.length - 1] };
};

beforeEach(() => {
  logged.length = 0;
  cached.length = 0;
  writers.length = 0;
  vi.unstubAllEnvs();
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("how the stream route writes a trip", () => {
  it("writes a long trip in parts, whatever way is asked, and caches it", async () => {
    for (const engine of [undefined, "facts"]) {
      writers.length = 0;
      logged.length = 0;
      cached.length = 0;
      const { itinerary, row } = await plan(engine ? { engine } : {});
      expect(writers).toEqual(["parts"]);
      expect(itinerary).not.toHaveProperty("engine");
      expect(row.status).toBe(200);
      expect(row.metadata).toMatchObject({ parts: 2 });
      expect(row.metadata).not.toHaveProperty("engine");
      await vi.waitFor(() => expect(cached.length).toBeGreaterThan(0));
    }
  });

  it("writes a short trip in one pass", async () => {
    const { row } = await plan({ endDate: "2027-04-05" });
    expect(writers).toEqual(["one pass"]);
    expect(row.metadata).not.toHaveProperty("parts");
  });
});
