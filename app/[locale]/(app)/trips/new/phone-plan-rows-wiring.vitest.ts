/** @vitest-environment node */
/**
 * A phone reads the plan as rows (the rows are tested in components/trip/StopRow and
 * components/wizard/ResultItinerary.phone). The draw that compared them with the tall cards is over: every phone
 * gets the rows, no arm is drawn or counted, and the rows change only a phone's plan: the day list, where the
 * assistant sits and how it looks, and the closing note's words. Asserted against the source: the planner is too
 * big to render for one branch.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { EXPERIMENTS, experimentByKey } from "@/lib/experiments/registry";

const SRC = readFileSync(join(__dirname, "NewTripWizard.tsx"), "utf8").replace(/\r/g, "");
const WORKFLOWS = ["e2e-public.yml", "e2e-signed-in.yml"].map((file) =>
  readFileSync(join(__dirname, "../../../../../.github/workflows", file), "utf8"),
);

describe("a phone's plan", () => {
  it("is the rows on every phone, and on nothing wider", () => {
    expect(SRC).toContain("const isPhone = useIsPhone();");
    expect(SRC).toContain("const phoneRows = isPhone;");
    expect(SRC).toContain("phoneRows={phoneRows}");
  });

  it("draws no arm and counts no one", () => {
    expect(SRC).not.toContain("PHONE_PLAN_ROWS");
    expect(SRC).not.toContain("exp_phone_plan_rows");
    expect(SRC).not.toContain("phonePlanTest");
    expect(experimentByKey("phone_plan_rows")).toBeUndefined();
    expect(EXPERIMENTS.map((experiment) => experiment.key)).not.toContain("phone_plan_rows");
  });

  it("moves the assistant under the first day in its short look, and nowhere else", () => {
    expect(SRC.split("<AssistantPanelView").length - 1).toBe(1);
    expect(SRC).toContain("compact={phoneRows}");
    expect(SRC).toContain('{!phoneRows && <div className="mb-8">{assistantPanel}</div>}');
    expect(SRC).toContain("afterFirstDay={phoneRows ? <div>{assistantPanel}</div> : undefined}");
  });

  it("leaves the header's tags out above the row of days, which are pills to tap", () => {
    expect(SRC).toContain("tags={phoneRows ? undefined : generatedItinerary.destination.best_for}");
  });

  it("tells a reader of rows to tap a stop, not to press a button the rows don't have", () => {
    expect(SRC).toContain('{phoneRows ? t("wizard.result.aiVerifiedBodyRows") : t("wizard.result.aiVerifiedBody")}');
  });

  it("has no switch left in the browser tests", () => {
    for (const workflow of WORKFLOWS) expect(workflow).not.toContain("NEXT_PUBLIC_EXP_PHONE_PLAN_ROWS");
  });
});
