import { describe, it, expect } from "vitest";
import { curatedFor, standInPhoto } from "@/lib/images/curated";

describe("curatedFor", () => {
  const NAME = "Osteria da Fortunata";

  it("is deterministic — the CDN caches one redirect target per broken photo", () => {
    expect(curatedFor(NAME, "restaurant")).toBe(curatedFor(NAME, "restaurant"));
  });

  it("actually uses the type: same activity name, different type, different image", () => {
    // This is the whole point of the change. Before it, both sides of this
    // assertion came from one 6-image list picked without knowing the type.
    const asRestaurant = curatedFor(NAME, "restaurant");
    const asSpa = curatedFor(NAME, "spa");
    const asTransport = curatedFor(NAME, "transport");
    expect(new Set([asRestaurant, asSpa, asTransport]).size).toBe(3);
  });

  it("falls back to generic scenery for an unknown type instead of throwing", () => {
    const url = curatedFor(NAME, "some_type_nobody_curated_yet");
    expect(url).toMatch(/^https:\/\/images\.pexels\.com\/photos\/\d+\//);
  });

  it("treats a missing type as 'attraction' (the pre-hint behaviour)", () => {
    expect(curatedFor(NAME, "")).toBe(curatedFor(NAME, "attraction"));
  });

  it("spreads a trip's activities across the pool rather than repeating one image", () => {
    const dinners = [
      "Trattoria da Enzo",
      "Osteria Mario",
      "Pizzeria ai Marmi",
      "Roscioli",
      "Da Danilo",
      "Armando al Pantheon",
    ];
    const picks = new Set(dinners.map((n) => curatedFor(n, "restaurant")));
    // 6 names drawn from an 11-image pool; random assignment expects ~4.6
    // distinct. Anything at or below 2 means the selector has collapsed.
    expect(picks.size).toBeGreaterThanOrEqual(3);
  });
});

describe("standInPhoto", () => {
  it("is a generic table for a meal or a drink, the same one each time, and none for a sight", () => {
    expect(standInPhoto("Dinner at Casa Lucio", "restaurant")).toBe(curatedFor("Dinner at Casa Lucio", "restaurant"));
    expect(standInPhoto("Gelato stop", "food")).toMatch(/^https:\/\/images\.pexels\.com\//);
    expect(standInPhoto("Prado", "museum")).toBeUndefined();
    expect(standInPhoto("Prado", undefined)).toBeUndefined();
  });

  it("is a table for a meal under another type too, not that type's landmark", () => {
    expect(standInPhoto("Lunch in the Old Village", "cultural")).toBe(curatedFor("Lunch in the Old Village", "restaurant"));
    expect(standInPhoto("Dinner at Casa Lucio", undefined)).toBe(curatedFor("Dinner at Casa Lucio", "restaurant"));
    expect(standInPhoto("The Old Village", "cultural")).toBeUndefined();
  });
});
