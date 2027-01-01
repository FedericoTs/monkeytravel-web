import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { readTripFacts, tripFactsFromMeta, tripFactsLines } from "./trip-facts";
import { travellersLine } from "@/lib/ai/trip-prompt";
import { paceBudgetPromptClause } from "@/lib/trip/pace";

/**
 * The assistant that edits a plan is told who it is for in the planner's own words: an edit to a family's evening
 * gets no bar, a vegetarian's new lunch is vegetarian, a relaxed trip isn't packed by a new day.
 */

describe("readTripFacts", () => {
  it("keeps what each fact may be, and nothing else", () => {
    expect(
      readTripFacts({ tripIntent: "family", childrenAges: ["teen", "under3", "baby"], pace: "relaxed", budgetTier: "premium", dietary: ["vegan", "none"] }),
    ).toEqual({ tripIntent: "family", childrenAges: ["under3", "teen"], pace: "relaxed", budgetTier: "premium", dietary: ["vegan"] });
    expect(readTripFacts({ tripIntent: "aliens", pace: "warp", budgetTier: "free", dietary: "vegan", childrenAges: "teen" })).toEqual({});
    expect(readTripFacts(null)).toEqual({});
    expect(readTripFacts("family")).toEqual({});
  });

  it("keeps children's ages only on a family's trip", () => {
    expect(readTripFacts({ tripIntent: "couple", childrenAges: ["teen"] })).toEqual({ tripIntent: "couple" });
    expect(readTripFacts({ childrenAges: ["teen"] })).toEqual({});
  });

  it("keeps when they arrive and leave, as the planner asks them", () => {
    expect(readTripFacts({ arrival: "evening", departure: "morning" })).toEqual({ arrival: "evening", departure: "morning" });
    expect(readTripFacts({ arrival: "dawn", departure: "night" })).toEqual({});
  });

  it("keeps how they get around only as one of the switch's two ways", () => {
    expect(readTripFacts({ gettingAround: "car" })).toEqual({ gettingAround: "car" });
    expect(readTripFacts({ gettingAround: "transit" })).toEqual({ gettingAround: "transit" });
    expect(readTripFacts({ gettingAround: "bike" })).toEqual({});
  });
});

describe("tripFactsFromMeta (a saved trip)", () => {
  it("reads the trip's own answers", () => {
    expect(
      tripFactsFromMeta({ trip_intent: "family", children_ages: ["3to6"], pace: "active", budget_tier: "budget", dietary: ["halal"] }, null),
    ).toEqual({ tripIntent: "family", childrenAges: ["3to6"], pace: "active", budgetTier: "budget", dietary: ["halal"] });
  });

  it("reads when they arrive and leave", () => {
    expect(tripFactsFromMeta({ arrival: "afternoon", departure: "evening" }, null)).toEqual({ arrival: "afternoon", departure: "evening" });
  });

  it("reads how the owner gets around, set with the trip page's switch, and says nothing of it among who the trip is for", () => {
    const facts = tripFactsFromMeta({ getting_around: "car" }, null);
    expect(facts).toEqual({ gettingAround: "car" });
    expect(tripFactsLines(facts)).toBe("");
  });

  it("takes the budget from the budget column when the meta has none, and nothing from an empty trip", () => {
    expect(tripFactsFromMeta({}, { tier: "premium", total: 3000, currency: "EUR" })).toEqual({ budgetTier: "premium" });
    expect(tripFactsFromMeta({ budget_tier: "budget" }, { tier: "premium" })).toEqual({ budgetTier: "budget" });
    expect(tripFactsFromMeta(null, null)).toEqual({});
  });
});

