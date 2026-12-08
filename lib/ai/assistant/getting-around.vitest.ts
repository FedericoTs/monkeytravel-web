/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";
import enNotes from "@/messages/en/assistantNotes.json";
import esNotes from "@/messages/es/assistantNotes.json";
import itNotes from "@/messages/it/assistantNotes.json";
import ptNotes from "@/messages/pt/assistantNotes.json";
import { asksAboutGettingAround } from "./getting-around";
import { GETTING_AROUND_WORDS } from "./edit-prompt";
import { composeReply } from "./edit-reply";

/**
 * Asked on the trip page how they get between stops ("no private transfer, local transport"), the model sometimes
 * answers "noted" or "I've switched you to public transport", with nothing changed: the reply then names the page's
 * "Getting around" switch, which is what draws the legs, instead of the general "I can't keep details like that".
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

const days = [
  {
    day_number: 1,
    date: "2027-05-10",
    activities: [
      { id: "a1", name: "Louvre Museum", type: "museum", start_time: "10:00", time_slot: "morning", duration_minutes: 120, coordinates: { lat: 48.861, lng: 2.336 } },
      { id: "a2", name: "Sacré-Cœur", type: "landmark", start_time: "14:30", time_slot: "afternoon", duration_minutes: 90, coordinates: { lat: 48.887, lng: 2.343 } },
    ],
  },
] as unknown as ItineraryDay[];
const input = { destination: "Paris, France", tripTitle: "Paris", days, startDate: "2027-05-10", locale: "en" };
const modelSays = (reply: string) =>
  generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ reply, edits: [] }), usageMetadata: {} } });

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});

describe("asksAboutGettingAround", () => {
  it.each([
    "We won't have a private transfer, please plan it all with local transport.",
    "We don't have a car after all, can you plan it all with the metro?",
    "Can we take the metro between these?",
    "We'll go by car",
    "We don't have a car.",
    "No car on this trip, please.",
    "Non abbiamo la macchina, ci muoviamo solo con i mezzi pubblici.",
    "Sin coche, solo transporte público por favor",
    "Vamos de metrô e ônibus, sem carro",
  ])("is about how they get around: %s", (message) => {
    expect(asksAboutGettingAround(message)).toBe(true);
  });

  it.each([
    "Add a bus tour on day 2",
    "Add Tram 28 to day 2",
    "Add a stop we can reach by metro on day 2",
    "How long is the Tram 28 ride?",
    "Is the bus tour worth it?",
    "Make day 3 more relaxed",
    "Is the Louvre open on Tuesday?",
    "Do I need a transit visa?",
    "",
  ])("is about the plan, or something else: %s", (message) => {
    expect(asksAboutGettingAround(message)).toBe(false);
  });
});

describe("the trip page's reply to an ask about getting around", () => {
  it("names the switch when the model says it noted it", async () => {
    modelSays("Noted! I'll keep in mind that you won't have a private transfer.");
    const out = await assistTrip({ ...input, ownLead: true, message: "We won't have a private transfer, please plan it all with local transport." });
    expect(out.edits).toEqual([]);
    expect(out.reply).toBe(enNotes.gettingAround);
  });

  it("names the switch when the model says it changed it", async () => {
    modelSays("I've updated your plan to use public transport between all your stops.");
    const out = await assistTrip({ ...input, ownLead: true, message: "We don't have a car, can you plan it with the metro?" });
    expect(out.reply).toBe(enNotes.gettingAround);
  });

  it("keeps the model's own answer when it claims nothing", async () => {
    const answer = 'The Louvre to Sacré-Cœur is about 25 minutes by metro; "Getting around" above the days shows it that way.';
    modelSays(answer);
    const out = await assistTrip({ ...input, ownLead: true, message: "Can we take the metro between these?" });
    expect(out.reply).toBe(answer);
  });

  it("keeps the planner's own replies: its screen has no switch", async () => {
    modelSays("Noted! I'll keep in mind that you won't have a private transfer.");
    const out = await assistTrip({ ...input, message: "We won't have a private transfer, please plan it all with local transport." });
    expect(out.reply).toBe(enNotes.wizardNothingKept);
  });

  it("keeps the general reply for an ask about the plan", async () => {
    modelSays("I've added a bus tour to day 1.");
    const out = await assistTrip({ ...input, ownLead: true, message: "Make day 1 more relaxed" });
    expect(out.reply).toBe(enNotes.wizardNothingChanged);
  });
});

describe("composeReply, for an ask about getting around", () => {
  const base = { edits: [], lockedDays: [], lengthRefused: false, currentDays: 1, locale: "en", ownLead: true, aboutGettingAround: true };

  it("says the trip keeps its length when that was refused, whatever the ask was about", () => {
    const claimed = "I've updated your itinerary: 6 days, all by metro.";
    expect(composeReply({ ...base, lengthRefused: true, reply: claimed })).toBe(enNotes.wizardNothingChanged);
    expect(composeReply({ ...base, reply: claimed })).toBe(enNotes.gettingAround);
  });

  it("names the switch in the reply's own language", () => {
    expect(composeReply({ ...base, reply: "Ho aggiornato il piano: d'ora in poi vi muoverete con i mezzi pubblici." })).toBe(itNotes.gettingAround);
  });
});

describe("the reply's words for the switch", () => {
  it("are the page's own, in every language", () => {
    for (const [locale, notes] of Object.entries({ en: enNotes, es: esNotes, it: itNotes, pt: ptNotes })) {
      const { label, transit, car } = GETTING_AROUND_WORDS[locale];
      for (const word of [label, transit, car]) expect(notes.gettingAround).toContain(`"${word}"`);
    }
  });
});
