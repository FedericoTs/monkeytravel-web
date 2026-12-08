import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import type { Activity, ItineraryDay } from "@/types";
import { airportsNear, flightAirports } from "./airports";
import data from "./airports-data.json";

const codes = (point: { lat: number; lng: number }) => airportsNear(point).map((airport) => airport.code);

/** A stop pinned at a point. */
const at = (lat: number, lng: number, extra: Partial<Activity> = {}) =>
  ({ name: "Stop", type: "attraction", time_slot: "morning", start_time: "10:00", duration_minutes: 60, description: "", location: "", coordinates: { lat, lng }, ...extra }) as Activity;
const day = (date: string, activities: Activity[], city?: string): ItineraryDay => ({ day_number: 0, date, activities, ...(city ? { city } : {}) });

/** Two days in Lisbon's centre, then two in Porto's. */
const ROUTE = [
  day("2027-01-04", [at(38.711, -9.139), at(38.714, -9.133)], "Lisbon"),
  day("2027-01-05", [at(38.697, -9.206)], "Lisbon"),
  day("2027-01-06", [at(41.141, -8.611)], "Porto"),
  day("2027-01-07", [at(41.146, -8.615)], "Porto"),
];

describe("the airport list", () => {
  it("stays on the server: a page in the browser that imported it would fail to build", () => {
    expect(readFileSync(join(__dirname, "airports.ts"), "utf8")).toMatch(/^import "server-only";\r?$/m);
  });

  it("holds airports with scheduled flights, each code once, with the words for airport taken off the name", () => {
    const rows = (data as unknown as { airports: [string, number, number, number, string][] }).airports;
    expect(rows.length).toBeGreaterThan(3000);
    expect(new Set(rows.map((row) => row[0])).size).toBe(rows.length);
    const fco = rows.find((row) => row[0] === "FCO");
    expect(fco?.[3]).toBe(1);
    expect(fco?.[4]).toBe("Rome–Fiumicino Leonardo da Vinci");
    expect(rows.find((row) => row[0] === "LIS")?.[4]).toBe("Lisbon Humberto Delgado");
  });
});

describe("airportsNear", () => {
  it("names a city's airport with its distance from the point, as the crow flies", () => {
    expect(airportsNear({ lat: 38.711, lng: -9.139 })).toEqual([{ code: "LIS", name: "Lisbon Humberto Delgado", km: 8, large: true }]);
  });

  it("says which airports are large: a smaller field is named, not searched", () => {
    expect(airportsNear({ lat: 43.773, lng: 11.256 }).map((airport) => airport.large)).toEqual([true, true, true]);
    // El Chaltén's nearest (El Calafate's) and the nearest out at sea (Cascais' field) are medium; Death Valley's, Las Vegas', is large.
    expect(airportsNear({ lat: -49.331, lng: -72.886 })).toMatchObject([{ code: "FTE", large: false }]);
    expect(airportsNear({ lat: 38.781, lng: -12.0 })).toMatchObject([{ code: "CAT", large: false }]);
    expect(airportsNear({ lat: 36.46, lng: -116.87 })).toMatchObject([{ code: "LAS", large: true }]);
  });

  it("names up to three large airports within 100 km, nearest first", () => {
    expect(codes({ lat: 41.899, lng: 12.477 })).toEqual(["CIA", "FCO"]);
    // Florence's own, then Pisa's and Bologna's, which a flight to Tuscany often lands at.
    expect(codes({ lat: 43.773, lng: 11.256 })).toEqual(["FLR", "PSA", "BLQ"]);
    expect(codes({ lat: 40.758, lng: -73.985 })).toEqual(["LGA", "EWR", "JFK"]);
    // London has more than three: the nearest three.
    expect(codes({ lat: 51.508, lng: -0.128 })).toEqual(["LHR", "LGW", "LTN"]);
  });

  it("leaves out a medium airport when a large one is within 100 km", () => {
    // Teterboro, a few km from Manhattan, has no airline flights; Lugano's, near Como, few.
    expect(codes({ lat: 40.758, lng: -73.985 })).not.toContain("TEB");
    expect(codes({ lat: 45.808, lng: 9.085 })).toEqual(["MXP", "LIN", "BGY"]);
  });

  it("names the nearest airport of any size within 250 km when no large one is within 100", () => {
    const valley = airportsNear({ lat: 36.46, lng: -116.87 });
    expect(valley.map((airport) => airport.code)).toEqual(["LAS"]);
    expect(valley[0].km).toBeGreaterThan(100);
    expect(codes({ lat: -49.331, lng: -72.886 })).toEqual(["FTE"]);
    // Out at sea west of Lisbon: the nearest of all, here Cascais' medium field, not Lisbon's large one further on.
    const sea = airportsNear({ lat: 38.781, lng: -12.0 });
    expect(sea.map((airport) => airport.code)).toEqual(["CAT"]);
    expect(sea[0].km).toBeGreaterThan(200);
  });

  it("names no large airport past 100 km while one is nearer", () => {
    // Ortisei: Innsbruck's within 100 km; Treviso's and Venice's, at about 110 and 130, are not named.
    expect(codes({ lat: 46.575, lng: 11.672 })).toEqual(["INN"]);
  });

  it("names none past 250 km", () => {
    // 300 km out to sea west of Lisbon's airport, the nearest.
    expect(airportsNear({ lat: 38.781, lng: -12.592 })).toEqual([]);
    expect(airportsNear({ lat: 0, lng: -30 })).toEqual([]);
  });

  it("writes a distance of at least 1 km", () => {
    const [lis] = airportsNear({ lat: 38.781, lng: -9.136 });
    expect(lis).toEqual({ code: "LIS", name: "Lisbon Humberto Delgado", km: 1, large: true });
  });
});

