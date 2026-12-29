/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { composeReply } from "./edit-reply";
import type { DayEdit } from "./edit-validation";
import { claimsItineraryChange } from "./honesty";
import { withoutWrongTotals, withRightDayCosts } from "./total-claims";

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

describe("what a cheaper plan comes to", () => {
  const day = (n: number) => ({ day_number: n, summary: "Cheaper", activities: [] }) as unknown as DayEdit;
  const before = { currency: "USD", perDay: [], total: 260, shown: { currency: "EUR", perDay: [], total: 236 } };
  const base = { lockedDays: [], lengthRefused: false, locale: "en", currentDays: 3, theirs: "make it cheaper, 150 EUR", edits: [day(1), day(2)], costs: before, costsAfter: costs, askedCheaper: true };
  const reply = "I've found cheaper places, closer to your 150 EUR budget.";
  const now = "come to about 180 EUR per person, without hotels and flights. Before, it was about 236 EUR.";

  it("is said after the change, with what it was", () => {
    expect(composeReply({ ...base, reply, autoApplied: true })).toBe(`${reply} With this change, the activities in your plan ${now}`);
    expect(composeReply({ ...base, reply: "Ho trovato posti più economici per te.", locale: "it", autoApplied: true })).toContain("circa 180 EUR a persona, senza hotel e voli. Prima costavano circa 236 EUR.");
  });

  it("is said alone when it was the same, or had no price", () => {
    for (const was of [costs, null]) {
      const text = composeReply({ ...base, reply, costs: was });
      expect(text).toContain("180 EUR");
      expect(text).not.toContain("Before");
    }
  });

  it.each([
    ["they asked for something else", { askedCheaper: false }],
    ["one day of several changed", { edits: [day(1)] }],
    ["the trip gets shorter, its last days still in the sum", { tripLength: 2 }],
    ["the plan has no prices", { costsAfter: null }],
  ])("isn't said when %s", (_, other) => {
    expect(composeReply({ ...base, reply, ...other })).not.toMatch(/180|236/);
  });

  describe("still over what they'd spend", () => {
    const limit = { amount: 150, currency: "EUR" };
    const over = "That is still over the 150 EUR you gave.";
    const say = (reply: string, other = {}) => composeReply({ ...base, limit, reply, autoApplied: true, ...other });

    it("is said after what it comes to, in place of a claim that it fits", () => {
      expect(say(reply)).toBe(`${reply} With this change, the activities in your plan ${now} ${over}`);
      expect(say("I've found cheaper places. It is now within your budget.")).toBe(`I've found cheaper places. With this change, the activities in your plan ${now} ${over}`);
      expect(say("Ho trovato posti più economici per te.", { locale: "it" })).toContain("Prima costavano circa 236 EUR. È ancora sopra il limite di 150 EUR che hai indicato.");
      expect(say("Encontré sitios más baratos.", { locale: "es" })).toContain("Sigue pasando de los 150 EUR que has indicado.");
      expect(say("Achei lugares mais baratos.", { locale: "pt" })).toContain("Ainda passa dos 150 EUR que você indicou.");
    });

    it.each([
      ["en", "That brings the total under your limit of 150 EUR."],
      ["en", "Everything now stays below 150 EUR."],
      ["it", "Il totale delle attività scende ampiamente sotto il tuo limite di 150 euro."],
      ["es", "Ahora todo queda por debajo de los 150 €."],
      ["pt", "Agora fica tudo abaixo do seu limite."],
    ])("goes in place of %s: %s", (locale, claim) => {
      expect(say(`Done. ${claim}`, { locale })).not.toContain(claim);
      expect(say(`Done. ${claim}`, { locale, limit: null })).toContain(claim);
    });

    it("leaves such a sentence about another figure, a shorter trip, or prices that can't be added up", () => {
      const claim = "Everything now stays below 150 EUR.";
      expect(say("Done. Both lunches are now below 20 EUR.")).toContain("Both lunches are now below 20 EUR.");
      expect(say(`Done. ${claim}`, { tripLength: 2 })).toContain(claim);
      expect(say(`Done. ${claim}`, { askedCheaper: false })).toContain(claim);
    });

    it("is said for one day of several too, and after a right total of the reply's own", () => {
      expect(say(reply, { edits: [day(1)] })).toContain(`${now} ${over}`);
      expect(say("I've found cheaper places. It now comes to about 180 EUR in total.")).toBe(`I've found cheaper places. It now comes to about 180 EUR in total. ${over}`);
    });

    it("isn't said twice, nor of a plan within it, a shorter trip, or prices that can't be added up", () => {
      const own = "I've found cheaper places. It comes to 180 EUR in total, still over your 150 EUR.";
      expect(say(own)).toBe(own);
      expect(say(reply, { limit: { amount: 200, currency: "EUR" } })).not.toContain("still over");
      expect(say(reply, { limit: null })).not.toContain("still over");
      expect(say(reply, { tripLength: 2 })).not.toContain("still over");
      expect(say(reply, { askedCheaper: false })).not.toContain("still over");
    });
  });

  it("is said for a plan of one day", () => {
    expect(composeReply({ ...base, reply, edits: [day(1)], currentDays: 1 })).toContain(now);
  });

  it("replaces a total too far off for someone with a budget, which another change keeps", () => {
    const reply = "I've found cheaper places. It now comes to about 165 EUR in total.";
    expect(composeReply({ ...base, reply })).toContain(now);
    expect(composeReply({ ...base, reply })).not.toContain("165");
    expect(composeReply({ ...base, reply, askedCheaper: false, autoApplied: true })).toBe(reply);
  });

  it.each(["It now comes to about 185 EUR in total.", "That is about 360 EUR in total for two."])("isn't said again after %s", (total) => {
    expect(composeReply({ ...base, reply: `I've found cheaper places. ${total}` })).not.toContain("236 EUR");
  });

  it.each(["Your budget is 150 EUR in total.", "Day 2 is now 40 EUR in total.", "Is 180 EUR in total fine?"])("is still said after %s", (other) => {
    expect(composeReply({ ...base, reply: `I've found cheaper places. ${other}` })).toContain(now);
  });

  it("is said once in place of a wrong total, a claim that it fits, or figures that never came", () => {
    for (const reply of ["I've found cheaper places. It is now about 90 EUR in total.", "I've found cheaper places. It is well within your budget. It is about 90 EUR in total."]) {
      expect(composeReply({ ...base, reply, autoApplied: true })).toBe(`I've found cheaper places. With this change, the activities in your plan ${now}`);
    }
    expect(composeReply({ ...base, reply: "It is well within your budget.", budgetUnshown: true })).toBe(`With this change, the activities in your plan ${now}`);
    expect(composeReply({ ...base, reply: "Here's how the revised costs look for your trip:" })).toContain(now);
  });

  it("comes before a list left without its lead, after any other, and the list has the plan's figures", () => {
    const after = { currency: "EUR", perDay: [1, 2, 3].map((day) => ({ day, amount: 60 })), total: 180 };
    const said = { ...base, costs: { currency: "EUR", perDay: [], total: 236 }, costsAfter: after, autoApplied: true };
    const sum = `With this change, the activities in your plan ${now}`;
    const days = "- Day 1: 60 EUR\n- Day 2: 60 EUR";
    expect(composeReply({ ...said, reply: `It is well within your budget.\n${days.replace("2: 60", "2: 20")}`, budgetUnshown: true })).toBe(`${sum}\n${days}`);
    expect(composeReply({ ...said, reply: `I've found cheaper places.\n${days}` })).toBe(`I've found cheaper places.\n${days}\n${sum}`);
  });
});

