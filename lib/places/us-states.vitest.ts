import { describe, expect, it } from "vitest";
import { US_STATES, townAndState } from "./us-states";

describe("townAndState", () => {
  it("reads a state's code after a town, with or without a comma", () => {
    for (const typed of ["jackson wy", "Jackson, WY", "JACKSON WY", "jackson,wy", "Jackson, Wy."]) {
      expect(townAndState(typed), typed).toEqual({ town: "jackson", state: "WY" });
    }
  });

  it("reads a state's name after a town", () => {
    expect(townAndState("portland maine")).toEqual({ town: "portland", state: "ME" });
    expect(townAndState("Springfield, Illinois")).toEqual({ town: "springfield", state: "IL" });
    expect(townAndState("atlanta georgia")).toEqual({ town: "atlanta", state: "GA" });
  });

  it("reads the longest state name that ends the text", () => {
    expect(townAndState("charleston west virginia")).toEqual({ town: "charleston", state: "WV" });
    expect(townAndState("Kansas City Kansas")).toEqual({ town: "kansas city", state: "KS" });
    expect(townAndState("virginia beach va")).toEqual({ town: "virginia beach", state: "VA" });
  });

  it("reads the label a picked place puts in the box, and the country written other ways", () => {
    expect(townAndState("Jackson, Wyoming, United States")).toEqual({ town: "jackson", state: "WY" });
    expect(townAndState("jackson wy usa")).toEqual({ town: "jackson", state: "WY" });
    expect(townAndState("Portland, ME, U.S.A.")).toEqual({ town: "portland", state: "ME" });
    expect(townAndState("Jackson, Wy., USA")).toEqual({ town: "jackson", state: "WY" });
    expect(townAndState("san jose california united states of america")).toEqual({ town: "san jose", state: "CA" });
    expect(townAndState("Springfield, IL, US")).toEqual({ town: "springfield", state: "IL" });
    expect(townAndState("portland me u.s.")).toEqual({ town: "portland", state: "ME" });
  });

  it("keeps the town's own spelling and reads D.C. as a code", () => {
    expect(townAndState("Coeur d'Alene, ID")).toEqual({ town: "coeur d'alene", state: "ID" });
    expect(townAndState("Winston-Salem NC")).toEqual({ town: "winston-salem", state: "NC" });
    expect(townAndState("St. Louis, MO")).toEqual({ town: "st. louis", state: "MO" });
    expect(townAndState("washington d.c.")).toEqual({ town: "washington", state: "DC" });
    expect(townAndState("Rye NY")).toEqual({ town: "rye", state: "NY" });
  });

  it("is nothing without a town before the state, a state after it, or a town of a few letters", () => {
    // A state's letters ending a word aren't its state: Lake Kiowa is in Texas.
    for (const typed of ["wyoming", "New York", "washington", "west virginia", "ny", "jackson", "jackson xx",
      "Paris, France", "rio de janeiro", "Victoria BC", "la wy", "jackson usa", "Lake Kiowa", ""]) {
      expect(townAndState(typed), typed).toBeNull();
    }
  });

  it("knows every state by a two-letter code, and the capital's district", () => {
    expect(Object.keys(US_STATES)).toHaveLength(51);
    expect(Object.keys(US_STATES).every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
    expect(US_STATES.DC).toBe("District of Columbia");
  });
});
