/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";
import { sunTimes } from "@/lib/sky/sun";

/**
 * Asked for "the Colosseum at sunset" on a December day, a reply put it at 17:30 and said the sun sets about 18:00;
 * it sets before 16:45. The prompt now gives each day's sunset, and a stop for the sunset the reply still puts at
 * another hour goes to it, with a note, unless the traveller gave a time.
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
const { buildPrompt } = await import("./edit-prompt");

const VATICAN = { lat: 41.9065, lng: 12.4536 };
const FORUM = { lat: 41.8925, lng: 12.4853 };
const PANTHEON = { lat: 41.8986, lng: 12.4769 };
const PINCIO = { lat: 41.9112, lng: 12.4797 };

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const round5 = (minutes: number) => Math.round(minutes / 5) * 5;
const sunsetAt = (date: string, at: { lat: number; lng: number }) => Math.round(sunTimes(date, at.lat, at.lng, "Europe/Rome").sunset as number);

const stop = (id: string, name: string, start_time: string, duration_minutes: number, coordinates: { lat: number; lng: number }) => ({
  id,
  name,
  start_time,
  duration_minutes,
  coordinates,
  type: "landmark",
  time_slot: "morning",
});
const days = [
  { day_number: 1, date: "2026-12-15", activities: [stop("a1", "Vatican Museums", "09:30", 180, VATICAN)] },
  { day_number: 2, date: "2026-12-16", activities: [stop("a2", "Roman Forum", "10:00", 120, FORUM), stop("a3", "Pantheon", "13:30", 60, PANTHEON)] },
] as unknown as ItineraryDay[];

/** The model's answer: the Pincio for the sunset, at 18:30. */
const answer = (reply: string, description: string, more: Record<string, unknown> = {}) => ({
  response: {
    text: () =>
      JSON.stringify({
        reply,
        edits: [
          {
            day_number: 2,
            summary: "Sunset from the Pincio",
            activities: [
              { name: "Roman Forum", start_time: "10:00", duration_minutes: 120, type: "landmark", coordinates: FORUM },
              { name: "Pantheon", start_time: "13:30", duration_minutes: 60, type: "landmark", coordinates: PANTHEON },
              { name: "Terrazza del Pincio", start_time: "18:30", duration_minutes: 60, type: "attraction", description, coordinates: PINCIO },
            ],
          },
        ],
        ...more,
      }),
    usageMetadata: {},
  },
});
const input = {
  message: "On day 2 I want to watch the sunset from the Pincio",
  destination: "Rome, Italy",
  tripTitle: "Rome",
  days,
  startDate: "2026-12-15",
  locale: "en",
};
const promptOf = (req: unknown) => (req as { contents: { parts: { text: string }[] }[] }).contents[0].parts[0].text;
const pincio = (out: Awaited<ReturnType<typeof assistTrip>>) =>
  out.edits.find((e) => e.day_number === 2)!.activities.find((a) => a.name === "Terrazza del Pincio")!;

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});

