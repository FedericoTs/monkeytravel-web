import { beforeEach, describe, expect, it, vi } from "vitest";

// The model, as the sight and free-time questions meet it: it answers each numbered line of a question with a place
// named by that line, and fails the questions it is told to, counted in the order they are asked.
const questions: string[] = [];
let failing: number[] = [];
const generateContent = vi.fn(async (question: string) => {
  const asked = questions.push(question) - 1;
  if (failing.includes(asked)) throw new Error("timeout");
  const lines = question.split("\n").filter((line) => /^\d+\. /.test(line));
  const entries = lines.map((line) => ({ n: Number(line.slice(0, line.indexOf("."))), places: [{ name: line }] }));
  const key = question.startsWith("Some days of this trip") ? "gaps" : "replacements";
  return { response: { text: () => JSON.stringify({ [key]: entries }), usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 400 } } };
});
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: { getGenerativeModel: () => ({ generateContent }) },
}));

import { PART, inParts, numberedAsOne } from "@/lib/ai/in-parts";
import { askForSights, type SightRepeat } from "@/lib/ai/repeated-sights";
import { askForGapStops, type LongGap } from "@/lib/ai/long-gaps";

/**
 * A question that asks for three places for each of many items gets an answer cut off before its end, and none of
 * it can be read. So it is asked about a few items at a time, and the answers are put back together.
 */

describe("a list in parts", () => {
  it("is the items in order, at most four to a part", () => {
    expect(PART).toBe(4);
    expect(inParts([])).toEqual([]);
    expect(inParts([1, 2, 3, 4])).toEqual([[1, 2, 3, 4]]);
    expect(inParts([1, 2, 3, 4, 5, 6, 7, 8, 9])).toEqual([[1, 2, 3, 4], [5, 6, 7, 8], [9]]);
  });
});

describe("the parts' answers, as one", () => {
  const parts = [["a", "b", "c", "d"], ["e", "f", "g", "h"], ["i"]];
  type Entry = { n?: unknown; places?: unknown };

  it("number each entry as its item is in the whole list", () => {
    expect(numberedAsOne<Entry>(parts, [[{ n: 2 }], [{ n: 1 }, { n: 4 }], [{ n: 1 }]]).map((e) => e.n)).toEqual([2, 5, 8, 9]);
  });

  it("leave out an entry not numbered as one of its own part's items, and add nothing for a part with no answer", () => {
    const answers = [[{ n: 0 }, { n: 5 }, { n: 1.5 }, { n: "1" }, null, { n: 3, places: ["x"] }], undefined, [{ n: 2 }, { n: 1 }]];
    expect(numberedAsOne<Entry>(parts, answers as unknown as Array<Entry[] | undefined>)).toEqual([{ n: 3, places: ["x"] }, { n: 9 }]);
  });

  it("read an answer that isn't a list as none", () => {
    expect(numberedAsOne<Entry>(parts, ["no list" as unknown as Entry[], [{ n: 1 }]])).toEqual([{ n: 5 }]);
  });
});

const sight = (k: number): SightRepeat => ({
  name: `Sight ${k}`,
  date: "2027-04-07",
  start_time: "10:00",
  type: "landmark",
  near: `Stop ${k}`,
  at: { lat: 35.0, lng: 135.77 },
  city: "Kyoto",
});
const gap = (k: number): LongGap => ({ after: `Stop ${k}`, date: "2027-04-07", from: "13:00", to: "17:00", at: { lat: 35.0, lng: 135.77 }, city: "Kyoto" });
const numbers = (question: string) => question.split("\n").filter((line) => /^\d+\. /.test(line)).map((line) => line.slice(0, line.indexOf(".")));

// Each question and the line of it that names an item: a place for item n names that item's line.
const askers = [
  {
    what: "repeated sights",
    ask: (count: number) =>
      askForSights(Array.from({ length: count }, (_, i) => sight(i + 1)), { language: "en" }).then(({ answer, costUsd }) => ({ entries: answer.replacements ?? [], costUsd })),
    line: (n: number) => `instead of Sight ${n} (`,
  },
  {
    what: "free stretches",
    ask: (count: number) =>
      askForGapStops(Array.from({ length: count }, (_, i) => gap(i + 1)), { language: "en" }).then(({ answer, costUsd }) => ({ entries: answer.gaps ?? [], costUsd })),
    line: (n: number) => `near Stop ${n} (`,
  },
];

describe.each(askers)("the question about $what, asked", ({ ask, line }) => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateContent.mockClear();
    questions.length = 0;
    failing = [];
  });

  it("is asked about a few at a time, all at once, each part numbered from one", async () => {
    await ask(9);
    expect(questions.map(numbers)).toEqual([["1", "2", "3", "4"], ["1", "2", "3", "4"], ["1"]]);
    questions.length = 0;
    await ask(4);
    expect(questions.map(numbers)).toEqual([["1", "2", "3", "4"]]);
  });

  it("puts each place on its own item, whichever part it was asked in", async () => {
    const { entries } = await ask(9);
    expect(entries.map((e) => e.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const entry of entries) expect((entry.places as Array<{ name: string }>)[0].name).toContain(line(entry.n as number));
  });

  it("still has the other parts' places when one part's question fails, and counts what the answered ones cost", async () => {
    const all = (await ask(9)).costUsd;
    failing = [4];
    const { entries, costUsd } = await ask(9);
    expect(entries.map((e) => e.n)).toEqual([1, 2, 3, 4, 9]);
    expect(all).toBeGreaterThan(0);
    expect(costUsd).toBeCloseTo((all * 2) / 3, 10);
  });

  it("is not asked with nothing to ask, or with no key", async () => {
    expect(await ask(0)).toEqual({ entries: [], costUsd: 0 });
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect(await ask(9)).toEqual({ entries: [], costUsd: 0 });
    expect(generateContent).not.toHaveBeenCalled();
  });
});