describe("tripFactsLines", () => {
  it("says who the trip is for in the planner's words, and asks every change to fit", () => {
    const text = tripFactsLines({ tripIntent: "family", childrenAges: ["under3"], pace: "relaxed", budgetTier: "balanced", dietary: ["vegetarian", "gluten-free"] });
    expect(text).toContain("every day you change or add must fit it, unless the traveller asks for something else");
    expect(text).toContain(`- ${travellersLine({ tripIntent: "family", childrenAges: ["under3"] })}`);
    expect(text).toContain("Don't plan bars or late nights as stops.");
    expect(text).toContain("Budget: balanced");
    expect(text).toContain(`Pace: relaxed. A day you plan from scratch: ${paceBudgetPromptClause("relaxed")}.`);
    expect(text).toContain("Diet: Vegetarian (no meat or fish), Gluten-Free.");
    expect(text).toContain("Every place to eat or drink you add must suit it.");
    expect(text.endsWith("\n")).toBe(true);
  });

  it("names only what it knows", () => {
    const couple = tripFactsLines({ tripIntent: "couple" });
    expect(couple).toContain(travellersLine({ tripIntent: "couple" }));
    expect(couple).not.toContain("Budget");
    expect(couple).not.toContain("Pace");
    expect(couple).not.toContain("Diet");
    expect(tripFactsLines({ dietary: ["kosher"] })).not.toContain("Travellers");
  });

  it("says when they arrive and leave in the planner's fixed words", () => {
    const text = tripFactsLines({ arrival: "evening", departure: "morning" });
    expect(text).toContain("every day you change or add must fit it, unless the traveller asks for something else");
    expect(text).toContain("- They arrive on day 1 in the evening: plan only dinner that day, from about 19:30, close to where they're staying.\n");
    expect(text).toContain(
      "- They leave on the last day in the morning: plan only breakfast and the way to the airport or station that day, nothing after about 09:30.\n"
    );
    expect(tripFactsLines({ arrival: "night" })).toContain("They arrive on day 1 late at night");
    expect(tripFactsLines({ arrival: "night" })).not.toContain("They leave");
    expect(tripFactsLines({ departure: "afternoon" })).not.toContain("They arrive");
  });

  it("never lets a diet trip's places be vouched for, and names those the plan says serve pork", () => {
    const days = [
      { day_number: 2, date: "2027-12-21", activities: [{ name: "Man Fu Lou" }, { name: "Huiyuantang Halal Restaurant" }, { name: "Halal & Pork House" }, { name: "Yang's Dumplings", tips: ["Try the original pork Sheng Jian Bao."] }] },
      { day_number: 4, date: "2027-12-23", activities: [{ name: "Grandma's Home", tips: ["Try the braised pork belly."] }] },
    ] as unknown as ItineraryDay[];
    const text = tripFactsLines({ dietary: ["halal"] }, days);
    expect(text).toContain("say that only these have it in their name: Huiyuantang Halal Restaurant (Day 2);");
    expect(text).toContain("never say that all of it does");
    expect(text).toContain("Only when they ask whether the food or a place suits the diet");
    expect(text).toContain("offer to replace them. When they ask for anything else, leave all of this out of the reply.");
    expect(text).toContain("The plan's own notes mention pork at Halal & Pork House (Day 2), Yang's Dumplings (Day 2), Grandma's Home (Day 4): say so plainly, and offer to replace them.");
    expect(text).not.toContain("Man Fu Lou");
    expect(tripFactsLines({ dietary: ["kosher"] }, days.slice(1))).toContain("pork at Grandma's Home (Day 4): say so plainly, and offer to replace it.");

    const vegan = tripFactsLines({ dietary: ["vegan"] }, days);
    expect(vegan).toContain("never say that all of it does");
    expect(vegan).toContain("say that no place in the plan has it in its name;");
    expect(vegan).toContain("offer to replace any they doubt.");
    expect(vegan).not.toContain("mention pork");
    expect(tripFactsLines({ pace: "relaxed" }, days)).not.toContain("kitchens");
  });

  it("is nothing for a trip it knows nothing about", () => {
    expect(tripFactsLines({})).toBe("");
  });
});
