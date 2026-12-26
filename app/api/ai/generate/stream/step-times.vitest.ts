// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The log row of a plan says when each step after the writing was done (steps_ms), so the steps that make a plan
 * wait can be read: here the dinner question and the photos take a while.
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
// Reading the traveller's settings takes a while, before the plan is written.
vi.mock("@/lib/ai/user-context", () => ({
  loadUserContext: async () => {
    await slow();
    return { profilePreferences: {}, userLanguage: "en" };
  },
}));
const logged: Array<{ status?: number; responseTimeMs?: number; metadata?: Record<string, unknown> }> = [];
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
const SLOW_MS = 40;
const slow = () => new Promise((resolve) => setTimeout(resolve, SLOW_MS));
vi.mock("@/lib/images/activity", () => ({ fetchActivityImages: async () => slow() }));
vi.mock("@/lib/trips/request-validation", () => ({ validateTripParams: () => ({ valid: true }) }));
vi.mock("@/lib/ai/known-places", () => ({ knownPlacesFor: async () => [], knownPlacesUsed: () => 0 }));

// The middle day has no dinner: the dinner question is asked.
const SIGHTS: Array<[string, number, number]> = [
  ["Real Alcázar", 37.3831, -5.9902],
  ["Plaza de España", 37.3772, -5.9869],
  ["Seville Cathedral", 37.3858, -5.9931],
];
const plan = () => ({
  destination: { name: "Seville", country: "Spain" },
  days: SIGHTS.map(([name, lat, lng], i) => ({
    day_number: i + 1,
    date: `2026-11-${27 + i}`,
    theme: name,
    activities: [{ name, type: "landmark", start_time: "10:00", duration_minutes: 120, description: "", location: "Seville", coordinates: { lat, lng } }],
  })),
});
vi.mock("@/lib/gemini", () => ({
  generateItineraryStream: async function* () {
    const text = JSON.stringify(plan());
    yield { text, done: false };
    yield { text: "", done: true, fullText: text, latencyMs: 1 };
  },
}));
vi.mock("@/lib/ai/itinerary-text", () => ({ parseStreamedItinerary: (text: string) => JSON.parse(text) }));
const dinnerAsked = vi.fn();
// With `shut`, the Real Alcázar is closed on every day of the trip, and an open place is asked for instead: slowly.
let shut = false;
const swapAsked = vi.fn();
const PILATOS = { name: "Casa de Pilatos", type: "museum", description: "A palace of tiles and patios.", location: "San Bartolomé", coordinates: { lat: 37.3904, lng: -5.9867 } };
const said = (value: unknown) => ({ response: { text: () => JSON.stringify(value), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } });
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        if (question.startsWith("Name one real restaurant for dinner")) {
          dinnerAsked();
          await slow();
        }
        const alcazar = /(\d+)\. Real Alcázar/.exec(question)?.[1];
        if (shut && alcazar && question.startsWith("On which days of the week")) {
          return said({ places: [{ n: Number(alcazar), closed: ["Friday", "Saturday", "Sunday"] }] });
        }
        if (question.startsWith("In this 3-day plan for")) {
          swapAsked();
          await slow();
          return said({ swaps: [{ n: 1, places: [PILATOS] }] });
        }
        return said({ places: [] });
      },
    }),
  },
}));

const { POST } = await import("./route");

const steps = async () => {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/generate/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Seville, Spain", startDate: "2026-11-27", endDate: "2026-11-29", vibes: ["cultural"] }),
    })
  );
  const events = (await res.text()).split("\n\n").filter(Boolean);
  expect(events[events.length - 1].startsWith("event: complete")).toBe(true);
  await vi.waitFor(() => expect(logged.find((row) => row.status === 200)).toBeTruthy());
  return logged.find((row) => row.status === 200)?.metadata?.steps_ms as Record<string, number>;
};

beforeEach(() => {
  logged.length = 0;
  dinnerAsked.mockClear();
  shut = false;
  swapAsked.mockClear();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("the times of a plan's steps, on the stream", () => {
  it("notes each step as the plan gets past it, in the order they come", async () => {
    const ms = await steps();
    expect(Object.keys(ms)).toEqual([
      "model",
      "must_dos",
      "names",
      "currency",
      "closing_days",
      "lunches",
      "dinners",
      "repeats",
      "sights",
      "gaps",
      "photos",
      "currency_last",
    ]);
    const times = Object.values(ms);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("counts from when the request came, on the clock of the row's whole wait", async () => {
    const ms = await steps();
    // The settings were read before the stream began: their time is in the first step's.
    expect(ms.model).toBeGreaterThanOrEqual(SLOW_MS - 5);
    const wait = logged.find((row) => row.status === 200)?.responseTimeMs as number;
    expect(Math.max(...Object.values(ms))).toBeLessThanOrEqual(wait);
  });

  it("shows the wait for a slow question and for the photos before their times", async () => {
    const ms = await steps();
    expect(dinnerAsked).toHaveBeenCalled();
    // The dinner question is asked once the prices are in dollars, and the plan waits for its answer.
    expect(ms.dinners - ms.currency).toBeGreaterThanOrEqual(SLOW_MS - 5);
    expect(ms.photos - ms.gaps).toBeGreaterThanOrEqual(SLOW_MS - 5);
  });

  it("shows when the question about a place shut on every date was asked, and the wait for its answer", async () => {
    shut = true;
    const ms = await steps();
    // Asked twice at once (lib/ai/closed-swaps.ts), once the plan's places were asked about and its days ordered.
    expect(swapAsked).toHaveBeenCalledTimes(2);
    expect(ms.swaps_asked).toBeGreaterThanOrEqual(ms.currency);
    expect(ms.swaps - ms.swaps_asked).toBeGreaterThanOrEqual(SLOW_MS - 5);
    expect(ms.closing_days).toBeGreaterThanOrEqual(ms.swaps);
    const closing = logged.find((row) => row.status === 200)?.metadata?.closing_days as { swapped?: number };
    expect(closing.swapped).toBe(1);
  });
});
