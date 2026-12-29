// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eqOf, fakeSupabase, type FakeQuery } from "@/tests/fake-supabase";

/**
 * The wizard's first field. The real route runs, with only Supabase and the open
 * geocoder faked: the curated list answers what the term contains, the way the real
 * query does, so a misspelling really finds nothing there.
 */

const PLACES = [
  { id: "1", name: "Paris", country: "France", city: "Paris", latitude: 48.8, longitude: 2.3, rating: 5 },
  { id: "2", name: "Kuala Lumpur", country: "Malaysia", city: "Kuala Lumpur", latitude: 3.1, longitude: 101.7, rating: 4 },
  { id: "3", name: "Bangkok", country: "Thailand", city: "Bangkok", latitude: 13.7, longitude: 100.5, rating: 5 },
  { id: "4", name: "Phuket", country: "Thailand", city: "Phuket", latitude: 7.9, longitude: 98.4, rating: 4 },
  { id: "5", name: "Venice", country: "Italy", city: "Venice", latitude: 45.4, longitude: 12.3, rating: 5 },
  { id: "6", name: "Mexico City", country: "Mexico", city: "Mexico City", latitude: 19.4, longitude: -99.1, rating: 4 },
  { id: "7", name: "Valencia", country: "Spain", city: "Valencia", latitude: 39.5, longitude: -0.4, rating: 4 },
  { id: "8", name: "Florence", country: "Italy", city: "Florence", latitude: 43.8, longitude: 11.3, rating: 5 },
  { id: "9", name: "Naples", country: "Italy", city: "Naples", latitude: 40.9, longitude: 14.3, rating: 4 },
  { id: "10", name: "Beijing", country: "China", city: "Beijing", latitude: 39.9, longitude: 116.4, rating: 4 },
  { id: "11", name: "London", country: "United Kingdom", city: "London", latitude: 51.5, longitude: -0.1, rating: 5 },
  { id: "12", name: "Edinburgh", country: "United Kingdom", city: "Edinburgh", latitude: 55.9, longitude: -3.2, rating: 4 },
  { id: "13", name: "Berlin", country: "Germany", city: "Berlin", latitude: 52.5, longitude: 13.4, rating: 5 },
  { id: "14", name: "Hamburg", country: "Germany", city: "Hamburg", latitude: 53.6, longitude: 10, rating: 4 },
  { id: "15", name: "Athens", country: "Greece", city: "Athens", latitude: 38, longitude: 23.7, rating: 4 },
  { id: "16", name: "Honolulu", country: "United States", city: "Honolulu", latitude: 21.3, longitude: -157.9, rating: 5 },
  { id: "17", name: "Los Angeles", country: "United States", city: "Los Angeles", latitude: 34.1, longitude: -118.2, rating: 4 },
  { id: "18", name: "Amsterdam", country: "Netherlands", city: "Amsterdam", latitude: 52.4, longitude: 4.9, rating: 5 },
  { id: "19", name: "Granada", country: "Spain", city: "Granada", latitude: 37.2, longitude: -3.6, rating: 4 },
];

const s = vi.hoisted(() => ({
  geo: [] as Array<Record<string, unknown>>,
  // What the city table answers for a name of its own, when a test sets one.
  geoFor: {} as Record<string, Array<Record<string, unknown>>>,
  listError: null as unknown,
  geocoder: [] as Array<Record<string, unknown>>,
  geocoderCalls: 0,
  // The city table's rows as a test sets them, with their state (admin1) and the text its search reads.
  cities: [] as Array<Record<string, unknown>>,
  // The city table can't be read beyond search_geo_cities.
  cityReadFails: false,
  // Curated places one test adds to the list.
  places: [] as Array<{ id: string; name: string; country: string; city: string; latitude: number | null; longitude: number | null; rating: number }>,
}));

// The curated query as the real one reads it: each "column.ilike.%term%" in its or() is a column holding the term.
const holds = (place: (typeof s.places)[number], or: string) =>
  or.split(",").some((condition) => {
    const [, column, term] = condition.match(/^(\w+)\.ilike\.%(.*)%$/) ?? [];
    return column !== undefined && String(place[column as keyof typeof place] ?? "").toLowerCase().includes(term.toLowerCase());
  });

const filterOf = (q: FakeQuery, op: string, column: string) => q.filters.find(([o, c]) => o === op && c === column)?.[2];
const term = (pattern: unknown) => String(pattern ?? "").replace(/^%|%$/g, "").toLowerCase();
// A LIKE pattern as the database reads it: % is any text, and the rest must match as written.
const likes = (pattern: unknown, text: string) =>
  new RegExp(`^${String(pattern).split("%").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`).test(text);

// The city table read beyond search_geo_cities, as the real one answers: the states of places by id, or a state's
// places whose text holds a name, in the order asked for.
const cityTable = (q: FakeQuery) => {
  if (s.cityReadFails) return { data: null, error: { message: "timeout" } };
  const ids = filterOf(q, "in", "id");
  if (Array.isArray(ids)) {
    return { data: s.cities.filter((c) => ids.includes(c.id)).map(({ id, admin1 }) => ({ id, admin1 })), error: null };
  }
  const rows = s.cities
    .filter((c) => c.country_code === eqOf(q, "country_code") && c.admin1 === eqOf(q, "admin1"))
    .filter((c) => likes(filterOf(q, "like", "search_text"), String(c.search ?? c.name).toLowerCase()));
  if (q.orderBy?.includes("population")) {
    const biggestFirst = q.descending?.includes("population") ? -1 : 1;
    rows.sort((a, b) => biggestFirst * (Number(a.population ?? 0) - Number(b.population ?? 0)));
  }
  return { data: rows.slice(0, q.limitTo), error: null };
};

