/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.fn();
vi.mock("@/lib/ai/gemini-call", () => ({
  genAI: { getGenerativeModel: () => ({ generateContent: (prompt: unknown) => generateContent(prompt) }) },
  withTimeout: <T,>(p: Promise<T>) => p,
}));
vi.mock("@/lib/ai/gemini-cost", () => ({ geminiCostUsd: () => 0.0004, recordGeminiUsage: () => {} }));

const { askForDrives } = await import("./drive-question");

const hops = [
  { from: "Oslo", to: "Bergen" },
  { from: "Bergen", to: "Ålesund" },
];
const answer = (drives: unknown) => ({ response: { text: () => JSON.stringify({ drives }), usageMetadata: {} } });

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});
afterEach(() => {
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("the question of how long each drive takes", () => {
  it("names each hop and reads its minutes by its number", async () => {
    generateContent.mockResolvedValueOnce(answer([{ n: 2, minutes: 480 }, { n: 1, minutes: 420 }]));
    const { minutes, costUsd } = await askForDrives(hops);
    expect(generateContent.mock.calls[0][0]).toContain("1. Oslo to Bergen\n2. Bergen to Ålesund");
    expect([...minutes]).toEqual([["Bergen > Ålesund", 480], ["Oslo > Bergen", 420]]);
    expect(costUsd).toBe(0.0004);
  });

  it("leaves out what isn't a hop and a number of minutes", async () => {
    generateContent.mockResolvedValueOnce(answer([{ n: 3, minutes: 60 }, { n: 1, minutes: "7 hours" }, { n: 2, minutes: 0 }, null, { minutes: 90 }]));
    expect((await askForDrives(hops)).minutes.size).toBe(0);
    generateContent.mockResolvedValueOnce(answer("none"));
    expect((await askForDrives(hops)).minutes.size).toBe(0);
  });

  it("asks nothing with no hop or no key, and a failure leaves every drive to the estimate", async () => {
    expect(await askForDrives([])).toEqual({ minutes: new Map(), costUsd: 0 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    generateContent.mockRejectedValueOnce(new Error("fetch failed"));
    expect(await askForDrives(hops)).toEqual({ minutes: new Map(), costUsd: 0 });
    delete process.env.GOOGLE_AI_API_KEY;
    expect(await askForDrives(hops)).toEqual({ minutes: new Map(), costUsd: 0 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});
