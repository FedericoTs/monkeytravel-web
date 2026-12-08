/** @vitest-environment node */
/**
 * The plan_email_first experiment's wiring in the planner (its two bars are tested in components/wizard/
 * ResultActionBars): the arm is drawn once per browser with its link and switch, recorded when a signed-out
 * planner's plan can be emailed, and handed to the bars. Asserted against the source: the planner is too big to
 * render for one branch.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { EXPERIMENTS, PLAN_EMAIL_FIRST, experimentByKey } from "@/lib/experiments/registry";

const SRC = readFileSync(join(__dirname, "NewTripWizard.tsx"), "utf8").replace(/\r/g, "");
const COUNTED = "if (hasResult && isAuthenticated === false && keptPlan) reportExposure(PLAN_EMAIL_FIRST, emailFirstTest);";

describe("the plan-email draw in the planner", () => {
  it("draws the arm with its link and its switch, on its own", () => {
    expect(SRC).toMatch(/assignArm\(PLAN_EMAIL_FIRST, \{\s*asked: searchParams\?\.get\("exp_plan_email_first"\),/);
    expect(SRC).toContain("pin: process.env.NEXT_PUBLIC_EXP_PLAN_EMAIL_FIRST,");
    const draw = SRC.slice(SRC.indexOf("return assignArm(PLAN_EMAIL_FIRST, {"));
    expect(draw.slice(0, draw.indexOf("});"))).toContain("random: Math.random,");
  });

  it("records a counted browser's arm once a signed-out planner's plan can be emailed, where the arms first differ", () => {
    expect(SRC).toContain(COUNTED);
  });

  it("reads the kept plan after it is made: before, the page would stop on its first plan", () => {
    expect(SRC.indexOf(COUNTED)).toBeGreaterThan(SRC.indexOf("const { kept: keptPlan, adoptOpened: adoptOpenedPlan } = useKeptPlan({"));
  });

  it("hands the arm to the plan's bars", () => {
    expect(SRC).toContain('emailFirst={emailFirstTest.arm === "email"}');
  });

  it("is an experiment the exposure route accepts, with today's Save as its control", () => {
    expect(experimentByKey("plan_email_first")).toBe(PLAN_EMAIL_FIRST);
    expect(PLAN_EMAIL_FIRST.arms[0]).toBe("save");
  });

  it("never runs beside another draw on the plan's save step", () => {
    // The draws on the plan's Save step, by key: save_box_benefits ended when this one began.
    const sameStep = EXPERIMENTS.filter((experiment) => ["save_box_benefits"].includes(experiment.key));
    expect(sameStep).toEqual([]);
    for (const other of sameStep) {
      expect(Date.parse(`${other.reviewBy}T23:59:59Z`), `${other.key} still runs when ${PLAN_EMAIL_FIRST.key} starts`).toBeLessThan(PLAN_EMAIL_FIRST.starts);
    }
  });
});
