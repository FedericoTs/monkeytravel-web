import { describe, expect, it } from "vitest";
import type { GeneratedItinerary } from "@/types";
import { withAskedRegion, withServerFields } from "./server-fields";

/** The state or region the traveller named stays in the plan's name: the title, cover and a re-plan are built from it. */
describe("withAskedRegion", () => {
  const seaside = { name: "Seaside", country: "United States" };

  it("keeps the state the traveller named when the model wrote the bare town", () => {
    expect(withAskedRegion(seaside, "Seaside, Florida, United States")).toEqual({ name: "Seaside, Florida", country: "United States" });
    expect(withAskedRegion(seaside, "Seaside, Oregon, USA").name).toBe("Seaside, Oregon");
  });

  it("keeps a region named without a country after it", () => {
    expect(withAskedRegion({ name: "Paris", country: "United States" }, "Paris, Texas").name).toBe("Paris, Texas");
    expect(withAskedRegion({ name: "Portland", country: "United States" }, "Portland, Maine").name).toBe("Portland, Maine");
  });

  it("leaves a place named with its country alone, in any of the app's languages", () => {
    expect(withAskedRegion(seaside, "Seaside, United States")).toBe(seaside);
    expect(withAskedRegion({ name: "Rome", country: "Italy" }, "Roma, Italia").name).toBe("Rome");
    expect(withAskedRegion({ name: "Roma", country: "Italia" }, "Roma, Italia").name).toBe("Roma");
    expect(withAskedRegion({ name: "Austin", country: "United States" }, "Austin, Stati Uniti").name).toBe("Austin");
  });

  it("reads a last part that names a country as the country, and a state of that name in the middle as a state", () => {
    expect(withAskedRegion({ name: "Atlanta", country: "United States" }, "Atlanta, Georgia").name).toBe("Atlanta");
    expect(withAskedRegion({ name: "Savannah", country: "United States" }, "Savannah, Georgia, United States").name).toBe("Savannah, Georgia");
  });

  it("leaves a place given alone, a place the model named otherwise, and a name that already has more than the town", () => {
    expect(withAskedRegion({ name: "Lisbon", country: "Portugal" }, "Lisbon").name).toBe("Lisbon");
    expect(withAskedRegion({ name: "New York City", country: "United States" }, "New York, New York, United States").name).toBe("New York City");
    expect(withAskedRegion({ name: "Seaside, FL", country: "United States" }, "Seaside, Florida, United States").name).toBe("Seaside, FL");
    expect(withAskedRegion({ name: "", country: "United States" }, "Seaside, Florida, United States").name).toBe("");
  });

  it("takes the first region of several, and never the country said again in the middle", () => {
    expect(withAskedRegion({ name: "Sorrento", country: "Italy" }, "Sorrento, Amalfi Coast, Campania, Italy").name).toBe("Sorrento, Amalfi Coast");
    expect(withAskedRegion(seaside, "Seaside, United States, USA").name).toBe("Seaside");
    expect(withAskedRegion(seaside, "Seaside, United States, Florida").name).toBe("Seaside, Florida");
  });

  it("knows the plan's own country written in a language it can't read", () => {
    const there = { name: "Seaside", country: "Verenigde Staten" };
    expect(withAskedRegion(there, "Seaside, Verenigde Staten")).toBe(there);
  });

  it("matches the town however the accents and stops are written", () => {
    expect(withAskedRegion({ name: "Malaga", country: "Spain" }, "Málaga, Andalusia, Spain").name).toBe("Malaga, Andalusia");
    expect(withAskedRegion({ name: "St Ives", country: "United Kingdom" }, "St. Ives, Cornwall, UK").name).toBe("St Ives, Cornwall");
  });
});

describe("withServerFields", () => {
  it("puts the asked state in the finished plan's destination", () => {
    const itinerary = {
      destination: { name: "Seaside", country: "United States", description: "", best_for: [], weather_note: "" },
      days: [],
      trip_summary: { total_estimated_cost: 0, currency: "USD", highlights: [], packing_suggestions: [] },
    } as unknown as GeneratedItinerary;
    const out = withServerFields(itinerary, { destination: "Seaside, Florida, United States", startDate: "2027-03-01", endDate: "2027-03-02" });
    expect(out.destination).toMatchObject({ name: "Seaside, Florida", country: "United States" });
  });
});
