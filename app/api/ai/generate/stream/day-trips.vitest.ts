// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A plan with a day trip far from the base goes out with a ride there and back on that day (lib/ai/day-trips.ts),
 * and the log says how many day trips had none and how many got one.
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
vi.mock("@/lib/ai/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/cache")>()),
  getCachedItinerary: async () => null,
  cacheItinerary: async () => {},
}));
vi.mock("@/lib/api/rate-limit", () => ({
  createRateLimiter: () => ({ check: async () => ({ allowed: true, remaining: 1 }) }),
}));
vi.mock("@/lib/images/activity", () => ({ fetchActivityImages: async () => {} }));
vi.mock("@/lib/trips/request-validation", () => ({ validateTripParams: () => ({ valid: true }) }));
vi.mock("@/lib/ai/known-places", () => ({ knownPlacesFor: async () => [], knownPlacesUsed: () => 0 }));

// Five days in Bangkok, each with its lunch and dinner; the third goes to the Maeklong railway market and back.
const stop = (start_time: string, name: string, type: string, lat: number, lng: number, location = "Bangkok", duration_minutes = 60) => ({
  name,
  type,
  start_time,
  duration_minutes,
  description: "",
  location,
  coordinates: { lat, lng },
});
const town = (n: number, lat: number, lng: number) => [
  stop("09:30", `Sight ${n}`, "landmark", lat, lng),
  stop("12:30", `Lunch ${n}`, "restaurant", lat + 0.002, lng),
  stop("15:00", `Walk ${n}`, "attraction", lat, lng + 0.002),
  stop("19:00", `Dinner ${n}`, "restaurant", lat - 0.002, lng, "Bangkok", 90),
];
let withTrip = true;
// The day out on the last day instead of the third (the outline puts days further out last).
let lastDayTrip = false;
const maeklong = () => [
  stop("09:30", "Maeklong Railway Market", "market", 13.4083, 100.0006, "Samut Songkhram"),
  stop("12:30", "Mae Klong Boat Noodle", "restaurant", 13.41, 99.999, "Samut Songkhram"),
  stop("19:00", "Err Urban Local Thai", "restaurant", 13.7445, 100.493, "Bangkok", 90),
];
const plan = () => ({
  destination: { name: "Bangkok", country: "Thailand" },
  days: [
    town(1, 13.7465, 100.4913),
    town(2, 13.7454, 100.5341),
    withTrip && !lastDayTrip ? maeklong() : town(3, 13.73, 100.54),
    town(4, 13.7307, 100.54),
    lastDayTrip ? maeklong() : town(5, 13.7999, 100.55),
  ].map((activities, i) => ({ day_number: i + 1, date: `2027-02-0${1 + i}`, theme: "t", activities })),
});
vi.mock("@/lib/gemini", () => ({
  generateItineraryStream: async function* () {
    const text = JSON.stringify(plan());
    yield { text, done: false };
    yield { text: "", done: true, fullText: text, latencyMs: 1 };
  },
}));
vi.mock("@/lib/ai/itinerary-text", () => ({ parseStreamedItinerary: (text: string) => JSON.parse(text) }));
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async () => ({ response: { text: () => JSON.stringify({ places: [] }), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } }),
    }),
  },
}));

const { POST } = await import("./route");

const complete = async (extra: Record<string, unknown> = {}) => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Bangkok, Thailand", startDate: "2027-02-01", endDate: "2027-02-05", vibes: ["cultural"], ...extra }),
    })
  );
  const events = (await res.text()).split("\n\n").filter(Boolean);
  expect(events[events.length - 1].startsWith("event: complete")).toBe(true);
  const done = JSON.parse(events[events.length - 1].split("\ndata: ")[1]);
  return done.itinerary.days as Array<{ activities: Array<{ name: string; type: string }> }>;
};
const loggedRow = async () => {
  await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
  return logged.find((row) => row.status === 200)?.metadata ?? {};
};

beforeEach(() => {
  logged.length = 0;
  withTrip = true;
  lastDayTrip = false;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("a plan with a day trip far from the base", () => {
  it("goes out with a ride there and back on that day, and the log counts it", async () => {
    const days = await complete();
    expect(days[2].activities.map((a) => a.name)).toEqual([
      "Transfer to Samut Songkhram",
      "Maeklong Railway Market",
      "Mae Klong Boat Noodle",
      "Transfer to Bangkok",
      "Err Urban Local Thai",
    ]);
    expect(days.filter((_, i) => i !== 2).every((d) => d.activities.every((a) => a.type !== "transport"))).toBe(true);
    expect((await loggedRow()).day_trips).toEqual({ found: 1, added: 1 });
  });

  it("on the last day too, unless they leave that day at a time they gave", async () => {
    lastDayTrip = true;
    const rides = (days: Array<{ activities: Array<{ type: string }> }>) => days[4].activities.filter((a) => a.type === "transport").length;
    expect(rides(await complete())).toBe(2);
    logged.length = 0;
    expect(rides(await complete({ departure: "evening" }))).toBe(0);
  });

  it("logs nothing of day trips when the plan has none", async () => {
    withTrip = false;
    await complete();
    expect(await loggedRow()).not.toHaveProperty("day_trips");
  });
});