describe("flightAirports", () => {
  it("names the airports of the city flown to and of the city flown home from, by city", () => {
    const byCity = flightAirports(ROUTE, "Portugal");
    expect(Object.keys(byCity)).toEqual(["lisbon", "porto"]);
    expect(byCity.lisbon[0].code).toBe("LIS");
    expect(byCity.porto[0].code).toBe("OPO");
  });

  it("finds a city from the middle of its own stops, not one pinned far away", () => {
    // A day trip pinned in Porto doesn't move Lisbon's middle there.
    const away = [day("2027-01-04", [at(38.711, -9.139), at(38.714, -9.133), at(41.141, -8.611)], "Lisbon"), ...ROUTE.slice(1)];
    expect(flightAirports(away, "Portugal").lisbon[0].code).toBe("LIS");
  });

  it("keys a round trip by its one city, written in any case", () => {
    const week = [day("2027-01-04", [at(41.899, 12.477)]), day("2027-01-08", [at(41.902, 12.454)])];
    expect(Object.keys(flightAirports(week, "Rome, Italy"))).toEqual(["rome, italy"]);
    const shouted = week.map((d) => ({ ...d, city: "ROME" }));
    expect(flightAirports(shouted, "Italy").rome.map((airport) => airport.code)).toEqual(["CIA", "FCO"]);
  });

  it("names none for a city whose stops have no usable pin", () => {
    const unpinned = ROUTE.map((d) => ({ ...d, activities: d.activities.map(({ coordinates: _pin, ...stop }) => stop as Activity) }));
    expect(flightAirports(unpinned, "Portugal")).toEqual({});
    const nowhere = ROUTE.map((d) => ({ ...d, activities: d.activities.map((stop) => ({ ...stop, coordinates: { lat: 0, lng: 0 } })) }));
    expect(flightAirports(nowhere, "Portugal")).toEqual({});
  });

  it("names none where the traveller holds the flights", () => {
    const flight = (name: string) => at(38.774, -9.134, { type: "transport", name, locked: true });
    const held = [
      day("2027-01-04", [flight("Flight to Lisbon"), ...ROUTE[0].activities], "Lisbon"),
      ...ROUTE.slice(1, 3),
      day("2027-01-07", [...ROUTE[3].activities, flight("Flight home")], "Porto"),
    ];
    expect(flightAirports(held, "Portugal")).toEqual({});
  });
});
