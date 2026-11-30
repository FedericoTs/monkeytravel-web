// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A fixed plan (a booked concert, a visit they arranged) is the traveller's
 * own. A trip around fixed plans comes out of the JSON route with each of
 * them as it was sent, through every step that runs once the plan is
 * written: the planned visit to a fixed plan's place is the repeat, a fixed
 * plan at a place shut for the trip stays, and its name stays as written.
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
vi.mock("@/lib/api-gateway", () => ({ checkApiAccess: async () => ({ allowed: true }), logApiCall: async () => {} }));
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

// The traveller's own plans: a booked concert on the afternoon of the third day, an arranged visit at a place the
// closures list has shut for these dates, and a dinner whose name mixes two writing systems.
const FIXED = [
  { id: "concert", date: "2026-12-26", type: "custom", time_slot: "afternoon", start_time: "15:00", title: "Sainte-Chapelle concert" },
  { id: "library", date: "2026-12-25", type: "custom", time_slot: "morning", start_time: "10:00", title: "Centre Pompidou, the library" },
  { id: "dinner", date: "2026-12-27", type: "custom", time_slot: "evening", start_time: "20:00", title: "Dinner at 鮨Okuda" },
];

// What the model wrote for the free hours: a visit to the concert's chapel two days before it, the shut museum, and
// a stop whose name came back with a character of another script stuck in it.
const stop = (name: string, time_slot: string, start_time: string, lat: number, lng: number, type = "landmark") => ({
  name, type, time_slot, start_time, duration_minutes: 90, description: "", location: "Paris", coordinates: { lat, lng },
});
const written = () => ({
  destination: { name: "Paris", country: "France" },
  days: [
    [stop("Sainte-Chapelle", "morning", "10:00", 48.8554, 2.345), stop("Centre Pompidou", "afternoon", "14:00", 48.8607, 2.3522, "museum")],
    [stop("Place des Vosges", "afternoon", "14:00", 48.8556, 2.3655)],
    [stop("Square du Vert-Galant", "morning", "10:00", 48.8574, 2.3407, "park")],
    [stop("Passage des Panoramas波", "morning", "10:00", 48.8713, 2.3418)],
  ].map((activities, i) => ({ day_number: i + 1, date: `2026-12-${24 + i}`, theme: "t", activities })),
  trip_summary: { total_estimated_cost: 0, currency: "EUR", highlights: [], packing_suggestions: [] },
});
vi.mock("@/lib/gemini", () => ({ generateItinerary: async () => written() }));
// The short questions after the plan: another place for the repeated sight, and each glued name's usual name.
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        const answer = question.startsWith("This trip visits some places twice")
          ? { replacements: [{ n: 1, places: [{ name: "Conciergerie", description: "", location: "Île de la Cité", coordinates: { lat: 48.8561, lng: 2.3459 } }] }] }
          : question.startsWith("In a travel plan for")
            ? { names: [...question.matchAll(/^(\d+)\. (.+)$/gm)].map((m) => ({ number: Number(m[1]), name: m[2].replace(/[^\p{Script=Latin}\p{P}\s]/gu, "") })) }
            : { places: [] };
        return { response: { text: () => JSON.stringify(answer), usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 20 } } };
      },
    }),
  },
}));

const { POST } = await import("./route");

type Stop = { name: string; start_time: string; locked?: boolean; anchor_id?: string };
const planned = async () => {
  const res = await POST(
    new NextRequest("https://monkeytravel.app/api/ai/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destination: "Paris, France", startDate: "2026-12-24", endDate: "2026-12-27", vibes: ["cultural"], anchors: FIXED }),
    })
  );
  expect(res.status).toBe(200);
  return (await res.json()).itinerary.days as Array<{ date: string; activities: Stop[] }>;
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("a trip around fixed plans, on the JSON route", () => {
  it("gives back each fixed plan as it was sent", async () => {
    const days = await planned();
    const fixed = days.flatMap((d) => d.activities.filter((a) => a.locked).map((a) => `${d.date} ${a.anchor_id} ${a.start_time} ${a.name}`));
    expect(fixed.sort()).toEqual([
      "2026-12-25 library 10:00 Centre Pompidou, the library",
      "2026-12-26 concert 15:00 Sainte-Chapelle concert",
      "2026-12-27 dinner 20:00 Dinner at 鮨Okuda",
    ]);
  });

  it("gives the planned visit to a fixed plan's place another place, takes out the planned stop at the shut museum, and gives the planned stop its usual name", async () => {
    const names = (await planned()).map((d) => d.activities.map((a) => a.name).join(" + "));
    expect(names).toEqual([
      "Conciergerie",
      "Centre Pompidou, the library + Place des Vosges",
      "Square du Vert-Galant + Sainte-Chapelle concert",
      "Passage des Panoramas + Dinner at 鮨Okuda",
    ]);
  });
});