const client = fakeSupabase((q: FakeQuery) => {
  if (q.table === "search_geo_cities") {
    const { q: name, lim } = q.value as { q: string; lim: number };
    return { data: (s.geoFor[name] ?? s.geo).slice(0, lim), error: null };
  }
  if (q.table === "geo_cities") return cityTable(q);
  if (q.table !== "destinations") return { data: null, error: null };
  const places = [...PLACES, ...s.places];
  if (q.limitTo === undefined) return { data: s.listError ? null : places, error: s.listError };
  const named = filterOf(q, "ilike", "name");
  if (named !== undefined) {
    return { data: places.filter((p) => p.country === eqOf(q, "country") && p.name.toLowerCase().includes(term(named))), error: null };
  }
  return { data: places.filter((p) => holds(p, q.or ?? "")), error: null };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client.client }));

const { POST } = await import("./route");

const search = async (input: string) => {
  const res = await POST(
    new NextRequest("https://monkeytravel.app/api/destinations/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input, limit: 8, locale: "en" }),
    })
  );
  const body = await res.json();
  const predictions = body.predictions as Array<{ mainText: string; secondaryText: string; fullText: string }>;
  return { status: res.status, found: predictions.map((p) => `${p.mainText}, ${p.secondaryText}`), full: predictions.map((p) => p.fullText) };
};
const GEO_TAILANDIA = { id: 77, name: "Tailândia", country_code: "BR", latitude: -2.9, longitude: -48.9 };
const GEO_PARMA = { id: 78, name: "Parma", country_code: "IT", latitude: 44.8, longitude: 10.3 };

beforeEach(() => {
  s.geo = [];
  s.geoFor = {};
  s.listError = null;
  s.geocoder = [];
  s.geocoderCalls = 0;
  s.cities = [];
  s.cityReadFails = false;
  s.places = [];
  client.log.length = 0;
  vi.stubGlobal("fetch", async () => {
    s.geocoderCalls++;
    return new Response(JSON.stringify({ features: s.geocoder }), { status: 200 });
  });
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a misspelled destination", () => {
  it("finds the curated place, not a village the open geocoder has with a similar name", async () => {
    s.geocoder = [{ properties: { osm_id: 1, osm_type: "N", osm_key: "place", osm_value: "village", name: "Kuala Lumpur", country: "Indonesia", countrycode: "ID" }, geometry: { coordinates: [0, 0] } }];
    const { found } = await search("KUALUMPUR");
    expect(found).toEqual(["Kuala Lumpur, Malaysia"]);
    expect(s.geocoderCalls).toBe(0);
  });

  it("puts the curated place ahead of a name that only contains the letters", async () => {
    s.geo = [{ id: 5, name: "Kyparissia", country_code: "GR", latitude: 37, longitude: 21 }];
    expect((await search("Pariss")).found).toEqual(["Paris, France", "Kyparissia, Greece"]);
  });

  it("lists a place once when the city table finds it too", async () => {
    s.geo = [{ id: 6, name: "Bangkok", country_code: "TH", latitude: 13.7, longitude: 100.5 }, GEO_TAILANDIA];
    expect((await search("Bankok")).found).toEqual(["Bangkok, Thailand", "Tailândia, Brazil"]);
  });

  it("reads a misspelled country as its curated places, ahead of a small town that starts the same", async () => {
    s.geo = [GEO_TAILANDIA];
    expect((await search("Tailand")).found).toEqual(["Bangkok, Thailand", "Phuket, Thailand", "Tailândia, Brazil"]);
  });

  it("still finds what the open geocoder has when nothing is close", async () => {
    s.geocoder = [{ properties: { osm_id: 2, osm_type: "N", osm_key: "place", osm_value: "town", name: "Zzyzx", country: "United States", countrycode: "US" }, geometry: { coordinates: [0, 0] } }];
    expect((await search("Zzyzx")).found).toEqual(["Zzyzx, United States"]);
  });
});

describe("a name spelled right", () => {
  it("answers the curated place, and doesn't read the whole list", async () => {
    expect((await search("Bangkok")).found).toEqual(["Bangkok, Thailand"]);
    expect(client.log.filter((q) => q.table === "destinations" && q.limitTo === undefined)).toEqual([]);
  });

  it("doesn't read the whole list while the name is still being typed", async () => {
    expect((await search("Bangko")).found).toEqual(["Bangkok, Thailand"]);
    expect(client.log.filter((q) => q.table === "destinations" && q.limitTo === undefined)).toEqual([]);
  });

  it("answers a real place with the name typed, with no near match added", async () => {
    s.geo = [GEO_PARMA];
    expect((await search("Parma")).found).toEqual(["Parma, Italy"]);
    s.geo = [{ ...GEO_PARMA, name: "Pariss" }];
    expect((await search("Pariss")).found).toEqual(["Pariss, Italy"]);
  });
});

// Enter takes the first row: "Nice" + Enter planned Venice, which only contains the letters, and "Bath" the bigger
// Bathinda.
describe("a place named exactly what was typed", () => {
  const city = (id: number, name: string, country_code: string, population: number) => ({ id, name, country_code, latitude: 0, longitude: 0, population });

  it("goes first, ahead of a curated place that only contains the letters and a bigger city that starts with them", async () => {
    s.geo = [city(11, "Nice", "FR", 342669), city(12, "Nicetown-Tioga", "US", 30000)];
    expect((await search("Nice")).found).toEqual(["Nice, France", "Venice, Italy", "Nicetown-Tioga, United States"]);
    s.geo = [city(13, "Bathinda", "IN", 285813), city(14, "Bath", "GB", 88859), city(15, "Bathurst", "AU", 37000)];
    expect((await search("bath")).found).toEqual(["Bath, United Kingdom", "Bathinda, India", "Bathurst, Australia"]);
  });

  it("is a city of some size: a country typed as the destination keeps its curated place ahead of a town of that name", async () => {
    s.geo = [city(16, "Mexico", "PH", 43694)];
    expect((await search("Mexico")).found).toEqual(["Mexico City, Mexico", "Mexico, Philippines"]);
  });

  it("keeps a curated place of that name ahead of a bigger city of the same name", async () => {
    s.geo = [city(17, "Valencia", "VE", 1619470)];
    expect((await search("Valencia")).found).toEqual(["Valencia, Spain", "Valencia, Venezuela"]);
  });

  it("leaves the order as it was when only part of a name is typed", async () => {
    s.geo = [city(11, "Nice", "FR", 342669)];
    expect((await search("nic")).found).toEqual(["Venice, Italy", "Nice, France"]);
  });
});

