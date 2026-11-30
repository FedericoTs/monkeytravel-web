// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The plan_engine draw on the stream route (lib/ai/plan-engine.ts): a long trip whose planner asked for it gets its
 * days from facts (lib/ai/write-from-facts.ts); the plan says so, its log row says so, and it stays out of the shared
 * cache, which would hand it to travellers in the other arm. Anything else, or the server's switch off, is today's.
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
      ...(by === "facts"
        ? {
            meals: { listed: 12, stand_in: 2, lost: 1, unplaced: 1 },
            places: { listed: 14, placed: 11, no_facts: 1, shut: 1, no_room: 1, spares: 2, thin: 1 },
          }
        : {}),
    };
  };
vi.mock("@/lib/ai/plan-in-parts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/plan-in-parts")>()),
  writeInParts: (...args: [unknown, number]) => writer("parts")(...args),
}));
vi.mock("@/lib/ai/write-from-facts", () => ({ writeFromFacts: (...args: [unknown, number]) => writer("facts")(...args) }));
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

describe("the plan_engine draw on the stream route", () => {
  it("writes a long trip from facts when the planner asked, says so on the plan and its log row, and caches none of it", async () => {
    const { itinerary, row } = await plan({ engine: "facts" });
    expect(writers).toEqual(["facts"]);
    expect(itinerary?.engine).toBe("facts");
    expect(row.status).toBe(200);
    expect(row.metadata).toMatchObject({ engine: "facts", parts: 2 });
    // What became of the outline's meals and places, for the draw's read.
    expect(row.metadata?.facts_meals).toEqual({ listed: 12, stand_in: 2, lost: 1, unplaced: 1 });
    expect(row.metadata?.facts_places).toEqual({ listed: 14, placed: 11, no_facts: 1, shut: 1, no_room: 1, spares: 2, thin: 1 });
    await new Promise((r) => setTimeout(r, 10));
    expect(cached).toHaveLength(0);
  });

  it("writes it in parts as today when nothing, or anything else, is asked, and caches it", async () => {
    for (const engine of [undefined, "parts", "rockets"]) {
      writers.length = 0;
      logged.length = 0;
      const { itinerary, row } = await plan(engine ? { engine } : {});
      expect(writers).toEqual(["parts"]);
      expect(itinerary).not.toHaveProperty("engine");
      expect(row.metadata).not.toHaveProperty("engine");
      expect(row.metadata).not.toHaveProperty("facts_meals");
      expect(row.metadata).not.toHaveProperty("facts_places");
    }
    await vi.waitFor(() => expect(cached.length).toBeGreaterThan(0));
  });

  it("writes it as today when the server's switch is off, whatever the planner asked", async () => {
    vi.stubEnv("PLAN_ENGINE", "off");
    const { itinerary, row } = await plan({ engine: "facts" });
    expect(writers).toEqual(["parts"]);
    expect(itinerary).not.toHaveProperty("engine");
    expect(row.metadata).not.toHaveProperty("engine");
  });

  it("writes a short trip in one pass, the ask notwithstanding", async () => {
    const { itinerary } = await plan({ engine: "facts", endDate: "2027-04-05" });
    expect(writers).toEqual(["one pass"]);
    expect(itinerary).not.toHaveProperty("engine");
  });
});
