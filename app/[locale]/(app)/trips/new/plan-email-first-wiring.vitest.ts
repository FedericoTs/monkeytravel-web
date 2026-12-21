/** @vitest-environment node */
/**
 * A signed-out planner's main button is Save. The draw that tried "Email me this plan" in its place is over: no
 * arm is drawn or counted, the bars are given none, and emailing the plan stays the quiet action beside Save
 * (tested in components/wizard/ResultActionBars). Asserted against the source: the planner is too big to render
 * for one branch.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { EXPERIMENTS, experimentByKey } from "@/lib/experiments/registry";

const read = (...parts: string[]) => readFileSync(join(__dirname, ...parts), "utf8").replace(/\r/g, "");
const SRC = read("NewTripWizard.tsx");
const BARS = read("../../../../../components/wizard/ResultActionBars.tsx");
const BUTTON = read("../../../../../components/wizard/WizardSaveButton.tsx");
const WORKFLOWS = ["e2e-public.yml", "e2e-signed-in.yml"].map((file) => read("../../../../../.github/workflows", file));

describe("the plan's main button for a signed-out planner", () => {
  it("draws no arm and counts no one", () => {
    expect(SRC).not.toContain("PLAN_EMAIL_FIRST");
    expect(SRC).not.toContain("exp_plan_email_first");
    expect(SRC).not.toContain("emailFirst");
    expect(experimentByKey("plan_email_first")).toBeUndefined();
    expect(EXPERIMENTS.map((experiment) => experiment.key)).not.toContain("plan_email_first");
  });

  it("is Save in both bars, with no way to put emailing in its place", () => {
    expect(BARS).not.toContain("emailFirst");
    expect(BARS).not.toContain("onEmail");
    expect(BUTTON).not.toContain("onEmail");
    expect(BARS.split("<WizardSaveButton").length - 1).toBe(2);
  });

  it("still offers the plan by email as the quiet action while it can be emailed", () => {
    expect(BARS.split("{canEmailPlan && (").length - 1).toBe(2);
    expect(BARS).toContain('{t("wizard.kept.emailPill")}');
    expect(BARS).toContain('{t("wizard.kept.emailAction")}');
  });

  it("has no switch left in the browser tests", () => {
    for (const workflow of WORKFLOWS) expect(workflow).not.toContain("NEXT_PUBLIC_EXP_PLAN_EMAIL_FIRST");
  });
});
