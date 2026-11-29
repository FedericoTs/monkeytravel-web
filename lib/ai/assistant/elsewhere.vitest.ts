import { describe, expect, it } from "vitest";
import { MAX_ELSEWHERE, isPlaceOf, placeLabel, readElsewhere } from "./elsewhere";

/**
 * The places the wizard's assistant offers for the whole trip end up in the
 * destination field and in a new plan, so only names that field would take
 * get through, never the trip's own place, each once.
 */

describe("readElsewhere", () => {
  it("takes the places offered, as the destination field reads them", () => {
    const places = readElsewhere([{ name: " Málaga ", country: "Spain" }, { name: "Porto", country: "Portugal" }], "Moab, USA");
    expect(places).toEqual([
      { name: "Málaga", country: "Spain" },
      { name: "Porto", country: "Portugal" },
    ]);
    expect(places.map(placeLabel)).toEqual(["Málaga, Spain", "Porto, Portugal"]);
  });

  it("leaves out the trip's own place, a repeat, and names the field would refuse", () => {
    const offered = [
      { name: "Moab", country: "USA" },
      { name: "Malaga", country: "Spain" },
      { name: "Málaga", country: "Spain" },
      { name: "<script>alert(1)</script>", country: "Spain" },
      { name: "X", country: "Spain" },
      { name: "A".repeat(120), country: "Spain" },
      { name: 42, country: "Spain" },
      null,
    ];
    expect(readElsewhere(offered, "Moab, USA")).toEqual([{ name: "Malaga", country: "Spain" }]);
  });

  // Asked for the place of the same name somewhere else, the assistant offered it and the offer was dropped as the
  // trip's own place: the reply pointed at a choice that wasn't there.
  it("takes a place of the trip's own name in another country, or in a state or region the trip doesn't say", () => {
    expect(readElsewhere([{ name: "Valencia", country: "Venezuela" }], "Valencia, Spain")).toEqual([{ name: "Valencia", country: "Venezuela" }]);
    const florida = readElsewhere([{ name: "Seaside, Florida", country: "United States" }], "Seaside, United States");
    expect(florida.map(placeLabel)).toEqual(["Seaside, Florida, United States"]);
    expect(readElsewhere([{ name: "Paris", country: "France" }], "Paris, Texas").map(placeLabel)).toEqual(["Paris, France"]);
    // Two places of one name are two offers.
    const both = readElsewhere([{ name: "Portland, Maine", country: "United States" }, { name: "Portland, Oregon", country: "United States" }], "Portland, United States");
    expect(both.map((p) => p.name)).toEqual(["Portland, Maine", "Portland, Oregon"]);
  });

  it("still leaves out the trip's own place, however its country is written, and a place offered twice", () => {
    expect(readElsewhere([{ name: "Seaside", country: "United States" }], "Seaside, United States")).toEqual([]);
    expect(readElsewhere([{ name: "Moab", country: "United States" }], "Moab, USA")).toEqual([]);
    expect(readElsewhere([{ name: "Paris", country: "Francia" }], "Paris, France")).toEqual([]);
    expect(readElsewhere([{ name: "Moab", country: "" }], "Moab, USA")).toEqual([]);
    expect(readElsewhere([{ name: "Seaside, Oregon", country: "United States" }], "Seaside, Oregon, United States")).toEqual([]);
    const twice = readElsewhere([{ name: "Portland, Maine", country: "United States" }, { name: "Portland, Maine", country: "USA" }, { name: "Portland", country: "United States" }], "Bend, United States");
    expect(twice).toEqual([{ name: "Portland, Maine", country: "United States" }]);
  });

  it("takes the country out of a name that says it again", () => {
    expect(readElsewhere([{ name: "Austin, United States", country: "United States" }], "Seaside, United States")).toEqual([{ name: "Austin", country: "United States" }]);
    expect(readElsewhere([{ name: "Austin, USA", country: "United States" }], "Seaside, United States").map(placeLabel)).toEqual(["Austin, United States"]);
    // A state or region stays, and so does a place named as its country is.
    expect(readElsewhere([{ name: "Austin, Texas", country: "United States" }], "Seaside, United States").map(placeLabel)).toEqual(["Austin, Texas, United States"]);
    expect(readElsewhere([{ name: "Singapore", country: "Singapore" }], "Seaside, United States")).toEqual([{ name: "Singapore", country: "Singapore" }]);
  });

  it("offers three at most, and nothing from anything but a list", () => {
    const many = ["Coorg", "Hampi", "Gokarna", "Chikmagalur"].map((name) => ({ name, country: "India" }));
    expect(readElsewhere(many, "Mysuru, India")).toHaveLength(MAX_ELSEWHERE);
    expect(readElsewhere({ name: "Hampi", country: "India" }, "Mysuru, India")).toEqual([]);
    expect(readElsewhere(undefined, "Mysuru, India")).toEqual([]);
  });
});

describe("isPlaceOf", () => {
  it("is the destination's own place when it says nothing the destination doesn't", () => {
    expect(isPlaceOf({ name: "Málaga", country: "España" }, "Malaga, Spain")).toBe(true);
    expect(isPlaceOf({ name: "Malaga", country: "" }, "Málaga, Spain")).toBe(true);
    expect(isPlaceOf({ name: "St. Ives", country: "UK" }, "St Ives, United Kingdom")).toBe(true);
  });

  it("is another place with another name, another country, or a state the destination doesn't name", () => {
    expect(isPlaceOf({ name: "Porto", country: "Portugal" }, "Lisboa, Portugal")).toBe(false);
    expect(isPlaceOf({ name: "Valencia", country: "Venezuela" }, "Valencia, Spain")).toBe(false);
    expect(isPlaceOf({ name: "Springfield, Illinois", country: "United States" }, "Springfield, United States")).toBe(false);
    expect(isPlaceOf({ name: "Springfield", country: "Illinois" }, "Springfield, United States")).toBe(false);
  });
});

describe("placeLabel", () => {
  it("is the name alone without a country", () => {
    expect(placeLabel({ name: "Madeira", country: "" })).toBe("Madeira");
  });
});
