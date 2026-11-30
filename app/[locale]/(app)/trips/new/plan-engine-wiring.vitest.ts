/** @vitest-environment node */
/**
 * The plan_engine experiment's wiring in the planner (the engine is tested in lib/ai/plan-from-facts and
 * lib/ai/write-from-facts, the route's choice in app/api/ai/generate/stream/engine): the arm is drawn once per
 * browser with its link and switch, goes with the request (lib/wizard/generation-request.ts sends it only for a long
 * trip to one place that streams), and the browser is counted when such a trip is sent, where the arms first differ.
 * Asserted against the source: the planner is too big to render for one branch.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { PLAN_ENGINE, experimentByKey } from "@/lib/experiments/registry";
import { factsEngineFits, askedEngine, PARTS_FROM_DAYS } from "@/lib/ai/plan-engine";
import { PARTS_FROM_DAYS as IN_PARTS_FROM } from "@/lib/ai/plan-in-parts";

const SRC = readFileSync(join(__dirname, "NewTripWizard.tsx"), "utf8").replace(/\r/g, "");
const WORKFLOWS = ["e2e-public.yml", "e2e-signed-in.yml"].map((file) =>
  readFileSync(join(__dirname, "../../../../../.github/workflows", file), "utf8"),
);

describe("how a long trip is written, by the experiment's arm", () => {
  it("is a registered experiment with today's parts as its control", () => {
    expect(experimentByKey("plan_engine")).toBe(PLAN_ENGINE);
    expect(PLAN_ENGINE.arms).toEqual(["parts", "facts"]);
  });

  it("draws the arm with its link and its switch, at random, and shows the control before the browser is known", () => {
    expect(SRC).toMatch(/assignArm\(PLAN_ENGINE, \{\s*asked: searchParams\?\.get\("exp_plan_engine"\),/);
    expect(SRC).toContain("pin: process.env.NEXT_PUBLIC_EXP_PLAN_ENGINE,");
    const draw = SRC.slice(SRC.indexOf("return assignArm(PLAN_ENGINE, {"));
    expect(draw.slice(0, draw.indexOf("});"))).toContain("random: Math.random,");
    const at = SRC.indexOf("useState<Assignment<(typeof PLAN_ENGINE.arms)[number]>>");
    expect(SRC.slice(at, at + 260)).toContain('if (typeof window === "undefined") return { arm: "parts", counted: false };');
  });

  it("sends the arm with the request, and counts the browser when a trip the arms write differently is sent", () => {
    expect(SRC).toContain("engine: planEngineTest.arm,");
    expect(SRC).toContain("if (factsEngineFits(tripSpanDays(startDate, endDate), request.stream)) reportExposure(PLAN_ENGINE, planEngineTest);");
  });

  it("is pinned off in the browser suites, like every draw", () => {
    for (const workflow of WORKFLOWS) expect(workflow).toContain('NEXT_PUBLIC_EXP_PLAN_ENGINE: "off"');
  });

  it("writes from facts only the trips written in parts today: six days or more, streamed", () => {
    expect(PARTS_FROM_DAYS).toBe(6);
    expect(IN_PARTS_FROM).toBe(PARTS_FROM_DAYS);
    expect(factsEngineFits(6, true)).toBe(true);
    expect(factsEngineFits(5, true)).toBe(false);
    expect(factsEngineFits(9, false)).toBe(false);
    expect(askedEngine("facts")).toBe("facts");
    for (const other of ["parts", "FACTS", undefined, null, 1]) expect(askedEngine(other)).toBe("parts");
  });
});
