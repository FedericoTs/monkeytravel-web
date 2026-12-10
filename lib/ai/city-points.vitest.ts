import { describe, expect, it, vi } from "vitest";
import { chooseCityPoints, cityPointsFor, type CityCandidate } from "./city-points";

const at = (name: string, latitude: number, longitude: number, population = 1000, ascii_name = name): CityCandidate => ({
  name,
  ascii_name,
  latitude,
  longitude,
  population,
});

describe("chooseCityPoints", () => {
  it("takes a city's own name, not one that only starts like it", () => {
    const found = [[at("Edinburgh", 55.95, -3.19, 500_000)], [at("Obando", 14.71, 120.94, 59_929), at("Oban", 56.42, -5.47, 8_140)]];
    expect(chooseCityPoints(found, ["Edinburgh", "Oban"])).toEqual([
      { lat: 55.95, lng: -3.19 },
      { lat: 56.42, lng: -5.47 },
    ]);
  });

  it("says the chosen place's country when the table names it", () => {
    const found = [[{ ...at("Kochi", 9.93, 76.26, 600_000), country_code: "IN" }, { ...at("Kochi", 33.56, 133.53, 330_000), country_code: "JP" }]];
    expect(chooseCityPoints(found, ["kochi"])).toEqual([{ lat: 9.93, lng: 76.26, country: "IN" }]);
  });

  it("takes the place of that name nearest the route's other cities, written with or without its accents", () => {
    const found = [
      [at("Madrid", 40.42, -3.7, 3_000_000)],
      [at("Córdoba", -31.41, -64.19, 2_100_000, "Cordoba"), at("Córdoba", 37.89, -4.77, 325_708, "Cordoba")],
      [at("Seville", 37.39, -5.98, 700_000)],
    ];
    expect(chooseCityPoints(found, ["Madrid", "cordoba", "Seville"])[1]).toEqual({ lat: 37.89, lng: -4.77 });
    expect(chooseCityPoints(found, ["Madrid", "Córdoba", "Seville"])[1]).toEqual({ lat: 37.89, lng: -4.77 });
  });

  it("keeps a far end of a long route, and knows nothing of a city it can't find or one across the world", () => {
    const found = [[at("Ubud", -8.51, 115.27)], [], [at("Darwin", -12.46, 130.84)], [at("Paris", 48.86, 2.35)]];
    expect(chooseCityPoints(found, ["Ubud", "Nusa Penida", "Darwin", "Paris"])).toEqual([
      { lat: -8.51, lng: 115.27 },
      null,
      { lat: -12.46, lng: 130.84 },
      null,
    ]);
  });

  it("keeps both ends of a long route of two cities", () => {
    const found = [[at("Lisbon", 38.72, -9.14)], [at("Istanbul", 41.01, 28.98)]];
    expect(chooseCityPoints(found, ["Lisbon", "Istanbul"])).toEqual([
      { lat: 38.72, lng: -9.14 },
      { lat: 41.01, lng: 28.98 },
    ]);
  });

  it("takes a name written the plain way the table keeps it too", () => {
    const found = [[at("Köln", 50.94, 6.96, 1_000_000, "Koeln")], [at("Düsseldorf", 51.22, 6.78, 600_000, "Duesseldorf")]];
    expect(chooseCityPoints(found, ["Koeln", "Düsseldorf"])).toEqual([
      { lat: 50.94, lng: 6.96 },
      { lat: 51.22, lng: 6.78 },
    ]);
  });

  // The middle was the median of each name's biggest place, taken one coordinate at a time: with two of a route's
  // towns' biggest namesakes on other continents, it fell where none of the route is, and the route's town was given
  // the namesake there.
  it("finds the middle where most of the route's cities are, and gives a town held only elsewhere in the world none", () => {
    const madrid = { lat: 40.42, lng: -3.7, country: "Spain" };
    const found = [
      [],
      [{ ...at("Toledo", 41.65, -83.54, 270_000), country_code: "US" }, { ...at("Toledo", 39.86, -4.02, 85_000), country_code: "ES" }],
      [{ ...at("Mérida", 20.97, -89.62, 900_000, "Merida"), country_code: "MX" }],
      [{ ...at("Cáceres", 39.47, -6.37, 96_000, "Caceres"), country_code: "ES" }],
    ];
    // The route's first city is a curated destination: its point is known, and the table isn't asked for it.
    expect(chooseCityPoints(found, ["", "Toledo", "Mérida", "Cáceres"], [madrid, null, null, null])).toEqual([
      madrid,
      { lat: 39.86, lng: -4.02, country: "ES" },
      null,
      { lat: 39.47, lng: -6.37, country: "ES" },
    ]);
  });

  it("keeps a route's towns where most of them are when the biggest place of one name is on another continent", () => {
    const found = [
      [{ ...at("Toledo", 41.65, -83.54, 270_000), country_code: "US" }, { ...at("Toledo", 39.86, -4.02, 85_000), country_code: "ES" }],
      [{ ...at("Mérida", 20.97, -89.62, 900_000, "Merida"), country_code: "MX" }],
      [{ ...at("Cáceres", 39.47, -6.37, 96_000, "Caceres"), country_code: "ES" }],
      [{ ...at("Segovia", 40.95, -4.12, 52_000), country_code: "ES" }],
    ];
    expect(chooseCityPoints(found, ["Toledo", "Mérida", "Cáceres", "Segovia"])).toEqual([
      { lat: 39.86, lng: -4.02, country: "ES" },
      null,
      { lat: 39.47, lng: -6.37, country: "ES" },
      { lat: 40.95, lng: -4.12, country: "ES" },
    ]);
  });

  // Two towns near each other in America, one in Spain beside the curated city: as many cities either way.
  it("takes the side of a point the route already knows when as many cities are on each", () => {
    const madrid = { lat: 40.42, lng: -3.7, country: "Spain" };
    const found = [
      [{ ...at("Toledo", 41.65, -83.54, 270_000), country_code: "US" }, { ...at("Toledo", 39.86, -4.02, 85_000), country_code: "ES" }],
      [{ ...at("Mérida", 20.97, -89.62, 900_000, "Merida"), country_code: "MX" }],
      [],
    ];
    expect(chooseCityPoints(found, ["Toledo", "Mérida", ""], [null, null, madrid])).toEqual([{ lat: 39.86, lng: -4.02, country: "ES" }, null, madrid]);
  });

  // The middle of two places half a world apart is near neither, so neither was placed: each alone is no more sure.
  it("places neither of two cities far apart, neither known", () => {
    const found = [
      [{ ...at("Córdoba", -31.42, -64.18, 1_300_000, "Cordoba"), country_code: "AR" }, { ...at("Córdoba", 37.88, -4.78, 325_000, "Cordoba"), country_code: "ES" }],
      [{ ...at("Tokyo", 35.69, 139.69, 8_300_000), country_code: "JP" }],
    ];
    expect(chooseCityPoints(found, ["Córdoba", "Tokyo"])).toEqual([null, null]);
  });

  it("keeps a point the route already knows as it is, however far from the middle", () => {
    const tokyo = { lat: 35.69, lng: 139.69, country: "Japan" };
    const found = [[], [{ ...at("Toledo", 39.86, -4.02, 85_000), country_code: "ES" }], [{ ...at("Cáceres", 39.47, -6.37, 96_000, "Caceres"), country_code: "ES" }]];
    expect(chooseCityPoints(found, ["", "Toledo", "Cáceres"], [tokyo, null, null])).toEqual([
      tokyo,
      { lat: 39.86, lng: -4.02, country: "ES" },
      { lat: 39.47, lng: -6.37, country: "ES" },
    ]);
  });

  it("knows none when nothing matches", () => {
    expect(chooseCityPoints([[], [at("Obando", 14.71, 120.94)]], ["Atlantis", "Oban"])).toEqual([null, null]);
  });
});