describe("the other changes' replies", () => {
  const costsAfter = { currency: "EUR", perDay: [{ day: 1, amount: 60 }], total: 180 };
  it("keep a day's cost and the budget's note as they were", () => {
    const edit = { day_number: 1, summary: "", activities: [] } as unknown as DayEdit;
    const base = { lockedDays: [], lengthRefused: false, locale: "en", currentDays: 3, theirs: "", edits: [edit], costsAfter, autoApplied: true };
    expect(composeReply({ ...base, reply: "Lunch moved.\n- Day 1: 20 EUR" })).toBe("Lunch moved.\n- Day 1: 20 EUR");
    expect(composeReply({ ...base, reply: "It is well within your budget.", budgetUnshown: true })).toMatch(/^I can't say yet/);
  });
});

describe("a list of what each day costs", () => {
  const perDay = [30, 36, 25].map((amount, i) => ({ day: i + 1, amount }));
  const list = { currency: "EUR", perDay, total: 91 };
  const said = "Day 1: 30 EUR\nDay 2: 25 EUR\nDay 3: 20 EUR";

  it.each([
    [said, "Day 1: 30 EUR\nDay 2: 36 EUR\nDay 3: 25 EUR"],
    ["Cheaper now:\n- Giorno 1: ~€50\n- Giorno 2: circa €36.\nEnjoy.", "Cheaper now:\n- Giorno 1: ~€30\n- Giorno 2: circa €36.\nEnjoy."],
    ["- Día 2: 50,50 euros por persona", "- Día 2: 36 euros por persona"],
  ])("gets the plan's figures when one is wrong: %j", (reply, right) => {
    expect(withRightDayCosts(reply, list)).toBe(right);
  });

  it.each([
    "Day 1: 30 EUR\nDay 2: 35 EUR\nDay 3: 25 EUR",
    "Day 1: 60 EUR\nDay 2: 72 EUR\nDay 3: 50 EUR",
    "- Day 2: lunch at the market for 12 EUR",
    "- Day 2: 12 EUR instead of 40 EUR",
    "- Day 9: 12 EUR",
    "- Day 2: 12 GBP",
    "Day 2 has a 12 EUR lunch.",
  ])("stays when it is right, for more of them, or something else: %j", (reply) => {
    expect(withRightDayCosts(reply, list)).toBe(reply);
  });

  it("reads the currency they see", () => {
    const shown = { currency: "USD", perDay: perDay.map((d) => ({ ...d, amount: 100 })), total: 300, shown: list };
    expect(withRightDayCosts("Day 2: 55 EUR", shown)).toBe("Day 2: 36 EUR");
    expect(withRightDayCosts("Day 2: $50", shown)).toBe("Day 2: $100");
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
