import { afterEach, describe, expect, it } from "vitest";
import { ThinkingLevel } from "@/lib/ai/genai-compat";
import { getModelForPurpose, getSiblingModel, thinkingConfigFor, type GeminiModelId, type GeminiPurpose } from "./model-router";

/**
 * Each model gets the thinking setting it accepts: 2.5 models a token budget,
 * later ones a level (they refuse a budget or a level they don't have). The
 * override switches every purpose to a known model and ignores anything else.
 */

afterEach(() => {
  delete process.env.GEMINI_MODEL_OVERRIDE;
});

describe("thinkingConfigFor", () => {
  it("turns thinking off on 2.5 Flash-Lite", () => {
    expect(thinkingConfigFor("gemini-2.5-flash-lite")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor("gemini-2.5-flash-lite", 1024)).toEqual({ thinkingBudget: 1024 });
  });

  it("gives later models their lowest level, and low when some thinking is wanted", () => {
    expect(thinkingConfigFor("gemini-3.5-flash-lite")).toEqual({ thinkingLevel: ThinkingLevel.MINIMAL });
    expect(thinkingConfigFor("gemini-3.6-flash")).toEqual({ thinkingLevel: ThinkingLevel.MINIMAL });
    expect(thinkingConfigFor("gemini-3.1-flash-lite")).toEqual({ thinkingLevel: ThinkingLevel.MINIMAL });
    // 3.8 Flash has no minimal level.
    expect(thinkingConfigFor("gemini-3.8-flash")).toEqual({ thinkingLevel: ThinkingLevel.LOW });
    expect(thinkingConfigFor("gemini-3.5-flash-lite", 1024)).toEqual({ thinkingLevel: ThinkingLevel.LOW });
  });
});

describe("GEMINI_MODEL_OVERRIDE", () => {
  it("switches every purpose to a known model, later ones included", () => {
    process.env.GEMINI_MODEL_OVERRIDE = "gemini-3.5-flash-lite";
    expect(getModelForPurpose("trip-generation")).toBe("gemini-3.5-flash-lite");
    expect(getModelForPurpose("activity-regenerate")).toBe("gemini-3.5-flash-lite");
  });

  it("ignores an unknown model", () => {
    process.env.GEMINI_MODEL_OVERRIDE = "gemini-9-ultra";
    expect(getModelForPurpose("trip-generation")).toBe("gemini-3.5-flash-lite");
    // 2.5 Pro is retired.
    process.env.GEMINI_MODEL_OVERRIDE = "gemini-2.5-pro";
    expect(getModelForPurpose("trip-generation")).toBe("gemini-3.5-flash-lite");
  });

  // Google answers 2.5 Flash with 3.5 Flash-Lite now, which refuses the thinking budget a 2.5 name is sent: pinned
  // as the override, every plan would fail.
  it("ignores 2.5 Flash, which Google retired", () => {
    process.env.GEMINI_MODEL_OVERRIDE = "gemini-2.5-flash";
    expect(getModelForPurpose("trip-generation")).toBe("gemini-3.5-flash-lite");
    expect(getModelForPurpose("route-reading")).toBe("gemini-3.6-flash");
  });

  it("still pins the cheapest model, for a run that should cost nothing", () => {
    process.env.GEMINI_MODEL_OVERRIDE = "gemini-2.5-flash-lite";
    expect(getModelForPurpose("trip-generation")).toBe("gemini-2.5-flash-lite");
  });
});

describe("the models in use", () => {
  const purposes: GeminiPurpose[] = [
    "trip-generation",
    "day-regenerate",
    "activity-regenerate",
    "packing-list",
    "email-parser",
    "trip-title",
    "assistant-optimize",
    "assistant-edits",
    "assistant-chat",
    "anchor-import",
    "request-reading",
    "dinners",
    "transfers",
  ];
  // Both have no shutdown date. 3.1 Flash-Lite has one.
  const lasting = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite"];

  it("keeps every purpose, and its fallback, on a model with no shutdown date", () => {
    for (const purpose of purposes) {
      const model = getModelForPurpose(purpose);
      expect(lasting, purpose).toContain(model);
      expect(lasting, purpose).toContain(getSiblingModel(model));
    }
  });

  // The lite model reads a place asked for on a day as a night there, and a route is offered for a stop.
  it("reads a route told to the assistant on the model that tells a stop from a night", () => {
    expect(getModelForPurpose("route-reading")).toBe("gemini-3.6-flash");
  });

  // The lite model calls open sights shut on a holiday, and the plan then moves or swaps them.
  it("asks which of a plan's holiday dates its sights are shut on of the stronger model", () => {
    expect(getModelForPurpose("holiday-closings")).toBe("gemini-3.6-flash");
  });

  it("keeps a sibling a different model, which also falls back to a lasting one", () => {
    const models: GeminiModelId[] = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"];
    for (const model of models) expect(getSiblingModel(model)).not.toBe(model);
    expect(getSiblingModel("gemini-3.1-flash-lite")).toBe("gemini-3.5-flash-lite");
  });
});
