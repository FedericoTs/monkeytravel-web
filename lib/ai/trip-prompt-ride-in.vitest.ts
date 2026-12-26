import { describe, expect, it } from "vitest";
import { buildUserPrompt } from "./trip-prompt";
import type { TripCreationParams } from "@/types";

/** A later city of a route begins its first day when the ride from the one before gets in (lib/ai/multi-city.ts). */

const edinburgh = (at: string, mode: NonNullable<TripCreationParams["arrivesBy"]>["mode"] = "train") =>
  buildUserPrompt({
    destination: "Edinburgh",
    startDate: "2027-03-12",
    endDate: "2027-03-13",
    budgetTier: "balanced",
    pace: "moderate",
    vibes: ["cultural"],
    interests: [],
    arrivesBy: { from: "London", mode, at },
  } as TripCreationParams);

describe("a route city's first day", () => {
  it("begins half an hour after the ride gets in, with lunch near where they arrive when that is by half past two", () => {
    expect(edinburgh("13:15")).toContain(
      "Travel days: They reach Edinburgh on day 1 by train from London, in at about 13:15: plan nothing that day before about 13:45, then lunch near where they arrive, and the afternoon."
    );
    expect(edinburgh("14:00")).toContain("plan nothing that day before about 14:30, then lunch near where they arrive");
  });

  it("is a light afternoon and dinner after a later ride, dinner only in the evening, and only the arrival at night", () => {
    expect(edinburgh("15:00", "flight")).toContain(
      "They reach Edinburgh on day 1 by plane from London, in at about 15:00: plan nothing that day before about 15:30, then a light afternoon, and dinner."
    );
    expect(edinburgh("19:00", "bus")).toContain("by bus from London, in at about 19:00: plan only dinner that day, close to where they're staying.");
    expect(edinburgh("21:30", "ferry")).toContain("by ferry from London, in at about 21:30: plan nothing that day but the arrival and the check-in.");
  });

  // Seen on real trips through several cities: "Train to Milan", then a stop of its own at "Milano Centrale Railway
  // Station" for an hour, the time the plan had for the way on to where they stay.
  it("says the ride and getting in are already on the day, so the plan gives neither a stop", () => {
    expect(edinburgh("13:15")).toContain(
      "then lunch near where they arrive, and the afternoon. The ride and getting in at the station are already on the day: plan no stop for either."
    );
    expect(edinburgh("15:00", "flight")).toContain(
      "then a light afternoon, and dinner. The ride and getting in at the airport are already on the day: plan no stop for either."
    );
    expect(edinburgh("19:00", "bus")).toContain(
      "close to where they're staying. The ride and getting in at the bus station are already on the day: plan no stop for either."
    );
    expect(edinburgh("21:30", "ferry")).toContain(
      "but the arrival and the check-in. The ride and getting in at the port are already on the day: plan no stop for either."
    );
    expect(edinburgh("13:15", "ground")).toContain("and the afternoon. The ride is already on the day: plan no stop for it.");
    expect(edinburgh("13:15", "ground")).not.toContain("getting in at");
  });

  it("says nothing of a ride to a city the trip begins in", () => {
    const first = buildUserPrompt({
      destination: "London",
      startDate: "2027-03-10",
      endDate: "2027-03-11",
      budgetTier: "balanced",
      pace: "moderate",
      vibes: ["cultural"],
      interests: [],
    } as TripCreationParams);
    expect(first).not.toContain("They reach");
  });
});

// Seen on real trips through several cities: a city's last day was over after a "farewell lunch", with no dinner,
// though the ride on is the next morning.
describe("a route city's last day", () => {
  const florence = (over: Partial<TripCreationParams> = {}) =>
    buildUserPrompt({
      destination: "Florence",
      startDate: "2027-03-12",
      endDate: "2027-03-14",
      budgetTier: "balanced",
      pace: "moderate",
      vibes: ["cultural"],
      interests: [],
      ...over,
    } as TripCreationParams);

  it("is a full day with dinner there when the trip rides on the morning after, and the ride isn't planned", () => {
    expect(florence({ ridesOnTo: "Venice" })).toContain(
      "Travel days: They sleep in Florence every night of these days and ride on to Venice the morning after the last one: the last day is no day of leaving, so it has its afternoon, evening and dinner in Florence like the others. The ride on is not on these days: plan no stop for it."
    );
  });

  it("comes after how the first day begins", () => {
    const both = florence({ ridesOnTo: "Venice", arrivesBy: { from: "Rome", mode: "train", at: "11:00" } });
    expect(both.indexOf("They reach Florence on day 1")).toBeGreaterThan(-1);
    expect(both.indexOf("They sleep in Florence")).toBeGreaterThan(both.indexOf("They reach Florence on day 1"));
  });

  it("says nothing of a ride on from the city the trip ends in", () => {
    expect(florence()).not.toContain("ride on to");
  });
});
