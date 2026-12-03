/** @vitest-environment node */
/**
 * What a link filled in (days, month, budget, vibes, must-dos) is sent to PostHog once, when the planner opens. PostHog
 * loads only when the browser is idle, after that: the event waits for it (onPostHogReady) instead of going to an SDK
 * that isn't there yet and being dropped, and for the page to be seen (whenSeen: a tab the browser restores in the
 * background is no visit). Asserted against the source: the planner is too big to render for one event.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const SRC = readFileSync(join(__dirname, "NewTripWizard.tsx"), "utf8").replace(/\r/g, "");

describe("the link's prefill event", () => {
  it("waits for PostHog to load, and for the page to be seen, before it is sent", () => {
    expect(SRC).toMatch(/return whenSeen\(\(\) => onPostHogReady\(\(ph\) => ph\.capture\("wizard_prefilled_from_article", prefilled\)\)\);/);
    expect(SRC).not.toContain('posthog?.capture("wizard_prefilled_from_article"');
  });

  it("names a host's link and a planner page's as where they came from, beside the other links that fill the planner", () => {
    const sources = /const prefillSource = [^;]+;/.exec(SRC)?.[0] ?? "";
    for (const from of ["trip", "check", "match", "place", "host", "planner"]) expect(sources, from).toContain(`from === "${from}"`);
    expect(sources).toMatch(/\?\s*from\s*:\s*"article"/);
  });
});

describe("a stay a link carries", () => {
  // The effect that applies what a link filled in, up to where it reports it.
  const applied = SRC.slice(SRC.indexOf("const { days, budget, vibes, mustDos: mustDosToKeep"), SRC.indexOf("const prefilled = {"));

  it("goes into the stay as words, with its spot only when the link has one", () => {
    expect(applied).toContain("stay: stayToKeep = null, stayAt = null } = prefilledTripShape;");
    expect(applied).toContain("if (stayToKeep) setStay(stayAt ? { name: stayToKeep, coordinates: stayAt } : { name: stayToKeep });");
  });

  it("is enough on its own for the link to be applied", () => {
    expect(applied).toContain("if (!days && !budget && vibes.length === 0 && mustDosToKeep.length === 0 && !month && !stayToKeep) return;");
  });
});
