// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity, ItineraryDay } from "@/types";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("./gemini-call", async (original) => ({
  ...(await original<typeof import("./gemini-call")>()),
  genAI: { getGenerativeModel: () => ({ generateContent }) },
}));
vi.mock("@/lib/prompts", () => ({ getPrompt: async () => "system" }));
vi.mock("@/lib/posthog/llm-analytics", () => ({ captureLLMGeneration: async () => {} }));

import { regenerateSingleActivity, replacementOptions } from "./regenerate-activity";

/** A replacement on a halal or kosher trip: what the model is told of the diet, and what is taken from it. */

const stop = (name: string, more: Partial<Activity> = {}) =>
  ({ name, type: "restaurant", time_slot: "evening", start_time: "18:30", duration_minutes: 90, description: "", location: "Huangpu", tips: [], ...more }) as Activity;
const yangs = stop("Yang's Dumplings");
const params = (dietary?: string[], slot = "18:30") => ({
  destination: "Shanghai, China",
  activityToReplace: { ...yangs, name: `Yang's Dumplings ${slot}` },
  dayContext: { day_number: 2, date: "2027-12-21", activities: [yangs] } as ItineraryDay,
  budgetTier: "balanced" as const,
  existingActivityNames: ["Yang's Dumplings"],
  dietary,
});
const answer = (value: unknown) => ({ response: { text: () => JSON.stringify(value), usageMetadata: undefined } });
const asked = (call = 0) => generateContent.mock.calls[call][0].contents.at(-1).parts[0].text as string;

beforeEach(() => {
  generateContent.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("what the model is told of the diet", () => {
  it("asks for places that are halal themselves, whatever the cuisine of the one they replace", async () => {
    generateContent.mockResolvedValue(answer([stop("Hong Chang Xing")]));
    await replacementOptions({ ...params(["halal", "gluten-free"]), preferences: { similarTo: true } }, 4);
    expect(asked()).toContain("- Diet: halal, gluten-free. A place to eat must suit it");
    expect(asked()).toContain("Only a place that is halal itself and known for it");
    expect(asked()).toContain("the cuisine may differ");
    expect(asked()).not.toContain("similar in type/style");
  });

  it("asks as before for another diet, or none", async () => {
    generateContent.mockResolvedValue(answer([stop("Vegan Junkies")]));
    await replacementOptions({ ...params(["vegan"]), preferences: { similarTo: true } }, 4);
    await replacementOptions(params(), 4);
    expect(asked(0)).toContain("- Diet: vegan.");
    expect(asked(0)).not.toContain("known for it:");
    expect(asked(0)).toContain("similar in type/style");
    expect(asked(1)).not.toContain("- Diet:");
  });
});

describe("one activity swapped by its owner", () => {
  const pork = stop("Grandma's Home", { tips: ["Try the braised pork belly."] });

  it("asks again when the new place's own words name pork on a halal trip", async () => {
    generateContent.mockResolvedValueOnce(answer(pork)).mockResolvedValueOnce(answer(stop("Hong Chang Xing")));
    expect((await regenerateSingleActivity(params(["halal"], "a"))).name).toBe("Hong Chang Xing");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("takes the same place on a trip whose diet allows it", async () => {
    generateContent.mockResolvedValueOnce(answer(pork));
    expect((await regenerateSingleActivity(params([], "b"))).name).toBe("Grandma's Home");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("puts in nothing rather than pork when asked twice in vain", async () => {
    generateContent.mockImplementation(async () => answer(pork));
    await expect(regenerateSingleActivity(params(["halal"], "c"))).rejects.toThrow();
  });
});
