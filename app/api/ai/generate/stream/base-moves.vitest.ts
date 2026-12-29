// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A country planned as one place goes out with a ride on the morning its base moves (lib/ai/base-moves.ts), the towns
 * and the way from one question asked with the plan's others, and the log counts them.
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

const stop = (start_time: string, name: string, type: string, lat: number, lng: number, location: string, duration_minutes = 60) => ({
  name,
  type,
  start_time,
  duration_minutes,
  description: "",
  location,
  coordinates: { lat, lng },
});
const dayIn = (n: number, lat: number, lng: number, location: string) => [
  stop("09:30", `Sight ${n}`, "landmark", lat, lng, location),
  stop("12:30", `Lunch ${n}`, "restaurant", lat + 0.002, lng, location),
  stop("15:00", `Walk ${n}`, "attraction", lat, lng + 0.002, location),
  stop("19:00", `Dinner ${n}`, "restaurant", lat - 0.002, lng, location, 90),
];
// Three days in Istanbul, then two in Cappadocia; or all five in Istanbul.
let moves = true;
const plan = () => ({
  destination: { name: "Turkey", country: "Turkey" },
  days: [1, 2, 3, 4, 5].map((n) => ({
    day_number: n,
    date: `2027-02-0${n}`,
    theme: "t",
    activities: moves && n > 3 ? dayIn(n, 38.64 + n / 1000, 34.83, "Goreme") : dayIn(n, 41.005 + n / 1000, 28.977, "Fatih"),
  })),
});
const questions: string[] = [];
const answered = { hops: [{ n: 1, from: "Istanbul", to: "Göreme", mode: "flight", minutes: 80 }] };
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
      generateContent: async (question: unknown) => {
        const move = String(question).includes("stays in one area, then in another");
        if (move) questions.push(String(question));
        return { response: { text: () => JSON.stringify(move ? answered : { places: [] }), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } };
      },
    }),
  },
}));

const { POST } = await import("./route");

const complete = async (extra: Record<string, unknown> = {}) => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Turkey", startDate: "2027-02-01", endDate: "2027-02-05", vibes: ["cultural"], ...extra }),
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
  questions.length = 0;
  moves = true;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("a country planned as one place", () => {
  it("goes out with the ride on the morning its base moves, and the log counts it", async () => {
    const days = await complete();
    const rides = days.map((d) => d.activities.filter((a) => a.type === "transport").map((a) => a.name));
    expect(rides).toEqual([[], [], [], ["Flight to Göreme"], []]);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain("Answer train, flight, bus, car or ferry for each.");
    expect((await loggedRow()).base_moves).toEqual({ found: 1, added: 1, answered: 1 });
  });

  it("is asked for by car when they said they drive", async () => {
    await complete({ requirements: "We are renting a car for the whole trip." });
    expect(questions[0]).toContain("They travel by car");
  });

  it("asks and logs nothing when the base stays", async () => {
    moves = false;
    await complete();
    expect(questions).toEqual([]);
    expect(await loggedRow()).not.toHaveProperty("base_moves");
  });
});
