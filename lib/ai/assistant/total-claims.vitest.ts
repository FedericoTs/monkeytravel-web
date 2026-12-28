/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { composeReply } from "./edit-reply";
import type { DayEdit } from "./edit-validation";
import { claimsItineraryChange } from "./honesty";
import { withoutWrongTotals } from "./total-claims";

const costs = { currency: "USD", perDay: [], total: 200, shown: { currency: "EUR", perDay: [], total: 180 } };
const kept = (reply: string, theirs = "") => withoutWrongTotals(reply, costs, theirs) === reply;

describe("a total the reply gives for the plan", () => {
  it.each([
    "It now comes to about 90 EUR in total.",
    "The new total is around $100.",
    "Hotel and activities now come to about 100 EUR in total for two.",
    "Hotel e attività ora ammontano a circa €100 in totale.",
    "En total son unos 90 euros.",
    "No total, são cerca de 1.000,50 EUR para dois.",
    "Altogether that is 270 EUR.",
  ])("goes when the plan's prices don't add up to it: %s", (reply) => {
    const wrong = reply.includes("1.000,50") ? reply.replace("1.000,50", "100,50") : reply;
    expect(withoutWrongTotals(`Done! ${wrong} Enjoy.`, costs, "")).toBe("Done! Enjoy.");
  });

  it.each([
    "It comes to about 185 EUR in total.",
    "The total is 180.50 EUR.",
    "The total is around $200 per person.",
    "That is about 350 EUR in total for two.",
    "The total is about 1,440 EUR for eight.",
    "With the hotel, expect about 270 EUR in total.",
    "Day 2 now costs 40 EUR in total.",
    "Is 90 EUR in total what you had in mind?",
    "That is 90 EUR for the tower.",
    "The total is about 90 GBP.",
    "The tower costs 90 EUR. The total is about 180 EUR.",
    "The tower is 40 EUR, so about 185 EUR in total.",
    "The total is 940 MYR (182 EUR).",
  ])("stays when it is right, or can't be checked: %s", (reply) => {
    expect(kept(reply)).toBe(true);
  });

  const perDay = [1, 2, 3].map((day) => ({ day, amount: 60 }));
  const threeDays = { currency: "EUR", perDay, total: 180 };
  it.each([
    "Day 1 is now ~40 EUR, Day 2 is ~30 EUR, and Day 3 is ~30 EUR, bringing the total to about 100 EUR.",
    "Il giorno 1 costa 40 EUR, il giorno 2 30 EUR e il giorno 3 30 EUR, per un totale di 100 EUR.",
  ])("is checked after a list of every day's cost: %s", (reply) => {
    expect(withoutWrongTotals(`Done! ${reply}`, threeDays, "")).toBe("Done!");
    const right = reply.replace("100 EUR", "180 EUR");
    expect(withoutWrongTotals(right, threeDays, "")).toBe(right);
  });

  it("is a few days' own when the list leaves one out", () => {
    const some = "Day 1 is now 60 EUR and Day 2 is 60 EUR, bringing the total to 120 EUR.";
    expect(withoutWrongTotals(some, threeDays, "")).toBe(some);
  });

  it("is not their own figure said back", () => {
    expect(kept("I kept your budget of 320 EUR in total in mind.", "we have 320€ in total")).toBe(true);
    expect(kept("I kept to 320 EUR in total, now about 90 EUR.", "we have 320€ in total")).toBe(false);
  });

  it("is not checked for a plan without prices", () => {
    expect(withoutWrongTotals("It comes to 90 EUR in total.", null, "")).toBe("It comes to 90 EUR in total.");
  });
});

describe("the reply sent", () => {
  const edit = { day_number: 1, summary: "Cheaper lunch", activities: [] } as unknown as DayEdit;
  const base = { lockedDays: [], lengthRefused: false, locale: "en", currentDays: 3, theirs: "" };

  it("gives the changed plan's own figure in place of a wrong total", () => {
    const text = composeReply({ ...base, reply: "I swapped the lunch on Day 1. It is now about 90 EUR in total.", edits: [edit], costs: null, costsAfter: costs });
    expect(text).toContain("I swapped the lunch on Day 1.");
    expect(text).not.toContain("90 EUR");
    expect(text).toContain("180 EUR");
  });

  it("takes a claim that it fits their budget with it", () => {
    const text = composeReply({ ...base, reply: "Lunch is cheaper now. It is well within your budget. It is about 90 EUR in total.", edits: [edit], costs: null, costsAfter: costs });
    expect(text).toContain("Lunch is cheaper now.");
    expect(text).not.toMatch(/within your budget|90 EUR/);
    expect(text).toContain("180 EUR");
  });

  it("does the same when nothing was changed", () => {
    expect(composeReply({ ...base, reply: "The plan costs about 90 EUR in total.", edits: [], costs, costsAfter: costs })).toMatch(/^[^9]*180 EUR/);
    expect(composeReply({ ...base, reply: "The plan costs about 180 EUR in total.", edits: [], costs, costsAfter: costs })).toBe("The plan costs about 180 EUR in total.");
  });
});

describe("a change said after a look at the plan", () => {
  it.each([
    "I've reviewed and condensed the activities.",
    "I have reviewed your whole itinerary and condensed the busiest days.",
    "I went through your plan and moved the museum.",
    "He revisado tu plan y condensado las actividades.",
    "Ho rivisto il programma e ridotto le tappe.",
    "Revisei o roteiro e reduzi as paradas.",
  ])("is a claim of a change: %s", (reply) => {
    expect(claimsItineraryChange(reply)).toBe(true);
  });

  it.each([
    "I've reviewed your plan and it looks good.",
    "I've checked the hours. Want me to move it and add a lunch?",
    "He revisado tu plan y está muy bien.",
    "Ho controllato gli orari e sono corretti.",
    "Revisei o roteiro e está ótimo.",
  ])("is no claim: %s", (reply) => {
    expect(claimsItineraryChange(reply)).toBe(false);
  });
});
