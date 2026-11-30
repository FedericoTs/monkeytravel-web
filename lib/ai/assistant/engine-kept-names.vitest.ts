/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ItineraryDay } from "@/types";

/**
 * Asked to add a stop, the model rewrites the whole day and can put the trip's
 * place before a stop it kept ("Barcelona: Sagrada Família"). The page then
 * holds the kept stop, its photo and details, not a new stop of that name.
 */

const generateContent = vi.fn();

vi.mock("@/lib/ai/genai-compat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/genai-compat")>();
  return {
    ...actual,
    GoogleGenerativeAI: class {
      getGenerativeModel() {
        return { generateContent: (req: unknown) => generateContent(req) };
      }
    },
  };
});

vi.mock("@/lib/ai/cache-metrics", () => ({ logCacheMetrics: vi.fn() }));

const stop = (id: string, name: string, start_time: string, type: string, lat: number, lng: number) => ({
  id,
  name,
  type,
  start_time,
  time_slot: Number(start_time.slice(0, 2)) < 12 ? "morning" : "afternoon",
  duration_minutes: 90,
  description: "",
  location: "",
  coordinates: { lat, lng },
  estimated_cost: { amount: 26, currency: "EUR", tier: "moderate" },
  tips: [],
  booking_required: false,
});

const days = [
  {
    day_number: 1,
    date: "2027-05-10",
    activities: [
      stop("s1", "Sagrada Família", "09:30", "attraction", 41.4036, 2.1744),
      stop("s2", "Lunch at Bar Mut", "13:10", "restaurant", 41.3966, 2.1607),
    ],
  },
] as unknown as ItineraryDay[];

const answer = {
  reply: "Added the Bunkers del Carmel to day 1.",
  edits: [
    {
      day_number: 1,
      summary: "Day 1 with the Bunkers",
      activities: [
        stop("x1", "Bunkers del Carmel", "09:00", "landmark", 41.4192, 2.162),
        stop("x2", "Barcelona: Sagrada Família", "11:00", "landmark", 41.4036, 2.1744),
        stop("x3", "Lunch at Bar Mut", "13:00", "restaurant", 41.3966, 2.1607),
      ],
    },
  ],
};

describe("assistTrip with a kept stop renamed under its place", () => {
  let mod: typeof import("./engine");

  beforeEach(async () => {
    process.env.GOOGLE_AI_API_KEY = "test-key";
    generateContent.mockReset();
    generateContent.mockResolvedValue({ response: { text: () => JSON.stringify(answer) } });
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    mod = await import("./engine");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the kept stop under its own name, at the new time", async () => {
    const p = mod.assistTrip({
      message: "Can you fit the Bunkers del Carmel into day 1?",
      destination: "Barcelona, Spain",
      tripTitle: "Barcelona",
      days,
      startDate: "2027-05-10",
      endDate: "2027-05-10",
      locale: "en",
      history: [],
      autoApply: true,
    });
    p.catch(() => {});
    await vi.runAllTimersAsync();
    const out = await p;
    const day1 = out.edits.find((e) => e.day_number === 1)!;
    const kept = day1.activities.find((a) => a.name.includes("Sagrada"))!;
    expect(kept).toMatchObject({ id: "s1", name: "Sagrada Família", start_time: "11:00" });
    expect(day1.activities.map((a) => a.name)).toContain("Bunkers del Carmel");
  });
});