// The city table also finds a place by its other names: Koror in Palau was "Little Tokyo", and a town near Venice, Italy
// lists "Venice" among its names. Typing a famous name offered those beside the place itself.
describe("a place found only by another of its names", () => {
  const city = (id: number, name: string, country_code: string, population: number, ascii_name?: string) => ({ id, name, ascii_name, country_code, latitude: 0, longitude: 0, population });

  it("is left out when what was typed has its own place", async () => {
    s.geo = [city(21, "Tokyo", "JP", 9733276), city(22, "Nishi-Tokyo-shi", "JP", 207388), city(23, "Koror Town", "PW", 12676), city(24, "Tsukiji", "JP", 8268)];
    expect((await search("Tokyo")).found).toEqual(["Tokyo, Japan", "Nishi-Tokyo-shi, Japan"]);
    s.geo = [city(25, "New York City", "US", 8804190), city(26, "Buffalo", "US", 258071), city(27, "East New York", "US", 173198), city(28, "Albany", "US", 101228)];
    expect((await search("new york")).found).toEqual(["New York City, United States", "East New York, United States"]);
  });

  it("is left out beside a curated place whose name starts with what was typed, even half typed", async () => {
    s.geo = [city(31, "Venice", "US", 40885), city(32, "Dayton", "US", 135512), city(33, "Venice Gardens", "US", 7104)];
    expect((await search("Venice")).found).toEqual(["Venice, Italy", "Venice, United States", "Venice Gardens, United States"]);
    s.geo = [city(32, "Dayton", "US", 135512)];
    expect((await search("Veni")).found).toEqual(["Venice, Italy"]);
  });

  it("still finds a city by its former or local name when nothing goes by that name", async () => {
    s.geo = [city(41, "Ho Chi Minh City", "VN", 8993082)];
    expect((await search("Saigon")).found).toEqual(["Ho Chi Minh City, Vietnam"]);
    // A town with the word inside its name, not first, isn't the place typed, however big.
    s.geo = [city(42, "Prague", "CZ", 1165581), city(43, "Nova Praha", "UA", 60000)];
    expect((await search("praha")).found).toEqual(["Prague, Czech Republic", "Nova Praha, Ukraine"]);
  });

  it("counts a small town of that name as no reason to drop the city meant", async () => {
    s.geo = [city(44, "Ho Chi Minh City", "VN", 8993082), city(45, "Saigon", "PH", 4000)];
    expect((await search("Saigon")).found).toEqual(["Ho Chi Minh City, Vietnam", "Saigon, Philippines"]);
  });

  it("reads the plain-letters name too: \"lodz\" is Łódź's own name", async () => {
    s.geo = [city(51, "Łódź", "PL", 672185, "Lodz"), city(52, "Zgierz", "PL", 56000)];
    expect((await search("lodz")).found).toEqual(["Łódź, Poland"]);
  });
});

// The city table reads "Vietri" as Việt Trì, by its letters, and doesn't have Vietri sul Mare: the open map does.
describe("a name nothing found goes by", () => {
  const city = (id: number, name: string, country_code: string, population: number, latitude = 0, longitude = 0) => ({ id, name, country_code, latitude, longitude, population });
  const town = (osm_id: number, name: string, countrycode: string, country: string, at: [number, number]) => ({
    geometry: { coordinates: at },
    properties: { osm_id, osm_key: "place", osm_value: "town", name, country, countrycode },
  });
  const VIET_TRI = city(301, "Việt Trì", "VN", 214777, 21.3, 105.4);
  const VIETRI_SUL_MARE = town(1, "Vietri sul Mare", "IT", "Italy", [14.7, 40.7]);

  it("asks the open map too, for towns whose own name starts with it", async () => {
    s.geo = [VIET_TRI];
    s.geocoder = [VIETRI_SUL_MARE, town(2, "Salerno", "IT", "Italy", [14.8, 40.7])];
    expect((await search("Vietri")).found).toEqual(["Việt Trì, Vietnam", "Vietri sul Mare, Italy"]);
  });

  it("doesn't list a city again under the name typed", async () => {
    s.geo = [city(302, "Prague", "CZ", 1165581, 50.1, 14.4)];
    s.geocoder = [town(3, "Praha", "CZ", "Czechia", [14.42, 50.09]), town(4, "Praha", "SK", "Slovakia", [19.5, 48.4])];
    expect((await search("praha")).found).toEqual(["Prague, Czech Republic", "Praha, Slovakia"]);
  });

  it("lists two towns that face each other across a border", async () => {
    s.geo = [city(305, "Komárno", "SK", 34000, 47.76, 18.13)];
    s.geocoder = [town(5, "Komárom", "HU", "Hungary", [18.12, 47.74])];
    expect((await search("Komarom")).found).toEqual(["Komárno, Slovakia", "Komárom, Hungary"]);
  });

  it("leaves the map alone when a place goes by the name typed, or the name is short", async () => {
    s.geocoder = [VIETRI_SUL_MARE];
    s.geo = [VIET_TRI, city(303, "Vietri di Potenza", "IT", 2700)];
    await search("Vietri");
    s.geo = [VIET_TRI];
    await search("vie");
    expect(s.geocoderCalls).toBe(0);
  });

  it("keeps what was found when the map doesn't answer", async () => {
    s.geo = [VIET_TRI];
    vi.stubGlobal("fetch", async () => {
      throw new Error("timeout");
    });
    expect((await search("Vietri")).found).toEqual(["Việt Trì, Vietnam"]);
  });
});

