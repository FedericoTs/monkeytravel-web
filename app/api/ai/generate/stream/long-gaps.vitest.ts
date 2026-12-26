// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A plan whose full day holds fewer sights than its pace and three free hours before dinner goes out with a place
 * in them, near the stop before: asked beside the dinner question, put in once dinner has its hour. The log says how
 * many gaps there were and how many got a place.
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

const stop = (start_time: string, name: string, type: string, lat = 35.0, lng = 135.77) => ({
  name,
  type,
  start_time,
  duration_minutes: 90,
  description: "",
  location: "Kyoto",
  coordinates: { lat, lng },
});
// Kyoto, Monday 5 to Wednesday 7 April 2027: the Tuesday has two sights, and nothing from 15:30 to dinner at 19:00.
// Its Fushimi Inari is a second visit: the Monday went there first.
const kyoto = () => ({
  destination: { name: "Kyoto", country: "Japan" },
  days: [
    [stop("09:00", "Kinkaku-ji", "attraction"), stop("12:30", "Okonomiyaki Kiraku", "restaurant"), stop("15:00", "Fushimi Inari", "attraction"), stop("19:00", "Gion Karyo", "restaurant")],
    [stop("09:00", "Fushimi Inari", "attraction"), stop("12:00", "Vermillion Cafe", "cafe"), stop("14:00", "Gion", "attraction", 35.0037, 135.7788), stop("19:00", "Kikunoi", "restaurant", 35.0006, 135.7812)],
    [stop("09:00", "Nijo Castle", "landmark"), stop("12:30", "Honke Owariya", "restaurant")],
  ].map((activities, i) => ({ day_number: i + 1, date: `2027-04-0${5 + i}`, theme: "t", activities })),
});
vi.mock("@/lib/gemini", () => ({
  generateItineraryStream: async function* () {
    const text = JSON.stringify(kyoto());
    yield { text, done: false };
    yield { text: "", done: true, fullText: text, latencyMs: 1 };
  },
}));
vi.mock("@/lib/ai/itinerary-text", () => ({ parseStreamedItinerary: (text: string) => JSON.parse(text) }));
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

const complete = async (extra: Record<string, unknown> = {}) => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Kyoto, Japan", startDate: "2027-04-05", endDate: "2027-04-07", vibes: ["cultural"], budgetTier: "balanced", ...extra }),
    })
  );
  const events = (await res.text()).split("\n\n").filter(Boolean);
  expect(events[events.length - 1].startsWith("event: complete")).toBe(true);
  const done = JSON.parse(events[events.length - 1].split("\ndata: ")[1]);
  return (done.itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>).map((d) => d.activities.map((a) => `${a.start_time} ${a.name}`));
};

beforeEach(() => {
  logged.length = 0;
  gapQuestions.length = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("a plan with three free hours on a full day below its pace", () => {
  it("goes out with a place in them, after the stop before, and says so in the log", async () => {
    const days = await complete();
    expect(days[1]).toEqual(["09:00 Fushimi Inari", "12:00 Vermillion Cafe", "14:00 Gion", "16:00 Yasaka Shrine", "19:00 Kikunoi"]);
    // Asked twice at once (ASKS in lib/ai/in-parts.ts).
    expect(gapQuestions).toHaveLength(2);
    expect(gapQuestions[1]).toBe(gapQuestions[0]);
    expect(gapQuestions[0]).toMatch(/1\. Kyoto, Japan, Tuesday 2027-04-06, free from 15:30 to 19:00 \(the sun sets at 18:\d\d\), near Gion \(35\.00370, 135\.77880\)/);
    await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
    expect(logged.find((row) => row.status === 200)?.metadata?.long_gaps).toEqual({ found: 1, filled: 1, left: {} });
    // The Tuesday's Fushimi Inari, asked about twice: no answer named another place for it.
    expect(logged.find((row) => row.status === 200)?.metadata?.repeated_sights).toEqual({ found: 1, replaced: 0, left: { unanswered: 1 } });
  });

  it("leaves a relaxed trip's day of two sights as it is, and asks nothing", async () => {
    const days = await complete({ pace: "relaxed" });
    expect(days[1]).toEqual(["09:00 Fushimi Inari", "12:00 Vermillion Cafe", "14:00 Gion", "19:00 Kikunoi"]);
    expect(gapQuestions).toEqual([]);
    await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
    expect(logged.find((row) => row.status === 200)?.metadata).not.toHaveProperty("long_gaps");
  });
});
