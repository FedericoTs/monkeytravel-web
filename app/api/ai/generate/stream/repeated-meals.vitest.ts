// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A plan that names the same restaurant on two days goes out with another on
 * the later day: a real restaurant near the stop before it, at the same time.
 * So does a meal priced past the trip's budget, in the same question. The log
 * says how many of each there were and how many were replaced.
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
// Days written from facts price each place in its own currency: yen here, 150 to the dollar.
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
vi.mock("@/lib/gemini", () => ({
  generateItineraryStream: async function* () {
    const text = JSON.stringify(plan());
    yield { text, done: false };
    yield { text: "", done: true, fullText: text, latencyMs: 1 };
  },
}));
vi.mock("@/lib/ai/itinerary-text", () => ({ parseStreamedItinerary: (text: string) => JSON.parse(text) }));
// The closing-day question finds nothing shut; the repeat question names a restaurant near Pontocho Alley first,
// then one near Fushimi Inari.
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
                { n: 1, name: "Pontocho Kappa", description: "Kushikatsu by the river.", location: "Pontocho", coordinates: { lat: 35.0049, lng: 135.7712 }, cost_per_person_usd: 35 },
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

const complete = async (extra: Record<string, unknown> = {}) => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Kyoto, Japan", startDate: "2027-04-05", endDate: "2027-04-07", vibes: ["cultural"], ...extra }),
    })
  );
  const events = (await res.text()).split("\n\n").filter(Boolean);
  expect(events[events.length - 1].startsWith("event: complete")).toBe(true);
  const done = JSON.parse(events[events.length - 1].split("\ndata: ")[1]);
  return (done.itinerary.days as Array<{ activities: Array<{ name: string; start_time: string }> }>).map((d) =>
    d.activities.map((a) => `${a.start_time} ${a.name}`)
  );
};

beforeEach(() => {
  logged.length = 0;
  repeatQuestions.length = 0;
  kitchoUsd = undefined;
  kitchoCurrency = "USD";
  inariUsd = 18;
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const loggedRow = async () => {
  await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
  return logged.find((row) => row.status === 200)?.metadata ?? {};
};

describe("a plan that names the same restaurant on two days", () => {
  it("goes out with another restaurant on the later day, and says so in the log", async () => {
    const days = await complete();
    expect(days[2]).toEqual(["09:00 Nijo Castle", "17:00 Pontocho Alley", "19:00 Pontocho Kappa"]);
    expect(days[0]).toContain("19:00 Gion Karyo");
    // Asked twice at once (ASKS in lib/ai/in-parts.ts).
    expect(repeatQuestions).toHaveLength(2);
    expect(repeatQuestions[1]).toBe(repeatQuestions[0]);
    expect(repeatQuestions[0]).toMatch(/^This trip names the same restaurant on two days/);
    expect(repeatQuestions[0]).toContain("1. Kyoto, Japan, 2027-04-07 at 19:00, near Pontocho Alley (35.00450, 135.77080), instead of Gion Karyo");
    const row = await loggedRow();
    expect(row.repeated_restaurants).toEqual({ found: 1, replaced: 1, left: {} });
    expect(row).not.toHaveProperty("over_budget_meals");
  });
});

describe("a meal priced past the trip's budget", () => {
  it("goes out with a restaurant of the budget near the same place, in the same question, and the log counts each kind", async () => {
    kitchoUsd = 450;
    const days = await complete({ budgetTier: "balanced" });
    expect(days[1]).toEqual(["09:00 Fushimi Inari", "19:00 Inari Sushi Koji"]);
    expect(days[2]).toEqual(["09:00 Nijo Castle", "17:00 Pontocho Alley", "19:00 Pontocho Kappa"]);
    expect(repeatQuestions).toHaveLength(2);
    expect(repeatQuestions[1]).toBe(repeatQuestions[0]);
    expect(repeatQuestions[0]).toContain("1. Kyoto, Japan, 2027-04-07 at 19:00, near Pontocho Alley (35.00450, 135.77080), instead of Gion Karyo, named on another day too");
    expect(repeatQuestions[0]).toContain("2. Kyoto, Japan, 2027-04-06 at 19:00, near Fushimi Inari (35.00000, 135.77000), instead of Kitcho Arashiyama, priced past this trip's budget");
    const row = await loggedRow();
    expect(row.repeated_restaurants).toEqual({ found: 1, replaced: 1, left: {} });
    expect(row.over_budget_meals).toEqual({ found: 1, replaced: 1, left: {} });
  });

  it("stays when the traveller asked for fine dining, named the place, or it is the special trip's evening", async () => {
    kitchoUsd = 450;
    for (const extra of [
      { requirements: "One Michelin dinner, please" },
      { mustDos: ["Kitcho Arashiyama"] },
      { tripIntent: "couple", occasion: "anniversary", occasionDate: "2027-04-06" },
    ]) {
      logged.length = 0;
      repeatQuestions.length = 0;
      const days = await complete({ budgetTier: "balanced", ...extra });
      expect(days[1]).toContain("19:00 Kitcho Arashiyama");
      expect(repeatQuestions.join("\n")).not.toContain("instead of Kitcho Arashiyama");
      expect(await loggedRow()).not.toHaveProperty("over_budget_meals");
    }
  });

  it("stays when the answer costs as much, and the log says why apart from the repeats", async () => {
    kitchoUsd = 450;
    inariUsd = 140;
    const days = await complete({ budgetTier: "balanced" });
    expect(days[1]).toContain("19:00 Kitcho Arashiyama");
    expect(days[2]).toContain("19:00 Pontocho Kappa");
    const row = await loggedRow();
    expect(row.repeated_restaurants).toEqual({ found: 1, replaced: 1, left: {} });
    expect(row.over_budget_meals).toEqual({ found: 1, replaced: 0, left: { pricey: 1 } });
  });

  it("stays on a premium trip", async () => {
    kitchoUsd = 450;
    const days = await complete({ budgetTier: "premium" });
    expect(days[1]).toContain("19:00 Kitcho Arashiyama");
  });

  it("is read in dollars when the plan priced it in the local currency, as days written from facts do", async () => {
    kitchoUsd = 67500;
    kitchoCurrency = "JPY";
    const days = await complete({ budgetTier: "balanced" });
    expect(days[1]).toEqual(["09:00 Fushimi Inari", "19:00 Inari Sushi Koji"]);
    expect((await loggedRow()).over_budget_meals).toEqual({ found: 1, replaced: 1, left: {} });
  });
});