// People type a place in their own language: "Florencia" is Spanish for Florence, "Mosca" Italian for Moscow, and the
// alias list names the place meant. The first row went to a town of that very name instead (Florencia in Colombia),
// and Enter takes the first row.
describe("a name the alias list knows", () => {
  const city = (id: number, name: string, country_code: string, population: number) => ({ id, name, country_code, latitude: 0, longitude: 0, population });
  const looked = () => client.log.filter((q) => q.table === "search_geo_cities").map((q) => (q.value as { q: string }).q);

  it("puts the place it names first, ahead of a city of some size with the very name typed", async () => {
    s.geo = [city(61, "Florencia", "CO", 168346)];
    expect((await search("Florencia")).found).toEqual(["Florence, Italy", "Florencia, Colombia"]);
    expect(looked()).toEqual(["florencia"]);
  });

  it("puts the place it names first when the city table found it by another of its names", async () => {
    s.geo = [city(62, "Génova", "CO", 8000), city(63, "Genoa", "IT", 580223)];
    expect((await search("Genova")).found).toEqual(["Genoa, Italy", "Génova, Colombia"]);
  });

  it("reads the name with or without its accents", async () => {
    s.geo = [city(64, "Pekin", "US", 32000)];
    expect((await search("Pekin")).found).toEqual(["Beijing, China", "Pekin, United States"]);
    expect((await search("Pekín")).found).toEqual(["Beijing, China", "Pekin, United States"]);
    s.geo = [city(65, "Napoles", "PH", 3000)];
    expect((await search("napoles")).found).toEqual(["Naples, Italy", "Napoles, Philippines"]);
    // Moscú, typed plain: nothing curated, nothing found by the letters, so only the place it names answers.
    s.geo = [];
    s.geoFor.moscow = [city(67, "Moscow", "RU", 10381222)];
    expect((await search("Moscu")).found).toEqual(["Moscow, Russia"]);
  });

  it("looks up a place it names that neither search found, by that place's own name, and reads no whole list", async () => {
    s.geo = [city(66, "Moscardó", "ES", 26000)];
    s.geoFor.moscow = [city(67, "Moscow", "RU", 10381222), city(68, "Moscow", "US", 25000)];
    expect((await search("Mosca")).found).toEqual(["Moscow, Russia", "Moscardó, Spain"]);
    expect(looked()).toEqual(["mosca", "moscow"]);
    expect(client.log.filter((q) => q.table === "destinations" && q.limitTo === undefined)).toEqual([]);
  });

  it("leaves out a curated place that only holds the letters of one it names: France isn't Venice", async () => {
    s.geo = [city(69, "Franceville", "GA", 110568)];
    s.geoFor.nice = [city(11, "Nice", "FR", 342669), city(70, "Niceville", "US", 15000)];
    s.geoFor.lyon = [city(71, "Lyon", "FR", 522969)];
    expect((await search("France")).found).toEqual(["Paris, France", "Nice, France", "Lyon, France", "Franceville, GA"]);
    expect(looked()).toEqual(["france", "nice", "lyon"]);
  });

  it("looks up no country it names, and nothing when the rest was found, and keeps that country's curated places", async () => {
    expect((await search("UK")).found).toEqual(["London, United Kingdom", "Edinburgh, United Kingdom"]);
    expect(looked()).toEqual(["uk"]);
  });

  it("orders the places it names as it names them", async () => {
    expect((await search("Italy")).found).toEqual(["Florence, Italy", "Venice, Italy"]);
    expect(looked()).toEqual(["italy", "rome", "milan"]);
  });

  it("takes a city whose name goes on (Washington, D.C.), not one that only starts with the letters (Niceville)", async () => {
    // Nothing says which country, so the biggest goes, not a smaller town named just that.
    s.geoFor.washington = [city(81, "Washington, D.C.", "US", 689545), city(82, "Washington", "GB", 67085)];
    expect((await search("DC")).found).toEqual(["Washington, D.C., United States"]);
    s.geoFor.nice = [city(70, "Niceville", "US", 15000)];
    s.geoFor.lyon = [city(71, "Lyon", "FR", 522969)];
    expect((await search("France")).found).toEqual(["Paris, France", "Lyon, France"]);
  });

  it("lists a city once when two of the names it gives find it", async () => {
    s.geoFor["new york city"] = [city(25, "New York City", "US", 8804190)];
    s.geoFor["new york"] = [city(25, "New York City", "US", 8804190)];
    expect((await search("NY")).found).toEqual(["New York City, United States"]);
  });

  it("answers no more places than were asked for", async () => {
    s.geo = Array.from({ length: 8 }, (_, i) => city(90 + i, `Franceville ${i + 1}`, "GA", 1000));
    s.geoFor.nice = [city(11, "Nice", "FR", 342669)];
    s.geoFor.lyon = [city(71, "Lyon", "FR", 522969)];
    const { found } = await search("France");
    expect(found).toHaveLength(8);
    expect(found.slice(0, 3)).toEqual(["Paris, France", "Nice, France", "Lyon, France"]);
  });
});

