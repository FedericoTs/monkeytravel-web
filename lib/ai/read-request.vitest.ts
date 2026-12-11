/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import { askForReading, readingQuestion } from "./read-request";

describe("readingQuestion", () => {
  it("quotes the request, dates it and asks for names in the traveller's language", () => {
    const q = readingQuestion("Recife 6 dias com a família", "2026-11-10", "pt");
    expect(q).toContain('"""\nRecife 6 dias com a família\n"""');
    expect(q).toContain("Today is 2026-11-10, a Tuesday.");
    expect(q).toContain("as Google Maps names it in Portuguese");
  });

  it("asks for dates only for a day of the month or a holiday named, the end being the trip's last day: a month alone is no dates", () => {
    const q = readingQuestion("Madrid to Granada, a week in April", "2026-11-10", "en");
    expect(q).toContain("only when they give a day of the month or name a holiday (Christmas, New Year's Eve, Easter, in any language)");
    expect(q).toContain("a holiday among the trip's days");
    expect(q).toContain("the end date being the trip's last day (8 days from the 12th end on the 19th)");
    expect(q).toContain("A month alone is no dates: it is month.");
  });
});

describe("askForReading", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("asks nothing without a model key", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    await expect(askForReading("Recife 6 dias com a família", "2026-11-10", "pt")).resolves.toEqual({ answer: null, costUsd: 0 });
  });
});
