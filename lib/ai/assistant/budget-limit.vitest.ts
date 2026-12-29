import { describe, expect, it } from "vitest";
import { limitPassed, statedLimit } from "./budget-limit";

/** The most a traveller says the trip may cost, and whether a plan goes over it. */

describe("the most they'd spend", () => {
  it.each([
    ["My budget is 150 euros in total", 150, "EUR"],
    ["make it under 5k", 5000, null],
    ["Under 4,500 please", 4500, null],
    ["Keep everything below $800 per person.", 800, "USD"],
    ["we can spend at most 1.200 € for two", 1200, "EUR"],
    ["SGD1500 budget, can you do it?", 1500, "SGD"],
    ["budget of 900 aud", 900, "AUD"],
    ["Cheaper please, 600 EUR max", 600, "EUR"],
    ["Quiero todo más barato, máximo 160 €", 160, "EUR"],
    ["mi presupuesto es de 300", 300, null],
    ["Rendilo più economico, al massimo 400 euro", 400, "EUR"],
    ["il budget è di 2mila euro", 2000, "EUR"],
    ["O orçamento é de R$ 3.000 no total", 3000, "BRL"],
    ["our budget is 20k rs", 20000, "INR"],
    ["a budget of 500 for 2", 500, null],
    ["Budget 1500. Max 1500!", 1500, null],
  ])("%s", (message, amount, currency) => {
    expect(statedLimit(message)).toEqual({ amount, currency });
  });

  it.each([
    "make it cheaper",
    "activities for under 18s",
    "nothing under 2 hours away",
    "at most 3 stops a day",
    "max 1000 steps between stops",
    "a walk of less than 2 km",
    "be back before 18:00, max 19:30",
    "a hotel under 100 euros",
    "Dinner for at most 30 €",
    "cene sotto i 25 euro",
    "Make day 2 cheaper, max 50 euros",
    "our budget is 80 euros per day",
    "un presupuesto de 60 € al día",
    "I paid 300 euros for the tickets",
    "my budget is 500 or 800 euros",
    "Max 500 euros. OK, max 600 euros",
    "make it 300 euros cheaper",
    "We spent 150 euros. Add a museum",
    "budget travel in 2027 style with 2 kids",
    "Lower the budget",
  ])("isn't in %j", (message) => {
    expect(statedLimit(message)).toBeNull();
  });
});

describe("a plan over it", () => {
  const costs = { currency: "USD", perDay: [], total: 200, shown: { currency: "EUR", perDay: [], total: 180 } };

  it("is one whose activities for one person already cost more, in the currency of the figure", () => {
    expect(limitPassed({ amount: 150, currency: "EUR" }, costs)).toEqual({ amount: 150, currency: "EUR" });
    expect(limitPassed({ amount: 150, currency: null }, costs)).toEqual({ amount: 150, currency: "EUR" });
    expect(limitPassed({ amount: 190, currency: "USD" }, costs)).toEqual({ amount: 190, currency: "USD" });
    expect(limitPassed({ amount: 190, currency: null }, { ...costs, shown: undefined })).toEqual({ amount: 190, currency: "USD" });
  });

  it("isn't one near it or under it, nor in a currency its prices aren't in", () => {
    expect(limitPassed({ amount: 176, currency: "EUR" }, costs)).toBeNull();
    expect(limitPassed({ amount: 190, currency: "EUR" }, costs)).toBeNull();
    expect(limitPassed({ amount: 50, currency: "GBP" }, costs)).toBeNull();
    expect(limitPassed(null, costs)).toBeNull();
    expect(limitPassed({ amount: 50, currency: null }, null)).toBeNull();
  });
});