// The site speaks Spanish, Italian and Portuguese, and the curated list keeps countries in English: "Alemania" found
// nothing, "Tailandia" a town in Brazil, "Grecia" a town in Costa Rica. A country's name in any of those languages
// finds what its English name finds.
describe("a country named in one of the site's languages", () => {
  const city = (id: number, name: string, country_code: string, population: number) => ({ id, name, country_code, latitude: 0, longitude: 0, population });

  it("finds the country's curated places, ahead of a town with that name", async () => {
    s.geo = [city(101, "Alemania", "PH", 9000)];
    expect((await search("Alemania")).found).toEqual(["Berlin, Germany", "Hamburg, Germany", "Alemania, Philippines"]);
    s.geo = [];
    expect((await search("Alemanha")).found).toEqual(["Berlin, Germany", "Hamburg, Germany"]);
    expect((await search("Germania")).found).toEqual(["Berlin, Germany", "Hamburg, Germany"]);
    expect((await search("Reino Unido")).found).toEqual(["London, United Kingdom", "Edinburgh, United Kingdom"]);
  });

  it("finds what the country's English name finds when the alias list names its places", async () => {
    s.geoFor["chiang mai"] = [city(102, "Chiang Mai", "TH", 200952)];
    const thailand = ["Bangkok, Thailand", "Phuket, Thailand", "Chiang Mai, Thailand"];
    expect((await search("Thailand")).found).toEqual(thailand);
    s.geo = [GEO_TAILANDIA];
    expect((await search("Tailandia")).found).toEqual([...thailand, "Tailândia, Brazil"]);
    expect((await search("Tailândia")).found).toEqual([...thailand, "Tailândia, Brazil"]);
  });

  it("puts the country's places ahead of a city of some size named like it, in English too", async () => {
    s.geo = [city(103, "Greece", "US", 96095)];
    expect((await search("Greece")).found).toEqual(["Athens, Greece", "Greece, United States"]);
    s.geo = [city(104, "Grecia", "CR", 15000)];
    expect((await search("Grecia")).found).toEqual(["Athens, Greece", "Grecia, Costa Rica"]);
  });

  it("puts the places an alias names ahead of the rest of the country it names", async () => {
    // "usa" names the United States first, then New York City and Los Angeles.
    s.geoFor["new york city"] = [city(25, "New York City", "US", 8804190)];
    expect((await search("USA")).found).toEqual(["New York City, United States", "Los Angeles, United States", "Honolulu, United States"]);
  });

  it("gives Scotland its own places, not the United Kingdom's first", async () => {
    s.geoFor.glasgow = [city(105, "Glasgow", "GB", 591620)];
    expect((await search("Scotland")).found).toEqual(["Edinburgh, United Kingdom", "Glasgow, United Kingdom"]);
    expect((await search("Escocia")).found).toEqual(["Edinburgh, United Kingdom", "Glasgow, United Kingdom"]);
  });

  it("finds a country written the way people write it, beyond the region names", async () => {
    expect((await search("Holanda")).found).toEqual(["Amsterdam, Netherlands"]);
    expect((await search("Olanda")).found).toEqual(["Amsterdam, Netherlands"]);
    const unitedStates = ["Honolulu, United States", "Los Angeles, United States"];
    expect((await search("Estados Unidos")).found).toEqual(unitedStates);
    for (const name of ["EEUU", "EE.UU.", "EE. UU.", "EUA"]) expect((await search(name)).found).toEqual(unitedStates);
  });

  it("leaves a name that isn't a country as it was", async () => {
    expect((await search("Bangko")).found).toEqual(["Bangkok, Thailand"]);
  });
});

// Typed in the planner in another language and found nothing at all.
describe("a city named in another language the city table doesn't know", () => {
  const city = (id: number, name: string, country_code: string, population: number) => ({ id, name, country_code, latitude: 0, longitude: 0, population });

  it("finds the city", async () => {
    s.geoFor["new york city"] = [city(25, "New York City", "US", 8804190)];
    for (const name of ["Nueva York", "Nova York", "Nova Iorque", "Nuova York"]) {
      expect((await search(name)).found).toEqual(["New York City, United States"]);
    }
    s.geo = [city(106, "Ginebra", "CO", 20000)];
    s.geoFor.geneva = [city(107, "Geneva", "CH", 183981)];
    expect((await search("Ginebra")).found).toEqual(["Geneva, Switzerland", "Ginebra, Colombia"]);
  });
});

