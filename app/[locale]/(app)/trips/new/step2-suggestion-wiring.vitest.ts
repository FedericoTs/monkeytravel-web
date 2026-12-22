/** @vitest-environment node */
/**
 * What step 2 starts with in the planner: the season's suggested vibes for everyone, only when no vibe is picked yet,
 * and a tap on another vibe replaces the suggestion. Asserted against the source: the planner is too big to render
 * for one branch.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const SRC = readFileSync(join(__dirname, "NewTripWizard.tsx"), "utf8").replace(/\r/g, "");
const continueAt = SRC.indexOf("const handleContinue = () => {");
const handleContinue = SRC.slice(continueAt, SRC.indexOf("setStep(step + 1);", continueAt));

describe("step 2's starting vibes", () => {
  it("are the season's, only when no vibe is picked yet, and marked as a suggestion", () => {
    expect(continueAt).toBeGreaterThan(-1);
    expect(handleContinue).toContain(
      "if (step === 1 && selectedVibes.length === 0 && seasonalContext && startDate) {",
    );
    expect(handleContinue).toMatch(
      /const seed = seasonalVibeSeed\(seasonalContext, startDate, tripIntent\);\s*if \(seed\.length > 0\) \{\s*setSelectedVibes\(seed\);\s*setVibesSuggested\(true\);/,
    );
  });

  it("are the same for every browser: no arm is drawn or recorded for them", () => {
    expect(SRC).not.toMatch(/step2_default|STEP2_DEFAULT|step2Test/);
    expect(handleContinue).not.toContain("reportExposure");
  });

  it("give way to the first vibe tapped", () => {
    expect(SRC).toContain("vibesSuggested={vibesSuggested}");
    const selector = readFileSync(join(process.cwd(), "components/trip/VibeSelector.tsx"), "utf8").replace(/\r/g, "");
    expect(selector).toMatch(/else if \(suggested\) \{[^}]*onVibesChange\(\[vibeId\]\);/);
  });
});