describe("assistTrip on a stop for the sunset", () => {
  it("tells the model each day's sunset, where the day's stops are", async () => {
    generateContent.mockResolvedValue(answer("Added the Pincio for the sunset on Day 2.", "Watch the sunset over the domes of Rome."));
    await assistTrip(input);
    const prompt = promptOf(generateContent.mock.calls[0][0]);
    expect(prompt).toContain(`Day 1 (Tue, 15 Dec 2026, sunset ${clock(sunsetAt("2026-12-15", VATICAN))}): Vatican Museums`);
    expect(prompt).toContain(`Day 2 (Wed, 16 Dec 2026, sunset ${clock(sunsetAt("2026-12-16", FORUM))}): Roman Forum, Pantheon`);
    expect(prompt).toContain("A stop for the sunset");
  });

  it("moves it to the day's sunset, says so, and counts it", async () => {
    generateContent.mockResolvedValue(answer("Added the Pincio for the sunset on Day 2.", "Watch the sunset over the domes of Rome."));
    const set = sunsetAt("2026-12-16", PINCIO);
    const out = await assistTrip(input);
    expect(pincio(out).start_time).toBe(clock(round5(set - 45)));
    expect(out.reply).toContain(`(Day 2: the sun sets about ${clock(set)}, so I moved Terrazza del Pincio to ${clock(round5(set - 45))}.)`);
    expect(out.sunStops).toEqual({ found: 1, onTime: 0, moved: 1, left: { closesFirst: 0, noRoom: 0 } });
  });

  it("says so in the reply's language, on a page in another", async () => {
    generateContent.mockResolvedValue(answer("Ho aggiunto la Terrazza del Pincio per il tramonto nel giorno 2.", "Guarda il tramonto sui tetti di Roma."));
    const set = sunsetAt("2026-12-16", PINCIO);
    const out = await assistTrip({ ...input, message: "Il giorno 2 voglio vedere il tramonto dal Pincio" });
    expect(out.reply).toContain(`(Giorno 2: il sole tramonta verso le ${clock(set)}, quindi ho spostato Terrazza del Pincio alle ${clock(round5(set - 45))}.)`);
  });

  it("keeps the time the traveller gave", async () => {
    generateContent.mockResolvedValue(answer("Added the Pincio at 18:30 on Day 2.", "Watch the sunset over the domes of Rome."));
    const out = await assistTrip({ ...input, message: "On day 2 put the Pincio for the sunset at 18:30" });
    expect(pincio(out).start_time).toBe("18:30");
    expect(out.reply).not.toContain("the sun sets about");
    expect(out).not.toHaveProperty("sunStops");
  });

  it("leaves a day they travel on to the times they gave", async () => {
    generateContent.mockResolvedValue(
      answer("Added the Pincio for the sunset on Day 2.", "Watch the sunset over the domes of Rome.", {
        travel_times: [{ day: 2, arrives: "08:00", by: "train" }],
      }),
    );
    const out = await assistTrip({
      ...input,
      history: [
        { role: "user" as const, text: "We get to Rome by train at 08:00 on day 2" },
        { role: "assistant" as const, text: "Noted: your day 2 starts after you arrive." },
      ],
    });
    expect(pincio(out).start_time).toBe("18:30");
    expect(out).not.toHaveProperty("sunStops");
  });

  it("says where the sun doesn't set, or doesn't rise, that day", () => {
    const TROMSO = { lat: 69.6496, lng: 18.956 };
    const at = (date: string) =>
      buildPrompt({
        message: "add a sunset walk",
        destination: "Tromsø, Norway",
        tripTitle: "Tromsø",
        days: [{ day_number: 1, date, activities: [stop("t1", "Fjellheisen", "10:00", 120, TROMSO)] }] as unknown as ItineraryDay[],
        startDate: date,
      });
    expect(at("2026-12-16")).toContain("Day 1 (Wed, 16 Dec 2026, the sun doesn't rise): Fjellheisen");
    expect(at("2027-06-21")).toContain("Day 1 (Mon, 21 Jun 2027, the sun doesn't set): Fjellheisen");
  });

  it("gives no sunset for a day with no stop on the map", () => {
    const prompt = buildPrompt({
      ...input,
      days: [{ day_number: 1, date: "2026-12-15", activities: [{ id: "x", name: "Free morning", start_time: "10:00", duration_minutes: 60 }] }] as unknown as ItineraryDay[],
    });
    expect(prompt).toContain("Day 1 (Tue, 15 Dec 2026): Free morning");
  });

  it("says nothing of a stop that isn't for the sunset", async () => {
    generateContent.mockResolvedValue(answer("Added the Pincio on Day 2.", "Gardens above Piazza del Popolo."));
    const out = await assistTrip({ ...input, message: "On day 2 add the Pincio" });
    expect(pincio(out).start_time).toBe("18:30");
    expect(out.reply).not.toContain("the sun sets about");
    expect(out).not.toHaveProperty("sunStops");
  });
});