// A country the curated list has no place in offered whatever holds its letters: "Cyprus" a village whose other names
// hold the word, "Malta" a town in Brazil, "Jamaica" a district of New York, "Chipre" nothing. Enter takes the first row.
describe("a country with no curated place", () => {
  const city = (id: number, name: string, country_code: string, population: number) => ({ id, name, country_code, latitude: 0, longitude: 0, population });
  const KITI = city(201, "Kíti", "CY", 3000);
  const cyprus = ["Paphos, Cyprus", "Limassol, Cyprus", "Larnaca, Cyprus"];
  const cyprusCities = () => {
    s.geoFor.paphos = [city(202, "Paphos", "CY", 35961)];
    s.geoFor.limassol = [city(203, "Limassol", "CY", 154000)];
    s.geoFor.larnaca = [city(204, "Larnaca", "CY", 72000)];
  };

  it("finds the places a trip there is planned for, in any of the site's languages, not a village found by another name", async () => {
    cyprusCities();
    s.geo = [KITI];
    expect((await search("Cyprus")).found).toEqual(cyprus);
    s.geo = [];
    for (const name of ["Chipre", "Cipro", "Chypre", "Zypern"]) expect((await search(name)).found).toEqual(cyprus);
  });

  it("keeps what the city table found when none of the places named is found", async () => {
    s.geo = [KITI];
    expect((await search("Cyprus")).found).toEqual(["Kíti, Cyprus"]);
  });

  it("puts the places ahead of a town that has the country's name, and leaves out one found by another name", async () => {
    s.geo = [city(211, "Malta", "BR", 5000), city(212, "Meikle Earnock", "GB", 9000)];
    s.geoFor.valletta = [city(213, "Valletta", "MT", 6794)];
    s.geoFor.sliema = [city(214, "Sliema", "MT", 16000)];
    expect((await search("Malta")).found).toEqual(["Valletta, Malta", "Sliema, Malta", "Malta, Brazil"]);
  });

  it("looks each place up in that country, past a bigger namesake elsewhere", async () => {
    s.geoFor["montego bay"] = [city(221, "Montego Bay", "JM", 110000)];
    s.geoFor.negril = [city(222, "Negril", "JM", 6000)];
    s.geoFor["ocho rios"] = [city(223, "Ocho Rios", "JM", 16000)];
    s.geoFor.kingston = [
      city(224, "Kingston upon Hull", "GB", 314018),
      city(225, "Kingston", "CA", 132485),
      city(226, "Kingston", "US", 23000),
      city(227, "Kingston", "AU", 15000),
      city(228, "Kingston", "JM", 937700),
    ];
    expect((await search("Jamaica")).found).toEqual(["Montego Bay, Jamaica", "Negril, Jamaica", "Ocho Rios, Jamaica", "Kingston, Jamaica"]);
  });

  it("takes the city named just that in the country, ahead of a bigger one whose name goes on", async () => {
    s.geoFor["punta cana"] = [city(231, "Punta Cana", "DO", 43000)];
    s.geoFor["santo domingo"] = [city(232, "Santo Domingo Este", "DO", 948885), city(233, "Santo Domingo", "DO", 2201941)];
    s.geoFor["puerto plata"] = [city(234, "Puerto Plata", "DO", 146000)];
    const dominicanRepublic = ["Punta Cana, Dominican Republic", "Santo Domingo, Dominican Republic", "Puerto Plata, Dominican Republic"];
    expect((await search("Dominican Republic")).found).toEqual(dominicanRepublic);
    expect((await search("República Dominicana")).found).toEqual(dominicanRepublic);
  });

  it("takes no place of that name in another country, curated or found by the letters", async () => {
    s.geoFor.granada = [city(241, "Granada", "ES", 232208), city(242, "Granada", "NI", 89409)];
    s.geoFor.leon = [city(243, "León", "MX", 1238962), city(244, "León", "NI", 144538)];
    s.geoFor.managua = [city(245, "Managua", "NI", 973087)];
    expect((await search("Nicaragua")).found).toEqual(["Granada, Nicaragua", "León, Nicaragua", "Managua, Nicaragua"]);
    s.geo = [city(246, "San Salvador", "AR", 60000)];
    s.geoFor["san salvador"] = [city(247, "San Salvador", "SV", 525990)];
    s.geoFor["santa ana"] = [city(248, "Santa Ana", "US", 334217), city(249, "Santa Ana", "SV", 176661)];
    expect((await search("El Salvador")).found).toEqual(["San Salvador, El Salvador", "Santa Ana, El Salvador"]);
  });

  it("keeps a city of some size that has the country's name right after the place it names", async () => {
    s.geo = [city(251, "Armenia", "CO", 315328), city(252, "Armenia", "SV", 25000)];
    s.geoFor.yerevan = [city(253, "Yerevan", "AM", 1093485)];
    expect((await search("Armenia")).found).toEqual(["Yerevan, Armenia", "Armenia, Colombia", "Armenia, El Salvador"]);
  });

  it("reads the country's short name too", async () => {
    s.geoFor.sarajevo = [city(261, "Sarajevo", "BA", 696731)];
    s.geoFor.mostar = [city(262, "Mostar", "BA", 104518)];
    s.geoFor["banja luka"] = [city(263, "Banja Luka", "BA", 221106)];
    const bosnia = ["Sarajevo, Bosnia and Herzegovina", "Mostar, Bosnia and Herzegovina", "Banja Luka, Bosnia and Herzegovina"];
    for (const name of ["Bosnia", "Bosnia and Herzegovina", "Bosnia y Herzegovina"]) expect((await search(name)).found).toEqual(bosnia);
  });
});

// The United States has many towns of one name: "Jackson" listed one, labelled like any other, and a plan picked from it
// was for Mississippi's when Wyoming's was meant. Typing the state after it found nothing.
const US = {
  jacksonMS: { id: 301, name: "Jackson", country_code: "US", admin1: "MS", latitude: 32.3, longitude: -90.18, population: 153701 },
  jacksonTN: { id: 302, name: "Jackson", country_code: "US", admin1: "TN", latitude: 35.61, longitude: -88.81, population: 66975 },
  jacksonvilleFL: { id: 303, name: "Jacksonville", country_code: "US", admin1: "FL", latitude: 30.33, longitude: -81.66, population: 1009833 },
  jacksonWY: { id: 304, name: "Jackson", country_code: "US", admin1: "WY", latitude: 43.48, longitude: -110.76, population: 10523, search: "jackson jackson hole" },
  northJacksonWY: { id: 305, name: "North Jackson", country_code: "US", admin1: "WY", latitude: 43.6, longitude: -110.7, population: 20000 },
  portlandME: { id: 306, name: "Portland", country_code: "US", admin1: "ME", latitude: 43.66, longitude: -70.26, population: 66881 },
  southPortlandME: { id: 307, name: "South Portland", country_code: "US", admin1: "ME", latitude: 43.64, longitude: -70.24, population: 25556 },
  portlandOR: { id: 308, name: "Portland", country_code: "US", admin1: "OR", latitude: 45.52, longitude: -122.68, population: 652503 },
  losAngelesCA: { id: 309, name: "Los Angeles", country_code: "US", admin1: "CA", latitude: 34.05, longitude: -118.24, population: 3971883 },
  losAngelesTX: { id: 310, name: "Los Angeles", country_code: "US", admin1: "TX", latitude: 26.9, longitude: -97.9, population: 6000 },
  honoluluHI: { id: 311, name: "Honolulu", country_code: "US", admin1: "HI", latitude: 21.31, longitude: -157.86, population: 371657 },
  sausalitoCA: { id: 312, name: "Sausalito", country_code: "US", admin1: "CA", latitude: 37.86, longitude: -122.49, population: 7000 },
};
// What search_geo_cities answers for a row: no state, which the route reads by id.
const rpcRow = ({ admin1: _state, search: _text, ...row }: Record<string, unknown>) => row;

