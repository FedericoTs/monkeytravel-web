/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";

/**
 * "Make it 10 days" on a trip through several cities: the last city got every new day, or the reply said the length
 * can't change. A message only about the length is answered here, with the new days shared out.
 */

const generateContent = vi.fn();
vi.mock("@/lib/ai/genai-compat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/genai-compat")>()),
  GoogleGenerativeAI: class {
    getGenerativeModel() {
      return { generateContent: (req: unknown) => generateContent(req) };
    }
  },
}));
vi.mock("@/lib/ai/cache-metrics", () => ({ logCacheMetrics: vi.fn() }));

const CITIES = ["Nice, France", "Marseille, France", "Barcelona, Spain", "Barcelona, Spain", "Valencia, Spain", "Valencia, Spain"];
const days = CITIES.map((city, i) => ({ day_number: i + 1, date: `2027-06-0${i + 1}`, city, activities: [{ name: `Walk ${i}`, time_slot: "morning", start_time: "10:00" }] })) as unknown as ItineraryDay[];
const input = { message: "make it 10 days", destination: "Nice, France", tripTitle: "Nice to Valencia", days, startDate: "2027-06-01", locale: "en", canPlanRoute: true, autoApply: true };

let mod: typeof import("./engine");
beforeEach(async () => {
  vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
  generateContent.mockReset().mockResolvedValue({ response: { text: () => JSON.stringify({ reply: "Ok.", edits: [], about: "other", days: [] }) } });
  mod = await import("./engine");
}, 60_000);
const ask = async (over: Partial<Parameters<typeof mod.assistTrip>[0]> = {}) => {
  const out = await mod.assistTrip({ ...input, ...over });
  return { route: out.route?.map((s) => `${s.name}, ${s.country}: ${s.days}`), reply: out.reply, questions: generateContent.mock.calls.length };
};

describe("a longer trip through several cities", () => {
  it("is offered with the new days in every city, with no question asked", async () => {
    const out = await ask();
    expect(out.route).toEqual(["Nice, France: 2", "Marseille, France: 2", "Barcelona, Spain: 3", "Valencia, Spain: 3"]);
    expect(out.reply).toContain("10 days");
    expect(out.questions).toBe(0);
  });

  it("builds on the route offered last", async () => {
    const offeredRoute = [{ name: "Nice", country: "France", days: 4 }, { name: "Turin", country: "Italy", days: 2 }];
    expect((await ask({ message: "9 days", offeredRoute })).route).toEqual(["Nice, France: 6", "Turin, Italy: 3"]);
    // Also when the trip is still in one place.
    const onePlace = days.map((d) => ({ ...d, city: "Nice, France" })) as ItineraryDay[];
    expect((await ask({ message: "9 days", offeredRoute, days: onePlace })).route).toEqual(["Nice, France: 6", "Turin, Italy: 3"]);
  });

  it.each([
    ["one day more", { message: "make it 7 days" }],
    ["more days than a trip may have", { message: "make it 24 days" }],
    ["a page that can't plan a route", { canPlanRoute: false }],
    ["a trip whose days can't change", { canAddDays: false }],
    ["a trip in one place", { days: days.map((d) => ({ ...d, city: "Nice, France" })) as ItineraryDay[] }],
    ["a city named", { message: "4 more days in Marseille" }],
  ])("asks as before for %s", async (_, over) => {
    expect((await ask(over)).questions).toBeGreaterThan(0);
  });
});
