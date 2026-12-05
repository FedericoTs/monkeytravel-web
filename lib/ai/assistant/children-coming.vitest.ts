/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";
import enNotes from "@/messages/en/assistantNotes.json";
import esNotes from "@/messages/es/assistantNotes.json";
import itNotes from "@/messages/it/assistantNotes.json";
import ptNotes from "@/messages/pt/assistantNotes.json";
import enTrips from "@/messages/en/trips.json";
import esTrips from "@/messages/es/trips.json";
import itTrips from "@/messages/it/trips.json";
import ptTrips from "@/messages/pt/trips.json";
import { tellsChildrenComing } from "./children-coming";
import { composeReply } from "./edit-reply";
import { correctionWithRule } from "./engine";

/**
 * Told once the plan is made that children are coming ("two adults and two kids, please plan for them"), the model can
 * answer "noted" and change nothing. That is a change to make in the days: the model is asked once more to fit the plan to
 * them, and when it still changes nothing the planner's reply names its own "Who's coming?" choice instead of the
 * general "I can't keep details like that".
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
    date: "2027-03-10",
    activities: [
      { id: "a1", name: "Museum of the Future", type: "museum", start_time: "10:00", time_slot: "morning", duration_minutes: 120, coordinates: { lat: 25.219, lng: 55.282 } },
      { id: "a2", name: "Desert Safari", type: "activity", start_time: "15:00", time_slot: "afternoon", duration_minutes: 240, coordinates: { lat: 25.0, lng: 55.6 } },
    ],
  },
] as unknown as ItineraryDay[];
const input = { destination: "Dubai, UAE", tripTitle: "Dubai", days, startDate: "2027-03-10", locale: "en" };
const answer = (reply: string, edits: unknown[] = []) => ({ response: { text: () => JSON.stringify({ reply, edits }), usageMetadata: {} } });
const NOTED = "Noted! I'll keep in mind that you're travelling with two children.";
const askedWith = (call: number) => JSON.stringify(generateContent.mock.calls[call]?.[0] ?? "");

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});

describe("tellsChildrenComing", () => {
  it.each([
    "Two adults and our two kids, please plan for them",
    "Two adults and two kids, the kids are 9 and 12",
    "my kids are 5, 8 and 10",
    "We're travelling with our children",
    "We have a baby with us",
    "Viajamos con dos niños de 6 y 9 años",
    "Vamos con los niños, organízalo para ellos",
    "Siamo 2 adulti e 2 bambini, adatta il piano",
    "Viaggiamo con i bambini",
    "Somos 2 adultos e 2 crianças",
    "Vamos com as crianças, ajuste o roteiro",
  ])("is told who's coming: %s", (message) => {
    expect(tellsChildrenComing(message)).toBe(true);
  });

  it.each([
    "What is there for kids to do at the resort?",
    "Is the Louvre good for children?",
    "Is the desert safari OK with kids?",
    "Add a child-friendly museum on day 2",
    "Make day 3 more relaxed",
    "We are four friends",
    "Swap the desert safari for something else",
    "",
  ])("is a question, or about the plan: %s", (message) => {
    expect(tellsChildrenComing(message)).toBe(false);
  });
});

describe("the rule for one more try", () => {
  it("asks to fit the plan to the children when nothing changed", () => {
    const c = correctionWithRule({ ...input, message: "Four of us, with two kids: please fit the plan to that" }, { reply: NOTED, edits: [], tripLength: undefined });
    expect(c?.rule).toBe("children_coming");
    expect(c?.text).toMatch(/children are coming/i);
    expect(c?.text).toContain('"edits"');
  });

  it("asks nothing more when the plan changed for them", () => {
    // Day 1 kept whole, with a place for children added: no other rule has anything to say about this change.
    const aquarium = { id: "b1", name: "Dubai Aquarium", type: "attraction", start_time: "13:00", time_slot: "afternoon", duration_minutes: 90, coordinates: { lat: 25.197, lng: 55.279 } };
    const edits = [{ day_number: 1, activities: [days[0].activities[0], aquarium, days[0].activities[1]] }] as never[];
    const message = "We have two kids with us";
    expect(correctionWithRule({ ...input, message }, { reply: "Day 1 now has the aquarium.", edits, tripLength: undefined })).toBeNull();
    // The same message with nothing changed is the rule's case.
    expect(correctionWithRule({ ...input, message }, { reply: NOTED, edits: [], tripLength: undefined })?.rule).toBe("children_coming");
  });

  it("asks nothing more for a question about children", () => {
    const c = correctionWithRule({ ...input, message: "What is there for kids to do here?" }, { reply: "The aquarium is a favourite.", edits: [], tripLength: undefined });
    expect(c).toBeNull();
  });
});

describe("the planner's reply when children are coming", () => {
  it("asks the model once more, and takes the change it then makes", async () => {
    const kidsDay = { day_number: 1, activities: [
      { id: "b1", name: "Dubai Aquarium", type: "attraction", start_time: "10:00", time_slot: "morning", duration_minutes: 120, coordinates: { lat: 25.197, lng: 55.279 } },
      { id: "a2", name: "Desert Safari", type: "activity", start_time: "15:00", time_slot: "afternoon", duration_minutes: 240, coordinates: { lat: 25.0, lng: 55.6 } },
    ] };
    generateContent.mockResolvedValueOnce(answer(NOTED)).mockResolvedValueOnce(answer("Day 1 now starts at the aquarium, which children love.", [kidsDay]));
    const out = await assistTrip({ ...input, message: "Two adults and our two kids, please plan for them" });
    expect(askedWith(1)).toMatch(/CORRECTION: They told you children are coming/);
    expect(out.edits.map((e) => e.day_number)).toEqual([1]);
    expect(out.corrected).toMatchObject({ rule: "children_coming", answer: "second" });
    expect(out.reply).toContain("aquarium");
  });

  it("names the planner's own choice when nothing changed either time", async () => {
    generateContent.mockResolvedValue(answer(NOTED));
    const out = await assistTrip({ ...input, message: "Two adults and our two kids, please plan for them" });
    expect(out.edits).toEqual([]);
    expect(out.reply).toBe(enNotes.wizardChildren);
  });

  it("keeps the trip page's own reply: its page has no step to choose who's coming", async () => {
    generateContent.mockResolvedValue(answer(NOTED));
    const out = await assistTrip({ ...input, ownLead: true, message: "Two adults and our two kids, please plan for them" });
    expect(out.reply).not.toBe(enNotes.wizardChildren);
  });

  it("keeps the general reply when the message wasn't about who's coming", async () => {
    generateContent.mockResolvedValue(answer(NOTED));
    const out = await assistTrip({ ...input, message: "Remember that I prefer quiet places" });
    expect(out.reply).toBe(enNotes.wizardNothingKept);
  });
});

describe("composeReply, for children coming", () => {
  const base = { edits: [], lockedDays: [], lengthRefused: false, currentDays: 1, locale: "en", childrenComing: true };

  it("names the choice when the reply claims to keep it or to have changed the plan", () => {
    expect(composeReply({ ...base, reply: NOTED })).toBe(enNotes.wizardChildren);
    expect(composeReply({ ...base, reply: "I've updated your plan for the children." })).toBe(enNotes.wizardChildren);
  });

  it("says the trip keeps its length when that was refused", () => {
    expect(composeReply({ ...base, lengthRefused: true, reply: "I've updated your itinerary: 9 days, for the kids." })).toBe(enNotes.wizardNothingChanged);
  });

  it("keeps the model's own answer when it claims nothing", () => {
    const own = "The aquarium and the Green Planet are favourites with children.";
    expect(composeReply({ ...base, reply: own })).toBe(own);
  });

  it("answers in the reply's own language", () => {
    expect(composeReply({ ...base, locale: "it", reply: "Ho preso nota: viaggiate con due bambini." })).toBe(itNotes.wizardChildren);
  });
});

describe("the reply's words for the planner", () => {
  it("are the planner's own, in every language", () => {
    const pairs = { en: [enNotes, enTrips], es: [esNotes, esTrips], it: [itNotes, itTrips], pt: [ptNotes, ptTrips] } as const;
    for (const [notes, trips] of Object.values(pairs)) {
      const { step1, result } = trips.wizard;
      for (const word of [result.startOver, step1.family, step1.whosComing]) expect(notes.wizardChildren).toContain(`"${word}"`);
    }
  });
});