describe("cityPointsFor", () => {
  it("asks for each city by its plain name, and knows none where the lookup fails or there is no database", async () => {
    const asked: string[] = [];
    const db = {
      rpc: vi.fn(async (_fn: string, args: { q: string }) => {
        asked.push(args.q);
        if (args.q === "lisbon") return { data: null, error: { message: "boom" } };
        return { data: args.q === "malaga" ? [{ ...at("Málaga", 36.72, -4.42), country_code: "ES" }] : [], error: null };
      }),
    };
    expect(await cityPointsFor([" Málaga ", "Lisboa", "Málaga_%", "X"], db)).toEqual([{ lat: 36.72, lng: -4.42, country: "ES" }, null, null, null]);
    expect(asked).toEqual(["malaga", "lisbon", "malaga", "lisboa"]);
    expect(await cityPointsFor(["Málaga"], null)).toEqual([null]);
  });

  // The cities table keeps each city's own name, and the biggest place spelled as typed was taken: "Roma" was in Lesotho.
  it("asks for a place typed in another language by the name it has there, kept to its country", async () => {
    const asked: Array<{ q: string; lim: number }> = [];
    const romes = [{ ...at("Rome", 34.26, -85.16, 36_000), country_code: "US" }, { ...at("Rome", 41.89, 12.48, 2_300_000), country_code: "IT" }];
    const db = {
      rpc: vi.fn(async (_fn: string, args: { q: string; lim: number }) => {
        asked.push(args);
        return { data: args.q === "rome" ? romes : [], error: null };
      }),
    };
    expect(await cityPointsFor(["Roma"], db)).toEqual([{ lat: 41.89, lng: 12.48, country: "IT" }]);
    expect(asked).toEqual([{ q: "rome", lim: 12 }]);
  });

  it("asks again as typed when the cities table keeps that name: Seville is Sevilla there", async () => {
    const asked: string[] = [];
    const db = {
      rpc: vi.fn(async (_fn: string, args: { q: string }) => {
        asked.push(args.q);
        return { data: args.q === "sevilla" ? [{ ...at("Sevilla", 37.39, -5.98), country_code: "ES" }] : [], error: null };
      }),
    };
    expect(await cityPointsFor(["Sevilla"], db)).toEqual([{ lat: 37.39, lng: -5.98, country: "ES" }]);
    expect(asked).toEqual(["seville", "sevilla"]);
  });

  it("keeps a place typed with its country to that country", async () => {
    const asked: Array<{ q: string; lim: number }> = [];
    const valencias = [{ ...at("Valencia", 10.16, -68.0, 1_400_000), country_code: "VE" }, { ...at("Valencia", 39.47, -0.38, 800_000), country_code: "ES" }];
    const db = {
      rpc: vi.fn(async (_fn: string, args: { q: string; lim: number }) => {
        asked.push(args);
        return { data: args.q === "valencia" ? valencias : [], error: null };
      }),
    };
    expect(await cityPointsFor(["Valencia, Spain"], db)).toEqual([{ lat: 39.47, lng: -0.38, country: "ES" }]);
    // Typed alone, it is the biggest of the name, from the search's usual few.
    expect(await cityPointsFor(["Valencia"], db)).toEqual([{ lat: 10.16, lng: -68.0, country: "VE" }]);
    expect(asked).toEqual([
      { q: "valencia", lim: 12 },
      { q: "valencia", lim: 8 },
    ]);
  });

  it("asks nothing for a place it can't tell", async () => {
    const db = { rpc: vi.fn(async () => ({ data: [], error: null })) };
    expect(await cityPointsFor(["Paris, Texas", "Colonia"], db)).toEqual([null, null]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("chooses a town's place near a point the route already knows, and asks nothing for that city", async () => {
    const asked: string[] = [];
    const toledos = [{ ...at("Toledo", 41.65, -83.54, 270_000), country_code: "US" }, { ...at("Toledo", 39.86, -4.02, 85_000), country_code: "ES" }];
    const db = {
      rpc: vi.fn(async (_fn: string, args: { q: string }) => {
        asked.push(args.q);
        return { data: args.q === "toledo" ? toledos : [], error: null };
      }),
    };
    const madrid = { lat: 40.42, lng: -3.7, country: "Spain" };
    expect(await cityPointsFor(["", "Toledo"], db, [madrid, null])).toEqual([madrid, { lat: 39.86, lng: -4.02, country: "ES" }]);
    expect(asked).toEqual(["toledo"]);
  });
});
