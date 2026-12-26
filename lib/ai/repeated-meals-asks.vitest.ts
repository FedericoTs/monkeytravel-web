import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geminiCostUsd } from "@/lib/ai/gemini-cost";
import { getModelForPurpose } from "@/lib/ai/model-router";
import type { RepeatWanted } from "@/lib/ai/repeated-meals";

/**
 * The question for a plan's repeated meals is asked about a few meals at a time, each part twice at once
 * (lib/ai/in-parts.ts): three restaurants for each of many meals run past the length an answer may have, and the
 * two answers vary, so a meal neither answer's first offer can replace may take another.
 */

const questions: string[] = [];
const USAGE = { promptTokenCount: 80, candidatesTokenCount: 20 };
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: () => ({
      generateContent: async (question: string) => {
        questions.push(question);
        // A restaurant for each meal the question lists, numbered as the question numbers them.
        const listed = question.match(/^\d+\. /gm) ?? [];
        const replacements = listed.map((_, i) => ({
          n: i + 1,
          name: `Trattoria ${questions.length}-${i + 1}`,
          description: "Agnolotti.",
          location: "Centro",
          coordinates: { lat: 45.07, lng: 7.68 },
        }));
        return { response: { text: () => JSON.stringify({ replacements }), usageMetadata: USAGE } };
      },
    }),
  },
}));

const { askForReplacements } = await import("@/lib/ai/repeated-meals");

const meal = (i: number): RepeatWanted => ({
  name: `Ristorante ${i}`,
  date: `2027-04-${String(10 + i).padStart(2, "0")}`,
  start_time: "19:30",
  near: `Piazza ${i}`,
  at: { lat: 45.07, lng: 7.68 },
  city: "Turin",
});

beforeEach(() => {
  questions.length = 0;
  vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("asking for other restaurants", () => {
  it("asks about four meals at a time, each part twice at once, and numbers each answer as the whole list does", async () => {
    const { answer } = await askForReplacements(Array.from({ length: 6 }, (_, i) => meal(i + 1)), { language: "en" });
    expect(questions).toHaveLength(4);
    expect(questions.map((q) => (q.match(/^\d+\. /gm) ?? []).length).sort()).toEqual([2, 2, 4, 4]);
    expect(questions.filter((q) => q.includes("instead of Ristorante 5"))).toHaveLength(2);
    // The second part's first meal is the whole list's fifth, in both answers.
    expect((answer.replacements ?? []).map((e) => e.n)).toEqual([1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6]);
  });

  it("costs what every question asked cost", async () => {
    const each = geminiCostUsd(getModelForPurpose("dinners"), USAGE);
    expect(each).toBeGreaterThan(0);
    // One meal: one part asked twice. Six: two parts asked twice.
    expect((await askForReplacements([meal(1)], { language: "en" })).costUsd).toBeCloseTo(2 * each, 12);
    const six = await askForReplacements(Array.from({ length: 6 }, (_, i) => meal(i + 1)), { language: "en" });
    expect(six.costUsd).toBeCloseTo(4 * each, 12);
  });

  it("asks nothing without meals or a key", async () => {
    expect(await askForReplacements([], { language: "en" })).toEqual({ answer: {}, costUsd: 0 });
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect(await askForReplacements([meal(1)], { language: "en" })).toEqual({ answer: {}, costUsd: 0 });
    expect(questions).toHaveLength(0);
  });
});
