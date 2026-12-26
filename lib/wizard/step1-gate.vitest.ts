import { describe, expect, it } from "vitest";
import { destinationProblem, step1Blocker } from "./step1-gate";
import { DESTINATION_MAX_LENGTH, ROUTE_NAME_MAX_LENGTH } from "@/lib/trips/request-limits";

describe("destinationProblem", () => {
  it.each([
    ["", "short"],
    ["A", "short"],
    ["Lisbon", null],
    ["Zürich", null],
    ["São Paulo, Brazil", null],
    ["Москва", null],
    ["Côte d'Azur (Nice) & Monaco / 2", null],
    // As a phone's keyboard types them: a curly apostrophe, an en dash, an em dash.
    ["Côte d’Azur", null],
    ["O‘ahu, Hawai’i", null],
    ["Rome – Florence — Venice", null],
    ["Paris; DROP TABLE", "chars"],
    ["Tokyo 🗼", "chars"],
    ["“Paris”", "chars"],
  ])("%j → %s", (destination, problem) => {
    expect(destinationProblem(destination)).toBe(problem);
  });

  it("takes up to the server's length, and no more", () => {
    expect(destinationProblem("a".repeat(DESTINATION_MAX_LENGTH))).toBeNull();
    expect(destinationProblem("a".repeat(DESTINATION_MAX_LENGTH + 1))).toBe("long");
  });

  it("takes a route's cities joined past one place's length, and no more than a route's", () => {
    const route = Array.from({ length: 8 }, (_, i) => `Santiago del Estero ${i + 1}`).join(", ");
    expect(route.length).toBeGreaterThan(DESTINATION_MAX_LENGTH);
    expect(destinationProblem(route)).toBe("long");
    expect(destinationProblem(route, ROUTE_NAME_MAX_LENGTH)).toBeNull();
    expect(destinationProblem("a".repeat(ROUTE_NAME_MAX_LENGTH + 1), ROUTE_NAME_MAX_LENGTH)).toBe("long");
    expect(step1Blocker(route, "2027-05-10", "2027-05-17", 21, "2027-05-01")).toBe("long");
    expect(step1Blocker(route, "2027-05-10", "2027-05-17", 21, "2027-05-01", ROUTE_NAME_MAX_LENGTH)).toBeNull();
  });

  it("names the first rule broken: too short, then too long, then the characters", () => {
    expect(destinationProblem("@")).toBe("short");
    expect(destinationProblem("@".repeat(DESTINATION_MAX_LENGTH + 1))).toBe("long");
  });
});

// The traveller's today, as the wizard passes it.
const TODAY = "2027-05-01";

describe("step1Blocker", () => {
  it("lets a place with a two-day trip or longer through, up to the most days", () => {
    expect(step1Blocker("Lisbon", "2027-05-10", "2027-05-11", 14, TODAY)).toBeNull();
    expect(step1Blocker("Lisbon", "2027-05-10", "2027-05-23", 14, TODAY)).toBeNull();
    expect(step1Blocker("Lisbon", "2027-05-10", "2027-05-30", 21, TODAY)).toBeNull();
  });

  it("asks for dates until there are two days, the end after the start", () => {
    expect(step1Blocker("Lisbon", "", "", 14, TODAY)).toBe("dates");
    expect(step1Blocker("Lisbon", "2027-05-10", "", 14, TODAY)).toBe("dates");
    expect(step1Blocker("Lisbon", "2027-05-10", "2027-05-10", 14, TODAY)).toBe("dates");
    expect(step1Blocker("Lisbon", "2027-05-12", "2027-05-10", 14, TODAY)).toBe("dates");
  });

  it("stops a trip that starts before the traveller's today, as the server would", () => {
    expect(step1Blocker("Lisbon", "2027-04-30", "2027-05-03", 14, TODAY)).toBe("past");
    expect(step1Blocker("Lisbon", "2026-11-01", "2026-11-05", 14, TODAY)).toBe("past");
    expect(step1Blocker("Lisbon", TODAY, "2027-05-03", 14, TODAY)).toBeNull();
  });

  it("stops a trip longer than the most days", () => {
    expect(step1Blocker("Lisbon", "2027-05-10", "2027-05-24", 14, TODAY)).toBe("too_many_days");
  });

  it("names the destination's problem before the dates'", () => {
    expect(step1Blocker("", "", "", 14, TODAY)).toBe("short");
    expect(step1Blocker("Paris; DROP TABLE", "2027-05-10", "2027-05-30", 14, TODAY)).toBe("chars");
  });
});
