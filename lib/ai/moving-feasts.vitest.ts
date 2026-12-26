import { describe, expect, it } from "vitest";
import { nextMovingFeasts } from "./moving-feasts";

describe("nextMovingFeasts", () => {
  it("gives each feast's next dates", () => {
    expect(nextMovingFeasts("2026-12-22")).toBe(
      "Carnival 2027-02-05 to 2027-02-09; " +
        "Holy Week, ending on Easter Sunday 2027-03-21 to 2027-03-28; " +
        "Orthodox Easter Sunday (Greece, Cyprus and other Orthodox countries) 2027-05-02; " +
        "Lunar New Year's Eve and Day 2027-02-05 to 2027-02-06",
    );
  });

  it("keeps one that is still on, and takes the year after once it is over", () => {
    expect(nextMovingFeasts("2027-02-09")).toContain("Carnival 2027-02-05 to 2027-02-09");
    const after = nextMovingFeasts("2027-02-10");
    expect(after).toContain("Carnival 2028-02-25 to 2028-02-29");
    expect(after).toContain("Lunar New Year's Eve and Day 2028-01-25 to 2028-01-26");
    expect(after).toContain("ending on Easter Sunday 2027-03-21 to 2027-03-28");
  });

  it("leaves out the lunar year once its dates aren't listed", () => {
    expect(nextMovingFeasts("2036-01-01")).toMatch(/^Carnival 2036-.*Orthodox countries\) 2036-\d\d-\d\d$/);
  });
});
