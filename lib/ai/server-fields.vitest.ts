import { describe, expect, it } from "vitest";
import type { Activity, GeneratedItinerary } from "@/types";
import { withActivityDefaults, withAskedRegion, withServerFields } from "./server-fields";

type Stop = { start_time: string; duration_minutes: number; name: string; type: string; transport_mode?: string };
const stop = (start_time: string, name: string, type: string, duration_minutes: number): Stop => ({ start_time, name, type, duration_minutes });
/** The day's stops as "start name length" once their defaults are in. */
const lengths = (activities: Stop[]) =>
  withActivityDefaults({ activities: activities as Partial<Activity>[] }).activities.map((a) => `${a.start_time} ${a.name} ${a.duration_minutes}`);

/** A stop the model wrote to run on after the next one starts ends when that one starts, where a cut is a fair one. */
describe("withActivityDefaults: each stop over by the next", () => {
  it("ends a visit that runs into the next stop when that one starts", () => {
    expect(lengths([stop("12:00", "Museo del Prado", "museum", 120), stop("13:30", "Casa Lucio", "restaurant", 75)])).toEqual([
      "12:00 Museo del Prado 90",
      "13:30 Casa Lucio 75",
    ]);
    expect(lengths([stop("17:00", "Galeries Lafayette", "shopping", 150), stop("19:00", "Le Procope", "restaurant", 90)])).toEqual([
      "17:00 Galeries Lafayette 120",
      "19:00 Le Procope 90",
    ]);
    // Half the visit is still a fair one: three hours cut to an hour and a half.
    expect(lengths([stop("11:30", "Mercado de San Miguel", "shopping", 180), stop("13:00", "Mercado de la Cebada", "market", 60)])[0]).toBe(
      "11:30 Mercado de San Miguel 90"
    );
  });

  it("ends a lunch that runs into a young child's rest when the rest begins", () => {
    expect(lengths([stop("12:30", "Trattoria da Enzo", "restaurant", 90), stop("13:30", "Rest at the hotel", "activity", 90)])).toEqual([
      "12:30 Trattoria da Enzo 60",
      "13:30 Rest at the hotel 90",
    ]);
  });

  it("cuts on a five-minute mark, and leaves a stop that over by the next would be under an hour or half its length", () => {
    expect(lengths([stop("12:00", "Louvre Museum", "museum", 120), stop("13:47", "Café Marly", "cafe", 60)])[0]).toBe("12:00 Louvre Museum 105");
    expect(lengths([stop("12:00", "Louvre Museum", "museum", 180), stop("13:25", "Café Marly", "cafe", 60)])[0]).toBe("12:00 Louvre Museum 180");
    expect(lengths([stop("12:00", "Sainte-Chapelle", "attraction", 90), stop("12:45", "Café Marly", "cafe", 60)])[0]).toBe("12:00 Sainte-Chapelle 90");
    // One over by the next already keeps the length it was given, on a five-minute mark or not.
    expect(lengths([stop("12:00", "Louvre Museum", "museum", 87), stop("13:27", "Café Marly", "cafe", 60)])[0]).toBe("12:00 Louvre Museum 87");
  });

  it("keeps a ride's length, and a day out of four hours or more with a meal inside it", () => {
    expect(lengths([stop("17:00", "Train to Florence", "transport", 180), stop("18:30", "Trattoria Mario", "restaurant", 60)])[0]).toBe(
      "17:00 Train to Florence 180"
    );
    const ride = { ...stop("09:00", "Ferry to Capri", "attraction", 120), transport_mode: "ferry" };
    expect(lengths([ride, stop("10:30", "Blue Grotto", "attraction", 60)])[0]).toBe("09:00 Ferry to Capri 120");
    expect(lengths([stop("09:30", "Day tour of Tuscany", "tour", 360), stop("13:00", "Fattoria Corzano", "restaurant", 75)])[0]).toBe(
      "09:30 Day tour of Tuscany 360"
    );
    expect(lengths([stop("09:00", "Day tour of Tuscany", "tour", 240), stop("12:30", "Fattoria Corzano", "restaurant", 75)])[0]).toBe(
      "09:00 Day tour of Tuscany 240"
    );
    // Not a meal inside it: the day out ends when the next visit starts.
    expect(lengths([stop("09:00", "Day tour of Tuscany", "tour", 360), stop("13:00", "Uffizi Gallery", "museum", 120)])[0]).toBe(
      "09:00 Day tour of Tuscany 240"
    );
  });

  it("keeps the length of a traveller's own fixed plan, and ends the stop before it when the plan starts", () => {
    const concert = { ...stop("19:00", "Concert at the Musikverein", "event", 180), locked: true };
    expect(lengths([concert, stop("21:30", "Figlmüller", "restaurant", 75)])[0]).toBe("19:00 Concert at the Musikverein 180");
    expect(lengths([stop("17:00", "Albertina", "museum", 150), concert])[0]).toBe("17:00 Albertina 120");
  });

  it("reads the next stop by its time whatever the order written, and leaves stops at the same time", () => {
    expect(lengths([stop("13:30", "Casa Lucio", "restaurant", 75), stop("12:00", "Museo del Prado", "museum", 120)])).toEqual([
      "13:30 Casa Lucio 75",
      "12:00 Museo del Prado 90",
    ]);
    const written = [stop("12:00", "Museo del Prado", "museum", 120), stop("15:00", "Retiro Park", "park", 90), stop("13:30", "Casa Lucio", "restaurant", 75)];
    expect(lengths(written)[0]).toBe("12:00 Museo del Prado 90");
    expect(lengths([stop("20:00", "Flamenco show", "entertainment", 180), stop("20:00", "Tapas walk", "tour", 120)])).toEqual([
      "20:00 Flamenco show 180",
      "20:00 Tapas walk 120",
    ]);
    // A stop with no time or no length is left as written, and the day's last stop runs as long as it was given.
    const loose = [stop("", "Retiro Park", "park", 700), stop("10:00", "Museo del Prado", "museum", 0), stop("10:30", "Casa Lucio", "restaurant", 600)];
    expect(lengths(loose)).toEqual([" Retiro Park 700", "10:00 Museo del Prado 0", "10:30 Casa Lucio 600"]);
  });
});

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
