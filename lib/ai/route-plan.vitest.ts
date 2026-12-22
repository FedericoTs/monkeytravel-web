import { describe, expect, it } from "vitest";
import { routeFor, routeQuestion } from "./route-plan";

const stop = (name: string, days: number, country = "Thailand") => ({ name, country, days });

describe("routeFor", () => {
  it("offers the bases in order when they make a route the planner takes", () => {
    const answer = { stops: [stop("Bangkok", 3), stop("Chiang Mai", 4), stop("Phuket", 4), stop("Ko Phi Phi", 3)] };
    expect(routeFor(answer, "Thailand", 14).map((s) => [s.name, s.days])).toEqual([
      ["Bangkok", 3],
      ["Chiang Mai", 4],
      ["Phuket", 4],
      ["Ko Phi Phi", 3],
    ]);
  });

  it("offers nothing for one base: a city stays the place typed", () => {
    expect(routeFor({ stops: [stop("Tokyo", 10, "Japan")] }, "Tokyo", 10)).toEqual([]);
    expect(routeFor({ stops: [] }, "Goa", 5)).toEqual([]);
  });

  it("offers nothing when a base is the typed place itself", () => {
    const answer = { stops: [stop("Thailand", 7), stop("Phuket", 7)] };
    expect(routeFor(answer, "Thailand", 14)).toEqual([]);
  });

  it("keeps the places of a typed list, which are the bases", () => {
    const answer = { stops: [stop("Lisbon", 3, "Portugal"), stop("Porto", 3, "Portugal"), stop("Albufeira", 2, "Portugal")] };
    expect(routeFor(answer, "Lisbon, Porto & Algarve", 8).map((s) => s.name)).toEqual(["Lisbon", "Porto", "Albufeira"]);
  });

  it("offers nothing when the days don't add up to the trip's, or a base is too long or unnamed", () => {
    expect(routeFor({ stops: [stop("Bangkok", 3), stop("Chiang Mai", 4)] }, "Thailand", 14)).toEqual([]);
    expect(routeFor({ stops: [stop("Bangkok", 3), stop("Phuket", 11)] }, "Thailand", 14)).toEqual([]);
    expect(routeFor({ stops: [stop("", 7), stop("Phuket", 7)] }, "Thailand", 14)).toEqual([]);
    expect(routeFor(null, "Thailand", 14)).toEqual([]);
    expect(routeFor({ stops: "Bangkok" }, "Thailand", 14)).toEqual([]);
  });

  it("keeps up to eight bases, as the places typed can be, and offers nothing for more", () => {
    const bases = ["A1", "B2", "C3", "D4", "E5", "F6", "G7", "H8", "I9"].map((n) => stop(`City ${n.toLowerCase()}`, 2));
    expect(routeFor({ stops: bases.slice(0, 8) }, "Thailand", 16)).toHaveLength(8);
    expect(routeFor({ stops: bases }, "Thailand", 18)).toEqual([]);
  });
});

describe("routeQuestion", () => {
  it("names the place, the days, the month and the language of the answer", () => {
    const q = routeQuestion("Tailandia", 12, 8, "es");
    expect(q).toContain('12 days to "Tailandia", in August');
    expect(q).toContain("Spanish");
    expect(q).toContain("The days add up to 12");
  });

  it("leaves the month out when it isn't known", () => {
    expect(routeQuestion("Japan", 10, null, "en")).toContain('10 days to "Japan", and wants');
    expect(routeQuestion("Japan", 10, 13, "en")).toContain('10 days to "Japan", and wants');
  });

  // A base longer than the planner takes turns the whole route down (readRoute).
  it("asks for no base longer than a trip through several cities may stay in one", () => {
    expect(routeQuestion("Vietnam", 21, 3, "en")).toContain("at least 2 days and at most 10 in each");
  });

  // "europe" for 10 days was offered Rome & Florence; the traveller then asked for two other countries.
  it("asks a continent or a region of several countries for a route through at least two of its countries", () => {
    const q = routeQuestion("Europa", 10, 5, "es");
    expect(q).toContain("When it is a continent or a region of several countries");
    expect(q).toContain("through at least 2 of its countries");
    // And a country, or a region inside one, keeps to it.
    expect(q).toContain("Otherwise it is one country or a region inside one");
  });

  // Asked for no going back and forth, a trip typed as going somewhere and back left out where it starts, or put it
  // only at the end: the plan began elsewhere, and its way back went there.
  it("asks a trip from a place and back to it to start there and end there", () => {
    const q = routeQuestion("Lisbon to the Algarve and back", 8, 5, "en");
    expect(q).toContain("When the text itself says the trip goes from a place and back to it");
    expect(q).toContain("that place is the first base and the last, a day or more at each end");
    // A country's route doesn't come back to its first base unless the text asks for it.
    expect(q).toContain("No going back and forth, and no base twice, besides coming back at the end of a trip the text says goes back;");
    // A base between its ends still asks for its days, as on any route.
    expect(q).toContain("at least 2 days and at most 10 in each");
  });
});
