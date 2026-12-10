/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";

/**
 * Asked for a day trip, a reply put a day about 100 km out with the train there and dinner back in town, no way back
 * between. The changed day now gets the ride back, as a new plan's days do (lib/ai/day-trips.ts), unless the message
 * gives a time.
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

const { assistTrip } = await import("./engine");

const at = (lat: number, lng: number) => ({ lat, lng });
const stop = (id: string, name: string, start_time: string, duration_minutes: number, coordinates: { lat: number; lng: number }, type = "landmark") => ({
  id,
  name,
  start_time,
  duration_minutes,
  coordinates,
  type,
  location: "Lisbon",
  time_slot: "morning",
});
const days = [
  { day_number: 1, date: "2027-03-01", activities: [stop("a1", "Belém Tower", "10:00", 90, at(38.6916, -9.216)), stop("a2", "Jerónimos Monastery", "12:00", 90, at(38.6979, -9.2068))] },
  { day_number: 2, date: "2027-03-02", activities: [stop("a3", "São Jorge Castle", "10:00", 120, at(38.7139, -9.1335))] },
  { day_number: 3, date: "2027-03-03", activities: [stop("a4", "Gulbenkian Museum", "10:00", 120, at(38.7375, -9.154))] },
  { day_number: 4, date: "2027-03-04", activities: [stop("a5", "Praça do Comércio", "10:00", 60, at(38.7075, -9.1364))] },
  { day_number: 5, date: "2027-03-05", activities: [stop("a6", "Lisbon Oceanarium", "10:00", 120, at(38.7635, -9.0937))] },
] as unknown as ItineraryDay[];

/** The model's answer: a day in Évora (day 4 unless said), the train there first, dinner back in Lisbon. */
const answer = (reply: string, day_number = 4) => ({
  response: {
    text: () =>
      JSON.stringify({
        reply,
        edits: [
          {
            day_number,
            summary: "A day in Évora",
            activities: [
              { name: "Train to Évora", start_time: "08:00", duration_minutes: 95, type: "transport", transport_mode: "train" },
              { name: "Roman Temple of Évora", start_time: "10:00", duration_minutes: 60, type: "landmark", location: "Évora", coordinates: at(38.5726, -7.9072) },
              { name: "Évora Cathedral", start_time: "11:15", duration_minutes: 60, type: "landmark", location: "Évora", coordinates: at(38.5711, -7.9071) },
              { name: "Chapel of Bones", start_time: "14:30", duration_minutes: 60, type: "landmark", location: "Évora", coordinates: at(38.5686, -7.9086) },
              { name: "Cervejaria Ramiro", start_time: "19:30", duration_minutes: 120, type: "restaurant", location: "Lisbon", coordinates: at(38.7206, -9.1355) },
            ],
          },
        ],
      }),
    usageMetadata: {},
  },
});
const input = {
  message: "Make day 4 a day trip to Évora",
  destination: "Lisbon, Portugal",
  tripTitle: "Lisbon",
  days,
  startDate: "2027-03-01",
  locale: "en",
};
const dayFour = (out: Awaited<ReturnType<typeof assistTrip>>, n = 4) =>
  out.edits.find((e) => e.day_number === n)!.activities.map((a) => `${a.start_time} ${a.name}`);

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});

describe("assistTrip on a day trip out of town", () => {
  it("puts the ride back after the last stop out there, before dinner in town, and counts it", async () => {
    generateContent.mockResolvedValue(answer("Day 4 is now a day trip to Évora."));
    const out = await assistTrip(input);
    expect(dayFour(out)).toEqual([
      "08:00 Train to Évora",
      "10:00 Roman Temple of Évora",
      "11:15 Évora Cathedral",
      "14:30 Chapel of Bones",
      "15:45 Train to Lisbon",
      "19:30 Cervejaria Ramiro",
    ]);
    expect(out.dayTrips).toEqual({ found: 1, added: 1 });
  });

  it("keeps the day as the reply wrote it when the message gives a time", async () => {
    generateContent.mockResolvedValue(answer("Day 4 is now a day trip to Évora, back for dinner at 19:30."));
    const out = await assistTrip({ ...input, message: "Make day 4 a day trip to Évora, back for dinner at 19:30" });
    expect(dayFour(out)).not.toContain("15:45 Train to Lisbon");
    expect(out).not.toHaveProperty("dayTrips");
  });

  it("leaves a last day out of town as the reply wrote it when they leave that day at a time they answered", async () => {
    generateContent.mockResolvedValue(answer("Day 5 is now a day trip to Évora.", 5));
    const message = "Make day 5 a day trip to Évora";
    expect(dayFour(await assistTrip({ ...input, message }), 5)).toContain("15:45 Train to Lisbon");
    const leaving = await assistTrip({ ...input, message, facts: { departure: "afternoon" } });
    expect(dayFour(leaving, 5)).not.toContain("15:45 Train to Lisbon");
    expect(leaving).not.toHaveProperty("dayTrips");
  });
});