describe("a place in the United States", () => {
  it("names its state, so places of one name stay apart", async () => {
    s.cities = [US.jacksonvilleFL, US.jacksonMS, US.jacksonTN];
    s.geo = s.cities.map(rpcRow);
    const { found, full } = await search("Jackson");
    expect(found).toEqual(["Jackson, Mississippi, United States", "Jackson, Tennessee, United States", "Jacksonville, Florida, United States"]);
    // The text a pick puts in the box, which the plan is made from.
    expect(full[1]).toBe("Jackson, Tennessee, United States");
  });

  it("reads the states of the places found in one read, and none for a place elsewhere", async () => {
    s.cities = [US.jacksonMS, US.jacksonTN];
    s.geo = [...s.cities.map(rpcRow), { id: 9, name: "Jackson", country_code: "AU", latitude: 0, longitude: 0, population: 900 }];
    await search("Jackson");
    const reads = client.log.filter((q) => q.table === "geo_cities");
    expect(reads.map((q) => filterOf(q, "in", "id"))).toEqual([[301, 302]]);
  });

  it("keeps a curated city once, as it is, beside a place of that name far from it", async () => {
    s.cities = [US.losAngelesCA, US.losAngelesTX];
    s.geo = s.cities.map(rpcRow);
    const { found, full } = await search("Los Angeles");
    expect(found).toEqual(["Los Angeles, United States", "Los Angeles, Texas, United States"]);
    expect(full[0]).toBe("Los Angeles, United States");
  });

  it("isn't a curated city near it with another name", async () => {
    s.cities = [US.honoluluHI, { id: 321, name: "East Honolulu", country_code: "US", admin1: "HI", latitude: 21.29, longitude: -157.72, population: 49914 }];
    s.geo = s.cities.map(rpcRow);
    expect((await search("Honolulu")).found).toEqual(["Honolulu, United States", "East Honolulu, Hawaii, United States"]);
  });

  it("tells two towns of one name apart across a state line, however near", async () => {
    s.cities = [
      { id: 318, name: "Kansas City", country_code: "US", admin1: "MO", latitude: 39.1, longitude: -94.58, population: 508090 },
      { id: 319, name: "Kansas City", country_code: "US", admin1: "KS", latitude: 39.11, longitude: -94.63, population: 156607 },
    ];
    s.geo = s.cities.map(rpcRow);
    expect((await search("Kansas City")).found).toEqual(["Kansas City, Missouri, United States", "Kansas City, Kansas, United States"]);
  });

  it("reads no states when no place found is in the United States", async () => {
    s.geo = [GEO_PARMA];
    await search("Parma");
    expect(client.log.filter((q) => q.table === "geo_cities")).toEqual([]);
  });

  it("keeps the capital's name as it is, which already says its district", async () => {
    s.cities = [{ id: 314, name: "Washington, D.C.", country_code: "US", admin1: "DC", latitude: 38.9, longitude: -77.04, population: 689545 }];
    s.geo = s.cities.map(rpcRow);
    expect((await search("Washington")).full).toEqual(["Washington, D.C., United States"]);
  });

  it("is the curated city when only the punctuation of its name differs", async () => {
    s.places = [{ id: "20", name: "Washington DC", country: "United States", city: "Washington", latitude: 38.9, longitude: -77.04, rating: 5 }];
    s.cities = [{ id: 314, name: "Washington, D.C.", country_code: "US", admin1: "DC", latitude: 38.91, longitude: -77.03, population: 689545 }];
    s.geo = s.cities.map(rpcRow);
    expect((await search("Washington")).found).toEqual(["Washington DC, United States"]);
  });

  it("is the curated city of its name when it has no point to tell them apart, as before", async () => {
    s.cities = [{ ...US.losAngelesTX, latitude: null, longitude: null }];
    s.geo = [...s.cities.map(rpcRow), { id: 400, name: "Los Ángeles", country_code: "CL", latitude: -37.47, longitude: -72.35, population: 202331 }];
    expect((await search("Los Angeles")).found).toEqual(["Los Angeles, United States", "Los Ángeles, Chile"]);
  });

  it("is the curated place when the curated one has no point, written with or without its accent", async () => {
    s.places = [{ id: "21", name: "Cordoba", country: "Argentina", city: "Cordoba", latitude: null, longitude: null, rating: 4 }];
    s.geo = [
      { id: 401, name: "Córdoba", country_code: "AR", latitude: -31.41, longitude: -64.18, population: 1428214 },
      { id: 402, name: "Córdoba", country_code: "ES", latitude: 37.88, longitude: -4.77, population: 325708 },
    ];
    expect((await search("Cordoba")).found).toEqual(["Cordoba, Argentina", "Córdoba, Spain"]);
  });

  it("isn't a curated city of its name in another country, point or not", async () => {
    s.cities = [{ id: 315, name: "Paris", country_code: "US", admin1: "TX", latitude: null, longitude: null, population: 24782 }];
    s.geo = s.cities.map(rpcRow);
    expect((await search("Paris")).found).toEqual(["Paris, France", "Paris, Texas, United States"]);
  });

  it("names its state when an alias names it and the city table finds it by that name", async () => {
    const newYork = { id: 25, name: "New York City", country_code: "US", admin1: "NY", latitude: 40.71, longitude: -74.01, population: 8804190 };
    s.geoFor["new york city"] = [rpcRow(newYork)];
    s.cities = [newYork];
    expect((await search("NYC")).found).toEqual(["New York City, New York, United States"]);
  });

  it("is shown as before when its state can't be read", async () => {
    s.cities = [US.jacksonMS, US.jacksonTN];
    s.geo = s.cities.map(rpcRow);
    s.cityReadFails = true;
    expect((await search("Jackson")).found).toEqual(["Jackson, United States"]);
  });

  it("stays among its country's places when an alias names the country", async () => {
    s.geoFor["new york city"] = [{ id: 25, name: "New York City", country_code: "US", latitude: 0, longitude: 0, population: 8804190 }];
    // Found by another of its names, so it stays only as one of the country's places.
    const austin = { id: 313, name: "Austin", country_code: "US", admin1: "TX", latitude: 30.27, longitude: -97.74, population: 961855 };
    s.cities = [US.sausalitoCA, austin];
    s.geo = s.cities.map(rpcRow);
    expect((await search("USA")).found).toEqual([
      "New York City, United States", "Los Angeles, United States", "Honolulu, United States",
      "Sausalito, California, United States", "Austin, Texas, United States",
    ]);
  });

  it("names its state when the open geocoder finds it, so its places of one name stay apart", async () => {
    const town = (osm_id: number, state?: string) => ({
      properties: { osm_id, osm_type: "N", osm_key: "place", osm_value: "town", name: "Zzyzx", country: "United States", countrycode: "US", state },
      geometry: { coordinates: [-116.1, 35.1] },
    });
    s.geocoder = [town(3, "California"), town(5, "Nevada"), town(6)];
    const { found, full } = await search("Zzyzx");
    expect(found).toEqual(["Zzyzx, California, United States", "Zzyzx, Nevada, United States", "Zzyzx, United States"]);
    expect(full[0]).toBe("Zzyzx, California, United States");
  });
});

