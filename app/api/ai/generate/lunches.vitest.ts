// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The JSON route (trips through several cities, plans around fixed
 * commitments) gives a full day left without lunch one too, as the stream
 * does: a restaurant a short walk from the visit before it, the day's later
 * stops moved on to make room, and the log says so.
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
// A test can keep the first day out to dinner: a full day, when the trip gives no time for arriving.
let firstDayDinner = false;
const plan = () => ({
  destination: { name: "Kyoto", country: "Japan" },
  days: [
    [stop("09:00", "Kinkaku-ji", "attraction"), ...(firstDayDinner ? [stop("19:00", "Gion Karyo", "restaurant")] : [])],
    [
      stop("10:00", "Fushimi Inari", "attraction", 34.9671, 135.7727),
      stop("13:30", "Kiyomizu-dera", "attraction", 34.9949, 135.785),
      stop("19:00", "Pontocho Robin", "restaurant"),
    ],
    [stop("09:00", "Nijo Castle", "landmark")],
  ].map((activities, i) => ({ day_number: i + 1, date: `2027-04-0${5 + i}`, theme: "t", activities })),
});
vi.mock("@/lib/gemini", () => ({ generateItinerary: async () => plan() }));
vi.mock("@/lib/ai/multi-city", () => ({ validateLegs: () => {}, generateMultiCityItinerary: async () => plan() }));
const lunchQuestions: string[] = [];
// Where the lunch answered is: by the shrine, unless a test moves it.
const BY_THE_SHRINE = { lat: 34.9677, lng: 135.7716 };
let lunchAt = BY_THE_SHRINE;
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        const lunch = question.startsWith("Name one real restaurant for lunch");
        if (lunch) lunchQuestions.push(question);
        const answer = lunch
          ? { lunches: [{ n: 1, name: "Inari Sushi Koji", description: "Inari sushi by the shrine.", location: "Fushimi", coordinates: lunchAt }] }
          : { places: [] };
        return { response: { text: () => JSON.stringify(answer), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } };
      },
    }),
  },
}));

const { POST } = await import("./route");

beforeEach(() => {
  logged.length = 0;
  lunchQuestions.length = 0;
  lunchAt = BY_THE_SHRINE;
  firstDayDinner = false;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the JSON route", () => {
  it("asks the first day's lunch too when it is a full day and the trip gives no arriving time, and not when it does", async () => {
    firstDayDinner = true;
    const ask = async (extra: Record<string, unknown>) =>
      POST(
        new NextRequest("https://monkeytravel.app/api/ai/generate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ destination: "Kyoto & Osaka", startDate: "2027-04-05", endDate: "2027-04-07", vibes: ["cultural"], destinations: [{ city: "Kyoto", nights: 2 }, { city: "Osaka", nights: 1 }], ...extra }),
        })
      );
    expect((await ask({})).status).toBe(200);
    expect(lunchQuestions[0]).toContain("2027-04-05: lunch at 12:00, after Kinkaku-ji");
    lunchQuestions.length = 0;
    const arriving = await ask({ arrival: "morning" });
    expect(arriving.status).toBe(200);
    expect(lunchQuestions.join("\n")).not.toContain("after Kinkaku-ji");
    // Free from 11:00 after a morning arrival: the plan's 09:00 visit waits for them, and the log says so.
    const body = await arriving.json();
    const firstDay = (body.data?.itinerary ?? body.itinerary ?? body.data).days[0].activities as Array<{ start_time: string; name: string }>;
    expect(firstDay.map((a) => `${a.start_time} ${a.name}`)).toEqual(["11:00 Kinkaku-ji", "19:00 Gion Karyo"]);
    expect(logged.filter((row) => row.status === 200).at(-1)?.metadata?.travel_days).toEqual({
      arrival: "morning",
      early: 1,
      late: 0,
      held: { moved: 1, shortened: 0, left: 0 },
    });
  });

  it("gives a full day without lunch one, after the visit before it, and says so in the log", async () => {
    const legs = { destinations: [{ city: "Kyoto", nights: 2 }, { city: "Osaka", nights: 1 }] };
    const res = await POST(
      new NextRequest("https://monkeytravel.app/api/ai/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ destination: "Kyoto & Osaka", startDate: "2027-04-05", endDate: "2027-04-07", vibes: ["cultural"], ...legs }),
      })
    );
    expect(res.status).toBe(200);
    const days = (await res.json()).itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>;
    expect(days[1].activities.map((a) => `${a.start_time} ${a.name}`)).toEqual([
      "10:00 Fushimi Inari",
      "12:00 Inari Sushi Koji",
      "13:30 Kiyomizu-dera",
      "19:00 Pontocho Robin",
    ]);
    expect(lunchQuestions).toHaveLength(2);
    // The plan's own places to eat are named, so the answer isn't one of them.
    expect(lunchQuestions[0]).toContain("None the plan already has: Pontocho Robin.");
    expect(logged.find((row) => row.status === 200)?.metadata?.lunches).toEqual({ missing: 1, added: 1 });
  });

  it("logs why a day is still without lunch: here the answer is in Osaka, far from the shrine", async () => {
    lunchAt = { lat: 34.6687, lng: 135.5013 };
    const legs = { destinations: [{ city: "Kyoto", nights: 2 }, { city: "Osaka", nights: 1 }] };
    const res = await POST(
      new NextRequest("https://monkeytravel.app/api/ai/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ destination: "Kyoto & Osaka", startDate: "2027-04-05", endDate: "2027-04-07", vibes: ["cultural"], ...legs }),
      })
    );
    expect(res.status).toBe(200);
    const days = (await res.json()).itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>;
    expect(days[1].activities.map((a) => `${a.start_time} ${a.name}`)).toEqual(["10:00 Fushimi Inari", "13:30 Kiyomizu-dera", "19:00 Pontocho Robin"]);
    expect(logged.find((row) => row.status === 200)?.metadata?.lunches).toEqual({ missing: 1, added: 0, left: { far: 1 } });
  });
});
