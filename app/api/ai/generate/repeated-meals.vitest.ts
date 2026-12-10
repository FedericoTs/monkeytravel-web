// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The JSON route (trips through several cities, plans around fixed
 * commitments) gives a restaurant named again on a later day another, as the
 * stream does: a real restaurant near the stop before it, at the same time.
 * And a meal priced past the trip's budget, in the same question.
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

// Kyoto, three days with dinner every evening: Gion Karyo on the first and again on the third, and Kitcho Arashiyama
// on the second at the price a test gives it (none unless it does).
const stop = (start_time: string, name: string, type: string, lat = 35.0, lng = 135.77) => ({
  name,
  type,
  start_time,
  duration_minutes: 90,
  description: "",
  location: "Kyoto",
  coordinates: { lat, lng },
});
let kitchoUsd: number | undefined;
// What the answer for the meal priced past the budget costs a person, in dollars: under the ceiling unless a test says.
let inariUsd = 18;
// A trip written in parts can price a city in its own currency: yen here, 150 to the dollar.
let kitchoCurrency = "USD";
vi.mock("@/lib/locale/currency", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/locale/currency")>()),
  getExchangeRates: async () => ({ base: "USD", rates: { JPY: 150 }, timestamp: Date.now() }),
}));
const plan = () => ({
  destination: { name: "Kyoto", country: "Japan" },
  days: [
    [stop("09:00", "Kinkaku-ji", "attraction"), stop("19:00", "Gion Karyo", "restaurant")],
    [
      stop("09:00", "Fushimi Inari", "attraction"),
      { ...stop("19:00", "Kitcho Arashiyama", "restaurant"), ...(kitchoUsd ? { estimated_cost: { amount: kitchoUsd, currency: kitchoCurrency } } : {}) },
    ],
    [stop("09:00", "Nijo Castle", "landmark"), stop("17:00", "Pontocho Alley", "attraction", 35.0045, 135.7708), stop("19:00", "Gion Karyo", "restaurant")],
  ].map((activities, i) => ({ day_number: i + 1, date: `2027-04-0${5 + i}`, theme: "t", activities })),
});
vi.mock("@/lib/gemini", () => ({ generateItinerary: async () => plan() }));
vi.mock("@/lib/ai/multi-city", () => ({ validateLegs: () => {}, generateMultiCityItinerary: async () => plan() }));
// The repeat question names a restaurant near Pontocho Alley first, then one near Fushimi Inari.
const repeatQuestions: string[] = [];
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        const repeat = question.includes("Name three other real restaurants for each of these meals, best first");
        if (repeat) repeatQuestions.push(question);
        const answer = repeat
          ? {
              replacements: [
                { n: 1, name: "Pontocho Kappa", description: "Kushikatsu by the river.", location: "Pontocho", coordinates: { lat: 35.0049, lng: 135.7712 } },
                { n: 2, name: "Inari Sushi Koji", description: "Inari sushi by the shrine.", location: "Fushimi", coordinates: { lat: 34.9688, lng: 135.7722 }, cost_per_person_usd: inariUsd },
              ],
            }
          : { places: [] };
        return { response: { text: () => JSON.stringify(answer), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } };
      },
    }),
  },
}));

const { POST } = await import("./route");

beforeEach(() => {
  logged.length = 0;
  repeatQuestions.length = 0;
  kitchoUsd = undefined;
  kitchoCurrency = "USD";
  inariUsd = 18;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const legs = { destinations: [{ city: "Kyoto", nights: 2 }, { city: "Osaka", nights: 1 }] };
const planned = async (extra: Record<string, unknown> = {}) => {
  const res = await POST(
    new NextRequest("https://monkeytravel.app/api/ai/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Kyoto & Osaka", startDate: "2027-04-05", endDate: "2027-04-07", vibes: ["cultural"], ...legs, ...extra }),
    })
  );
  expect(res.status).toBe(200);
  const days = (await res.json()).itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>;
  return days.map((d) => d.activities.map((a) => `${a.start_time} ${a.name}`));
};
const loggedRow = () => logged.find((row) => row.status === 200)?.metadata ?? {};