describe("a town with its state typed after it", () => {
  beforeEach(() => {
    s.cities = Object.values(US);
  });

  it("finds the town in that state, however the state is written", async () => {
    for (const typed of ["jackson wy", "Jackson, WY", "jackson wyoming", "Jackson, Wyoming, United States", "jackson hole wy"]) {
      s.cities = [US.jacksonMS, US.jacksonTN, US.jacksonWY];
      const { found, full } = await search(typed);
      expect(found, typed).toEqual(["Jackson, Wyoming, United States"]);
      expect(full, typed).toEqual(["Jackson, Wyoming, United States"]);
    }
  });

  it("puts the town named just that ahead of a bigger one whose name goes on", async () => {
    expect((await search("jackson wy")).found).toEqual(["Jackson, Wyoming, United States", "North Jackson, Wyoming, United States"]);
    // Then those whose name starts with it, biggest first, ahead of one that only holds it.
    s.cities = [
      ...s.cities,
      { id: 316, name: "Jacksonburg", country_code: "US", admin1: "WY", latitude: 43, longitude: -110, population: 15000 },
      { id: 320, name: "Jackson Lake", country_code: "US", admin1: "WY", latitude: 43.9, longitude: -110.6, population: 30000 },
    ];
    expect((await search("jackson wy")).found).toEqual([
      "Jackson, Wyoming, United States", "Jackson Lake, Wyoming, United States", "Jacksonburg, Wyoming, United States",
      "North Jackson, Wyoming, United States",
    ]);
    expect((await search("portland maine")).found).toEqual(["Portland, Maine, United States", "South Portland, Maine, United States"]);
    expect((await search("Portland, OR")).found).toEqual(["Portland, Oregon, United States"]);
  });

  it("answers a curated city as itself", async () => {
    // Once, though the city table has it twice.
    s.cities = [...s.cities, { ...US.honoluluHI, id: 317, latitude: 21.32, population: 1000 }];
    const { found, full } = await search("Honolulu, Hawaii");
    expect(found).toEqual(["Honolulu, United States"]);
    expect(full).toEqual(["Honolulu, United States"]);
    // Read as a misspelling of the curated name before any state is looked for, as it was.
    expect((await search("los angeles ca")).found).toEqual(["Los Angeles, United States"]);
  });

  it("lists a curated city once when it was read as a misspelling and the city table found it too", async () => {
    s.geoFor["honolulu hi"] = [rpcRow(US.honoluluHI)];
    expect((await search("honolulu hi")).found).toEqual(["Honolulu, United States"]);
  });

  it("is looked up only when the whole text found nothing", async () => {
    s.geoFor["sausalito ca"] = [rpcRow(US.sausalitoCA)];
    expect((await search("sausalito ca")).found).toEqual(["Sausalito, California, United States"]);
    expect(client.log.filter((q) => q.table === "geo_cities" && eqOf(q, "admin1") !== undefined)).toEqual([]);
  });

  it("goes on to the open geocoder when the state has no town of that name", async () => {
    // A state elsewhere isn't named: only the United States has so many towns of one name.
    s.geocoder = [{ properties: { osm_id: 4, osm_type: "R", osm_key: "place", osm_value: "city", name: "Rio de Janeiro", country: "Brazil", countrycode: "BR", state: "Rio de Janeiro" }, geometry: { coordinates: [-43.2, -22.9] } }];
    expect((await search("rio de")).found).toEqual(["Rio de Janeiro, Brazil"]);
  });

  it("finds nothing more when the city table can't be read", async () => {
    s.cityReadFails = true;
    const { status, found } = await search("jackson wy");
    expect(status).toBe(200);
    expect(found).toEqual([]);
  });
});

describe("when the list can't be read", () => {
  it("answers what the other searches found", async () => {
    s.listError = { code: "57014", message: "timeout" };
    s.geo = [GEO_TAILANDIA];
    const { status, found } = await search("Tailand");
    expect(status).toBe(200);
    expect(found).toEqual(["Tailândia, Brazil"]);
  });
});
