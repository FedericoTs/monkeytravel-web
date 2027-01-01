import { describe, it, expect } from "vitest";
import { deriveRefineSuggestions } from "./refine-suggestions";
import { lightenDayRequest } from "./pace";
import type { Activity, ItineraryDay } from "@/types";

function act(name: string, type = "attraction", locked = false, startTime = "10:00"): Activity {
  return {
    name,
    type: type as Activity["type"],
    description: "",
    location: "",
    time_slot: "morning",
    start_time: startTime,
    duration_minutes: 60,
    estimated_cost: { amount: 0, currency: "EUR", tier: "free" },
    tips: [],
    booking_required: false,
    ...(locked ? { locked: true } : {}),
  } as Activity;
}

function day(n: number, activities: Activity[]): ItineraryDay {
  return { day_number: n, date: `2026-09-0${n}`, activities };
}

describe("deriveRefineSuggestions", () => {
  it("flags the busiest day when it is genuinely over-full", () => {
    const s = deriveRefineSuggestions([
      day(1, [act("A"), act("B")]),
      day(2, [act("A"), act("B"), act("C"), act("D"), act("E"), act("F")]),
    ]);
    const busy = s.find((x) => x.key === "busyDay");
    expect(busy).toBeDefined();
    expect(busy!.params).toEqual({ day: 2, count: 6 });
    expect(busy!.prompt).toContain("Day 2");
  });

  it("does NOT invent a busy day on a normally-paced trip", () => {
    const s = deriveRefineSuggestions([
      day(1, [act("A"), act("B"), act("Dinner", "restaurant")]),
      day(2, [act("C"), act("D"), act("Lunch", "restaurant")]),
    ]);
    expect(s.some((x) => x.key === "busyDay")).toBe(false);
  });

  // The chip says what the plan's own packed note says (lib/trip/pace.ts isOverpacked): four sights with lunch and
  // dinner are a normal moderate day, and a day's ride and hotel aren't what it is busy with.
  const meals = [act("Lunch", "restaurant", false, "13:00"), act("Dinner", "restaurant", false, "19:30")];
  const ride = { ...act("Train to Porto", "transport", false, "08:00"), duration_minutes: 180, transport_mode: "train" } as Activity;
  const hotel = act("Hotel", "accommodation", false, "22:00");

  it("calls a day packed only as the app's own pace rule does, meals, rides and the hotel not counted", () => {
    const fourAndMeals = day(1, [act("A"), act("B"), act("C"), act("D"), ...meals]);
    expect(deriveRefineSuggestions([fourAndMeals]).some((x) => x.key === "busyDay")).toBe(false);
    const rideDay = day(1, [ride, act("A"), act("B"), ...meals, hotel]);
    expect(deriveRefineSuggestions([rideDay]).some((x) => x.key === "busyDay")).toBe(false);
  });

  it("counts a packed day's own stops, as the note does: not the ride there or the hotel", () => {
    const packed = day(1, [ride, act("A"), act("B"), act("C"), act("D"), act("E"), hotel]);
    expect(deriveRefineSuggestions([packed]).find((x) => x.key === "busyDay")?.params).toEqual({ day: 1, count: 5 });
  });

  it("follows the trip's pace: four sights are a packed relaxed day and a normal moderate one", () => {
    const four = [day(1, [act("A"), act("B"), act("C"), act("D")])];
    expect(deriveRefineSuggestions(four, 3, "relaxed").find((x) => x.key === "busyDay")?.params).toEqual({ day: 1, count: 4 });
    expect(deriveRefineSuggestions(four, 3, "moderate").some((x) => x.key === "busyDay")).toBe(false);
    expect(deriveRefineSuggestions(four).some((x) => x.key === "busyDay")).toBe(false);
  });

  it("names the packed day with the most hours planned, and asks as the plan's own packed note does", () => {
    const long = (name: string) => ({ ...act(name), duration_minutes: 150 }) as Activity;
    const manyShort = day(1, [act("A"), act("B"), act("C"), act("D"), act("E"), act("F"), act("G")]);
    const fewLong = day(2, [long("P"), long("Q"), long("R"), long("S"), long("T")]);
    const busy = deriveRefineSuggestions([manyShort, fewLong]).find((x) => x.key === "busyDay");
    expect(busy?.params).toEqual({ day: 2, count: 5 });
    expect(busy?.prompt).toBe(lightenDayRequest(2, fewLong.activities));
    expect(busy?.prompt).toBe("Day 2 has 5 stops and about 13 hours planned, which feels packed. Make it more relaxed.");
  });

  it("spots a day with nowhere to eat", () => {
    const s = deriveRefineSuggestions([
      day(1, [act("Museum"), act("Park"), act("Dinner at Trattoria")]),
      day(2, [act("Castle"), act("Gallery"), act("Viewpoint")]),
    ]);
    const food = s.find((x) => x.key === "noFood");
    expect(food?.params.day).toBe(2);
  });

  it("recognises food by type OR by name", () => {
    const byType = deriveRefineSuggestions([day(1, [act("Somewhere", "restaurant")])]);
    expect(byType.some((x) => x.key === "noFood")).toBe(false);
    const byName = deriveRefineSuggestions([day(1, [act("Lunch at the market")])]);
    expect(byName.some((x) => x.key === "noFood")).toBe(false);
  });

  // The model types its food stops many ways, and a day whose stop isn't counted
  // is told it has nowhere to eat.
  it.each(["foodie", "food_market", "restaurante", "meal", "wine bar"])("counts a stop typed %s as food", (type) => {
    const s = deriveRefineSuggestions([day(1, [act("Museum"), act("Ba'Ghetto", type)])]);
    expect(s.some((x) => x.key === "noFood")).toBe(false);
  });

  it("does not take a sight for food", () => {
    const s = deriveRefineSuggestions([day(1, [act("Castle", "cultural"), act("Old bridge", "urban"), act("Barbican", "attraction")])]);
    expect(s.find((x) => x.key === "noFood")?.params.day).toBe(1);
  });

  it("flags a suspiciously empty day", () => {
    const s = deriveRefineSuggestions([
      day(1, [act("A"), act("B"), act("Dinner", "restaurant")]),
      day(2, [act("Just one thing")]),
    ]);
    expect(s.find((x) => x.key === "lightDay")?.params.day).toBe(2);
  });

  it("doesn't call a day empty when its few stops fill it: a long ride between cities, a full-day tour", () => {
    const ride = { ...act("Train to Chiang Mai", "transport", false, "08:30"), duration_minutes: 690, transport_mode: "train" } as Activity;
    const tour = { ...act("Full-day boat tour", "tour", false, "08:00"), duration_minutes: 480 } as Activity;
    const full = [act("A"), act("B"), act("Dinner", "restaurant")];
    const s = deriveRefineSuggestions([day(1, full), day(2, [ride, act("Night market", "market", false, "20:20")]), day(3, [tour]), day(4, full)]);
    expect(s.find((x) => x.key === "lightDay")).toBeUndefined();
    // A short ride with one stop after it still reads as a light day.
    const hop = { ...ride, duration_minutes: 90 } as Activity;
    const after = deriveRefineSuggestions([day(1, full), day(2, [hop, act("Old town")])]);
    expect(after.find((x) => x.key === "lightDay")?.params.day).toBe(2);
  });

  describe("on the days they arrive and leave", () => {
    const full = [act("A"), act("Lunch", "restaurant"), act("B"), act("Dinner", "restaurant")];
    const keys = (days: ItineraryDay[], travel?: { arrival?: unknown; departure?: unknown }) =>
      deriveRefineSuggestions(days, 3, undefined, travel).map((s) => `${s.key} ${s.params.day}`);
    const short = [act("Walk"), act("Cafe", "cafe")];
    const noFood = [act("Walk"), act("View"), act("Old town")];

    it("calls no day empty for the hours they aren't there", () => {
      const ends = [day(1, full), day(2, full), day(3, short)];
      expect(keys(ends)).toEqual(["lightDay 3"]);
      expect(keys(ends, { departure: "evening" })).toEqual(["lightDay 3"]);
      expect(keys(ends, { arrival: "night" })).toEqual(["lightDay 3"]);
      for (const departure of ["morning", "afternoon"]) expect(keys(ends, { departure })).toEqual([]);
      const starts = [day(1, short), day(2, full), day(3, full)];
      expect(keys(starts, { arrival: "morning", departure: "morning" })).toEqual(["lightDay 1"]);
      for (const arrival of ["afternoon", "evening", "night"]) expect(keys(starts, { arrival })).toEqual([]);
    });

    it("asks for no food before they leave in the morning or after they get in at night", () => {
      const days = [day(1, noFood), day(2, full), day(3, noFood)];
      expect(keys(days)).toEqual(["noFood 1"]);
      expect(keys(days, { arrival: "night" })).toEqual(["noFood 3"]);
      expect(keys(days, { arrival: "evening", departure: "morning" })).toEqual(["noFood 1"]);
      expect(keys(days, { arrival: "night", departure: "afternoon" })).toEqual(["noFood 3"]);
      expect(keys(days, { arrival: "night", departure: "morning" })).toEqual([]);
    });
  });

  it("never suggests changing a fully-anchored day — that's the traveller's own", () => {
    const s = deriveRefineSuggestions([
      day(1, [act("Wedding", "attraction", true)]),
      day(2, [act("A"), act("B"), act("Dinner", "restaurant")]),
    ]);
    // Day 1 is one activity and has no food, but it's anchored: never named.
    expect(s.every((x) => x.params.day !== 1)).toBe(true);
  });

  it("flags a long dead gap between activities (>=3h after the previous one ends)", () => {
    // Museum 09:00-10:00, then nothing until 14:00 — a 4-hour hole.
    const s = deriveRefineSuggestions([
      day(1, [
        act("Museum", "attraction", false, "09:00"),
        act("Lunch spot", "restaurant", false, "14:00"),
        act("Gallery", "attraction", false, "16:00"),
      ]),
    ]);
    const gap = s.find((x) => x.key === "longGap");
    expect(gap).toBeDefined();
    expect(gap!.params).toEqual({ day: 1, hours: 4 });
    expect(gap!.prompt).toContain("Museum");
    expect(gap!.prompt).toContain("Lunch spot");
  });

  it("does NOT flag ordinary spacing under 3 hours", () => {
    const s = deriveRefineSuggestions([
      day(1, [
        act("Museum", "attraction", false, "09:00"),
        act("Lunch", "restaurant", false, "12:00"),
        act("Park", "attraction", false, "14:30"),
      ]),
    ]);
    expect(s.some((x) => x.key === "longGap")).toBe(false);
  });

  it("skips gap detection over unparseable start times instead of guessing", () => {
    const s = deriveRefineSuggestions([
      day(1, [
        act("Vague thing", "attraction", false, "morning-ish"),
        act("Dinner", "restaurant", false, "20:00"),
      ]),
    ]);
    expect(s.some((x) => x.key === "longGap")).toBe(false);
  });

  it("returns [] rather than inventing a problem, so the caller can fall back", () => {
    expect(deriveRefineSuggestions([])).toEqual([]);
    expect(deriveRefineSuggestions(null)).toEqual([]);
    expect(deriveRefineSuggestions(undefined)).toEqual([]);
    expect(deriveRefineSuggestions([day(1, [act("Wedding", "attraction", true)])])).toEqual([]);
  });

  it("caps the list and survives malformed days", () => {
    const s = deriveRefineSuggestions([
      day(1, [act("A"), act("B"), act("C"), act("D"), act("E"), act("F"), act("G")]),
      day(2, [act("Solo")]),
      { day_number: 3, date: "2026-09-03" } as ItineraryDay,
    ], 2);
    expect(s.length).toBeLessThanOrEqual(2);
    expect(() => deriveRefineSuggestions([{ day_number: 9 } as ItineraryDay])).not.toThrow();
  });
});
