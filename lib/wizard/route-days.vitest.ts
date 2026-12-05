// @vitest-environment node
import { describe, expect, it } from "vitest";
import { routeForDays } from "./route-days";

const CYPRUS = [
  { city: "Larnaca", nights: 3 },
  { city: "Nicosia", nights: 3 },
];
const THAILAND = [
  { city: "Bangkok", nights: 3 },
  { city: "Chiang Mai", nights: 4 },
  { city: "Phuket", nights: 7 },
];

describe("routeForDays", () => {
  it("fits a route to a day less, the earlier base keeping the odd day", () => {
    expect(routeForDays(CYPRUS, 5)).toEqual([
      { city: "Larnaca", nights: 3 },
      { city: "Nicosia", nights: 2 },
    ]);
  });

  it("keeps each base's share of a longer or shorter trip", () => {
    expect(routeForDays(CYPRUS, 10)).toEqual([
      { city: "Larnaca", nights: 5 },
      { city: "Nicosia", nights: 5 },
    ]);
    expect(routeForDays(THAILAND, 10)?.map((s) => s.nights)).toEqual([2, 3, 5]);
    expect(routeForDays([{ city: "A", nights: 2 }, { city: "B", nights: 8 }], 6)?.map((s) => s.nights)).toEqual([2, 4]);
  });

  it("gives every base two days at least, taking from the longest stay", () => {
    expect(routeForDays(THAILAND, 6)?.map((s) => s.nights)).toEqual([2, 2, 2]);
  });

  it("offers nothing when the days can't give every base two", () => {
    expect(routeForDays(THAILAND, 5)).toBeNull();
    expect(routeForDays(CYPRUS, 3)).toBeNull();
  });

  it("returns the route as it was for its own length, and nothing for one base", () => {
    expect(routeForDays(CYPRUS, 6)).toBe(CYPRUS);
    expect(routeForDays([{ city: "Tokyo", nights: 10 }], 8)).toBeNull();
  });

  it("adds up to the new length every time", () => {
    for (let days = 6; days <= 30; days++) {
      const fitted = routeForDays(THAILAND, days);
      expect(fitted?.reduce((sum, s) => sum + s.nights, 0)).toBe(days);
      expect(fitted?.every((s) => s.nights >= 2)).toBe(true);
    }
  });
});
