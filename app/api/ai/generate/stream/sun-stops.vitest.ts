// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { sunTimes } from "@/lib/sky/sun";

/**
 * A plan whose viewpoint is written for the sunset but timed an hour after it goes out with the viewpoint at the
 * sunset, the rest of its day as it was. The log says how many such stops there were and how many moved.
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
  loadUserContext: async () => ({ profilePreferences: {}, userLanguage: "es" }),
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

const ROME = { lat: 41.8986, lng: 12.4769 };
const GIANICOLO = { lat: 41.8919, lng: 12.4613 };
const stop = (start_time: string, name: string, type: string, duration_minutes: number, coordinates = ROME, description = "") => ({
  name,
  type,
  start_time,
  duration_minutes,
  description,
  location: "Roma",
  coordinates,
});
const SUNSET_WORDS = "Mirador sobre los tejados de Roma, ideal para contemplar la puesta de sol.";
// Rome, Sunday 6 December 2026: a viewpoint written for the winter sunset, an hour after it.
const rome = (viewpointAt: string) => ({
  destination: { name: "Roma", country: "Italia" },
  days: [
    {
      day_number: 1,
      date: "2026-12-06",
      theme: "t",
      activities: [
        stop("10:00", "Pantheon", "landmark", 120),
        stop("12:30", "Piazza Navona", "landmark", 60),
        stop("13:45", "Trattoria del Centro", "restaurant", 90),
        stop(viewpointAt, "Colina del Gianicolo", "attraction", 60, GIANICOLO, SUNSET_WORDS),
        stop("20:00", "Osteria di Trastevere", "restaurant", 120),
      ],
    },
  ],
});
let viewpointAt = "17:30";
vi.mock("@/lib/gemini", () => ({
  generateItineraryStream: async function* () {
    const text = JSON.stringify(rome(viewpointAt));
    yield { text, done: false };
    yield { text: "", done: true, fullText: text, latencyMs: 1 };
  },
}));
vi.mock("@/lib/ai/itinerary-text", () => ({ parseStreamedItinerary: (text: string) => JSON.parse(text) }));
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

const complete = async () => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Roma, Italia", startDate: "2026-12-06", endDate: "2026-12-06", vibes: ["romantic"], budgetTier: "balanced" }),
    })
  );
  const events = (await res.text()).split("\n\n").filter(Boolean);
  expect(events[events.length - 1].startsWith("event: complete")).toBe(true);
  const done = JSON.parse(events[events.length - 1].split("\ndata: ")[1]);
  return (done.itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>).map((d) => d.activities.map((a) => `${a.start_time} ${a.name}`));
};
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const sunset = sunTimes("2026-12-06", GIANICOLO.lat, GIANICOLO.lng, "Europe/Rome").sunset as number;

beforeEach(() => {
  logged.length = 0;
  viewpointAt = "17:30";
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("a stop written for the sunset", () => {
  it("goes out at the sunset, the rest of its day as it was, and the log says so", async () => {
    const days = await complete();
    expect(days[0]).toEqual([
      "10:00 Pantheon",
      "12:30 Piazza Navona",
      "13:45 Trattoria del Centro",
      `${clock(Math.round((sunset - 45) / 5) * 5)} Colina del Gianicolo`,
      "20:00 Osteria di Trastevere",
    ]);
    await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
    expect(logged.find((row) => row.status === 200)?.metadata?.sun_stops).toEqual({ found: 1, on_time: 0, moved: 1 });
  });

  it("stays where the plan had it when the sun already sets in it, and is counted as on time", async () => {
    viewpointAt = clock(sunset - 40);
    const days = await complete();
    expect(days[0][3]).toBe(`${viewpointAt} Colina del Gianicolo`);
    await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
    expect(logged.find((row) => row.status === 200)?.metadata?.sun_stops).toEqual({ found: 1, on_time: 1, moved: 0 });
  });
});