describe("the JSON route", () => {
  it("gives a restaurant named again on a later day another, at its time", async () => {
    const days = await planned();
    expect(days[2]).toEqual(["09:00 Nijo Castle", "17:00 Pontocho Alley", "19:00 Pontocho Kappa"]);
    expect(days[0]).toContain("19:00 Gion Karyo");
    // The log says how many repeats it found and how many got another place, as the stream says it.
    expect(loggedRow().repeated_restaurants).toEqual({ found: 1, replaced: 1, left: {} });
    expect(loggedRow()).not.toHaveProperty("over_budget_meals");
  });

  it("gives a meal priced past the trip's budget one of the budget near the same place, in the same question", async () => {
    kitchoUsd = 450;
    const days = await planned({ budgetTier: "balanced" });
    expect(days[1]).toEqual(["09:00 Fushimi Inari", "19:00 Inari Sushi Koji"]);
    expect(days[2]).toContain("19:00 Pontocho Kappa");
    // Asked twice at once (ASKS in lib/ai/in-parts.ts).
    expect(repeatQuestions).toHaveLength(2);
    expect(repeatQuestions[1]).toBe(repeatQuestions[0]);
    expect(repeatQuestions[0]).toContain("instead of Gion Karyo, named on another day too");
    expect(repeatQuestions[0]).toContain("near Fushimi Inari (35.00000, 135.77000), instead of Kitcho Arashiyama, priced past this trip's budget");
    expect(loggedRow().repeated_restaurants).toEqual({ found: 1, replaced: 1, left: {} });
    expect(loggedRow().over_budget_meals).toEqual({ found: 1, replaced: 1, left: {} });
  });

  it("keeps it when the traveller asked for fine dining, named the place, or it is the special trip's evening", async () => {
    kitchoUsd = 450;
    for (const extra of [
      { requirements: "One Michelin dinner, please" },
      { mustDos: ["Kitcho Arashiyama"] },
      { tripIntent: "couple", occasion: "anniversary", occasionDate: "2027-04-06" },
    ]) {
      logged.length = 0;
      repeatQuestions.length = 0;
      const days = await planned({ budgetTier: "balanced", ...extra });
      expect(days[1]).toContain("19:00 Kitcho Arashiyama");
      expect(repeatQuestions.join("\n")).not.toContain("instead of Kitcho Arashiyama");
      expect(loggedRow()).not.toHaveProperty("over_budget_meals");
    }
  });

  it("keeps it when the answer costs as much, and the log says why apart from the repeats", async () => {
    kitchoUsd = 450;
    inariUsd = 140;
    const days = await planned({ budgetTier: "balanced" });
    expect(days[1]).toContain("19:00 Kitcho Arashiyama");
    expect(days[2]).toContain("19:00 Pontocho Kappa");
    expect(loggedRow().repeated_restaurants).toEqual({ found: 1, replaced: 1, left: {} });
    expect(loggedRow().over_budget_meals).toEqual({ found: 1, replaced: 0, left: { pricey: 1 } });
  });

  it("keeps it on a premium trip", async () => {
    kitchoUsd = 450;
    expect((await planned({ budgetTier: "premium" }))[1]).toContain("19:00 Kitcho Arashiyama");
  });

  it("reads it in dollars when the plan priced it in the local currency", async () => {
    kitchoUsd = 67500;
    kitchoCurrency = "JPY";
    expect((await planned({ budgetTier: "balanced" }))[1]).toEqual(["09:00 Fushimi Inari", "19:00 Inari Sushi Koji"]);
    expect(loggedRow().over_budget_meals).toEqual({ found: 1, replaced: 1, left: {} });
  });
});
