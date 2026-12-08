import { describe, expect, it } from "vitest";
import { destinations } from "@/lib/destinations/data";
import { foldText } from "./destination-key";
import { NAMES, placeAsk } from "./place-names";

/**
 * What a typed place asks the lookups for. Each lookup took the biggest place spelled exactly as typed: "Roma" was a
 * town in Lesotho, "Cologne" a village in Lombardy, "Australia" a town in Cuba, "Parigi" and "New York" nothing, and a
 * name typed with its country was never looked up.
 */

describe("placeAsk", () => {
  it("asks for a place typed in another language as the place it means, in its country", () => {
    expect(placeAsk("Roma")).toEqual({ name: "Rome", typed: "Roma", country: "IT" });
    expect(placeAsk("Londres")).toEqual({ name: "London", typed: "Londres", country: "GB" });
    expect(placeAsk("Parigi")).toEqual({ name: "Paris", typed: "Parigi", country: "FR" });
    expect(placeAsk("Nueva York")).toEqual({ name: "New York City", typed: "Nueva York", country: "US" });
    expect(placeAsk("Seúl")).toEqual({ name: "Seoul", typed: "Seúl", country: "KR" });
  });

  it("whatever its case, accents and spaces", () => {
    expect(placeAsk("  roma ")).toEqual({ name: "Rome", typed: "roma", country: "IT" });
    expect(placeAsk("SEUL")).toEqual({ name: "Seoul", typed: "SEUL", country: "KR" });
    expect(placeAsk("Nueva  York")).toEqual({ name: "New York City", typed: "Nueva York", country: "US" });
  });

  it("asks for an English spelling the lookups don't know as the place's own", () => {
    expect(placeAsk("Cologne")).toEqual({ name: "Köln", typed: "Cologne", country: "DE" });
    expect(placeAsk("New York")).toEqual({ name: "New York City", typed: "New York", country: "US" });
  });

  it("keeps a spelling that only differs by its accents to its country", () => {
    // The biggest Cadiz in the cities table is in the Philippines.
    expect(placeAsk("Cádiz")).toEqual({ name: "Cadiz", typed: "Cádiz", country: "ES" });
  });

  it("asks for any other name as typed, anywhere", () => {
    expect(placeAsk("Bali")).toEqual({ name: "Bali", typed: "Bali", country: null });
    expect(placeAsk("Rome")).toEqual({ name: "Rome", typed: "Rome", country: null });
  });

  it("keeps a place typed with its country to that country, in any language", () => {
    expect(placeAsk("Kyoto, Japan")).toEqual({ name: "Kyoto", typed: "Kyoto", country: "JP" });
    expect(placeAsk("Kyoto, Giappone")).toEqual({ name: "Kyoto", typed: "Kyoto", country: "JP" });
    expect(placeAsk("Parigi, Francia")).toEqual({ name: "Paris", typed: "Parigi", country: "FR" });
    expect(placeAsk("Dubái, EAU")).toEqual({ name: "Dubái", typed: "Dubái", country: "AE" });
    expect(placeAsk("Praga, Repubblica Ceca")).toEqual({ name: "Prague", typed: "Praga", country: "CZ" });
  });

  it("asks for the typed name in the country typed, when the place it means is in another", () => {
    expect(placeAsk("Roma, Australia")).toEqual({ name: "Roma", typed: "Roma", country: "AU" });
  });

  it("keeps a country's own name to that country, so it is no town of that name elsewhere", () => {
    expect(placeAsk("Australia")).toEqual({ name: "Australia", typed: "Australia", country: "AU" });
    expect(placeAsk("Singapore")).toEqual({ name: "Singapore", typed: "Singapore", country: "SG" });
  });

  it("keeps a city whose name is also a country's to the city", () => {
    // Grenada is "Granada" in Spanish and Portuguese, and "Grenade" in French, as Spain's Granada is.
    expect(placeAsk("Granada")).toEqual({ name: "Granada", typed: "Granada", country: "ES" });
    expect(placeAsk("Grenade")).toEqual({ name: "Granada", typed: "Grenade", country: "ES" });
    expect(placeAsk("Granada, Nicaragua")).toEqual({ name: "Granada", typed: "Granada", country: "NI" });
  });

  it("chooses between two places of one name only by the country typed with it", () => {
    expect(placeAsk("Colonia")).toBeNull();
    expect(placeAsk("Colonia, Germania")).toEqual({ name: "Köln", typed: "Colonia", country: "DE" });
    expect(placeAsk("Colonia, Uruguay")).toEqual({ name: "Colonia del Sacramento", typed: "Colonia", country: "UY" });
  });

  it("doesn't guess a place it can't tell", () => {
    expect(placeAsk("Paris, Texas")).toBeNull();
    expect(placeAsk("Portland, Maine, United States")).toBeNull();
    // Georgia here is a state, not the country.
    expect(placeAsk("Atlanta, Georgia, United States")).toBeNull();
    expect(placeAsk("")).toBeNull();
    expect(placeAsk(" , ")).toBeNull();
  });
});

describe("NAMES", () => {
  const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

  it("puts every place in a real country", () => {
    for (const [name, country] of NAMES) expect(regions.of(country), name).toBeTruthy();
  });

  it("lists each spelling of a place once", () => {
    for (const [name, , typedAs] of NAMES) {
      const folded = typedAs.map(foldText);
      expect(new Set(folded).size, name).toBe(folded.length);
    }
  });

  it("never keeps one of our destination pages' city to another country", () => {
    for (const d of destinations) {
      for (const name of [d.name.en, d.name.es, d.name.it, d.name.pt]) {
        expect([null, d.countryCode], `${name} (${d.name.en})`).toContain(placeAsk(name)?.country ?? null);
      }
    }
  });

  it("knows each of our destination pages' city in every language it has a name in", () => {
    for (const d of destinations) {
      for (const local of [d.name.es, d.name.it, d.name.pt]) {
        if (foldText(local) === foldText(d.name.en)) continue;
        expect(placeAsk(local)?.country, `${local} (${d.name.en})`).toBe(d.countryCode);
      }
    }
  });
});
