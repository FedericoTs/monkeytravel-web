import { describe, expect, it, vi } from "vitest";
import type { TripCreationParams } from "@/types";

/** Each city of a multi-city trip starts from the places travellers kept there. */

const generated: Array<{ destination: string; knownPlaces: unknown }> = [];
const asked: Array<{ destination: string; mustDos?: string[] }> = [];
/** The route each city was given. */
const routes: Array<TripCreationParams["destinations"]> = [];
/** A city's places for each of its days, when a test gives them. */
let placesFor: ((p: TripCreationParams, call: number) => Array<Array<[string, number, number]>>) | null = null;
/** The sunrise and sunset each city was planned with. */
const daylights: Array<{ destination: string; daylight: TripCreationParams["daylight"] }> = [];
/** What each city was told is on there. */
const whatsOns: Array<{ destination: string; whatsOn: TripCreationParams["whatsOn"] }> = [];
/** How each city was told its first day begins. */
const arrivals: Array<{ destination: string; arrivesBy: TripCreationParams["arrivesBy"] }> = [];
/** The city each one was told the trip rides on to. */
const ridesOn: Array<{ destination: string; to: string | undefined }> = [];
/** What each stay was told an earlier stay in its city already has. */
const alreadyPlannedAsks: Array<{ destination: string; startDate: string; alreadyPlanned: TripCreationParams["alreadyPlanned"] }> = [];
/** Where the cities table puts each city, when a test says, and each list of names asked of it. */
let pointsByCity: Record<string, { lat: number; lng: number; country?: string }> = {};
const citiesAsked: string[][] = [];
/** The points each lookup was told the route already knows: the curated destinations'. */
const knownGiven: unknown[][] = [];
vi.mock("./city-points", () => ({
  cityPointsFor: async (cities: string[], _db?: unknown, known: unknown[] = []) => {
    citiesAsked.push(cities);
    knownGiven.push(known);
    return cities.map((c) => pointsByCity[c] ?? null);
  },
}));
/** The curated destinations' points (lib/ai/place-point.ts), when a test says. */
let curatedByCity: Record<string, { lat: number; lng: number }> = {};
vi.mock("./place-point", () => ({
  curatedPointFor: async (name: string) => curatedByCity[name] ?? null,
}));
vi.mock("@/lib/gemini", () => ({
  generateItinerary: async (p: TripCreationParams, options: { knownPlaces?: unknown }) => {
    daylights.push({ destination: p.destination, daylight: p.daylight });
    whatsOns.push({ destination: p.destination, whatsOn: p.whatsOn });
    arrivals.push({ destination: p.destination, arrivesBy: p.arrivesBy });
    ridesOn.push({ destination: p.destination, to: p.ridesOnTo });
    alreadyPlannedAsks.push({ destination: p.destination, startDate: p.startDate, alreadyPlanned: p.alreadyPlanned });
    events.push(`plan ${p.destination}`);
    generated.push({ destination: p.destination, knownPlaces: options.knownPlaces });
    asked.push({ destination: p.destination, mustDos: p.mustDos });
    routes.push(p.destinations);
    const nights = (Date.parse(p.endDate) - Date.parse(p.startDate)) / 864e5 + 1;
    const call = asked.filter((a) => a.destination === p.destination).length;
    const places = placesFor?.(p, call);
    return {
      destination: { name: p.destination, country: "Italy", description: "" },
      days: Array.from({ length: nights }, (_, i) => ({
        day_number: i + 1,
        date: p.startDate,
        theme: "t",
        activities: (places?.[i] ?? []).map(([name, lat, lng]) => ({ name, type: "attraction", time_slot: "morning", start_time: "10:00", coordinates: { lat, lng } })),
      })),
    };
  },
}));
vi.mock("./known-places", () => ({
  knownPlacesFor: async (p: TripCreationParams, days: number, language: string) => [
    { name: `${p.destination} for ${days} days in ${language}`, type: "landmark" },
  ],
}));
/** What happened, in order: the question of each hop's way, and each city's plan. */
const events: string[] = [];
let hopsAnswer: Array<{ mode: string; minutes: number } | undefined> = [];
/** Where visitors fly home from, as answered when the question asks it. */
let homeFromLast: boolean | undefined;
vi.mock("./transfer-question", () => ({
  askForTransfers: async (cities: string[], opts?: { wayBack?: boolean }) => {
    events.push(`hops ${cities.join(" > ")}`);
    return { hops: hopsAnswer, ...(opts?.wayBack ? { homeFromLast } : {}), costUsd: 0 };
  },
}));

/** The minutes behind the wheel of each drive, as answered, and the drives asked for. */
let driveMinutes: Record<string, number> = {};
const drivesAsked: string[][] = [];
vi.mock("./assistant/drive-question", () => ({
  askForDrives: async (hops: Array<{ from: string; to: string }>) => {
    drivesAsked.push(hops.map((h) => `${h.from} > ${h.to}`));
    return { minutes: new Map(Object.entries(driveMinutes)), costUsd: 0 };
  },
}));

const { generateMultiCityItinerary } = await import("./multi-city");
const { daylightFor } = await import("./daylight");

describe("generateMultiCityItinerary", () => {
  // A route sends no one place's coordinates, so its cities were planned with no sunrise or sunset, and a sunset
  // stop could sit hours from the sun.
  it("plans each city with its own sunrise and sunset, on its own dates, where the city is known", async () => {
    pointsByCity = { Reykjavik: { lat: 64.15, lng: -21.94 }, Lisbon: { lat: 38.72, lng: -9.14 } };
    daylights.length = 0;
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    await generateMultiCityItinerary(
      base,
      [{ city: "Reykjavik", nights: 2 }, { city: " Lisbon ", nights: 3 }, { city: "Nowhere", nights: 1 }],
      "2027-06-01"
    );
    const of = (city: string) => daylights.find((d) => d.destination.trim() === city)?.daylight;
    expect(of("Reykjavik")).toEqual(daylightFor({ lat: 64.15, lng: -21.94 }, "2027-06-01", "2027-06-02"));
    expect(of("Lisbon")).toEqual(daylightFor({ lat: 38.72, lng: -9.14 }, "2027-06-03", "2027-06-05"));
    expect(of("Lisbon")?.first.sunset).not.toEqual(of("Reykjavik")?.first.sunset);
    expect(of("Nowhere")).toBeUndefined();
    pointsByCity = {};
    for (const list of [generated, asked, routes, events, daylights] as unknown[][]) list.length = 0;
  });

  // The cities table has no "Santorini" (an island) and its biggest "Bali" is a town in India: a curated
  // destination's point comes first, and the table is asked only for the other cities.
  it("takes a curated destination's point before the cities table's", async () => {
    pointsByCity = { Athens: { lat: 37.98, lng: 23.73 }, Santorini: { lat: 0.1, lng: 0.1 } };
    curatedByCity = { Santorini: { lat: 36.39, lng: 25.46 } };
    citiesAsked.length = 0;
    knownGiven.length = 0;
    daylights.length = 0;
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    await generateMultiCityItinerary(base, [{ city: "Athens", nights: 2 }, { city: "Santorini", nights: 3 }], "2027-06-01");
    const of = (city: string) => daylights.find((d) => d.destination.trim() === city)?.daylight;
    expect(of("Santorini")).toEqual(daylightFor({ lat: 36.39, lng: 25.46 }, "2027-06-03", "2027-06-05"));
    expect(of("Athens")).toEqual(daylightFor({ lat: 37.98, lng: 23.73 }, "2027-06-01", "2027-06-02"));
    expect(citiesAsked).toEqual([["Athens", ""]]);
    // The curated point is where the route is known to be: the table's places for the others are chosen near it.
    expect(knownGiven).toEqual([[null, { lat: 36.39, lng: 25.46 }]]);
    pointsByCity = {};
    curatedByCity = {};
    for (const list of [generated, asked, routes, events, daylights, citiesAsked, knownGiven] as unknown[][]) list.length = 0;
  });

  it("tells each later city when the ride from the one before gets in, so its first day begins then", async () => {
    pointsByCity = { London: { lat: 51.5074, lng: -0.1278 }, Edinburgh: { lat: 55.9533, lng: -3.1883 } };
    arrivals.length = 0;
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    await generateMultiCityItinerary(base, [{ city: "London", nights: 2 }, { city: " Edinburgh ", nights: 2 }, { city: "Nowhere", nights: 1 }], "2027-03-10");
    const of = (city: string) => arrivals.find((a) => a.destination.trim() === city)?.arrivesBy;
    // The first city is where the trip begins; a city with no point gets no estimate.
    expect(of("London")).toBeUndefined();
    expect(of("Edinburgh")).toEqual({ from: "London", mode: "train", at: "13:15" });
    expect(of("Nowhere")).toBeUndefined();
    pointsByCity = {};
    for (const list of [generated, asked, routes, events, daylights, arrivals] as unknown[][]) list.length = 0;
  });

  it("tells each city but the last which one the trip rides on to, so its last day is a full one", async () => {
    ridesOn.length = 0;
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    await generateMultiCityItinerary(base, [{ city: "Rome", nights: 2 }, { city: "Florence", nights: 2 }, { city: " Rome ", nights: 1 }], "2027-03-10");
    expect(ridesOn).toEqual([
      { destination: "Rome", to: "Florence" },
      { destination: "Florence", to: "Rome" },
      { destination: " Rome ", to: undefined },
    ]);
    for (const list of [generated, asked, routes, events, daylights, arrivals, ridesOn] as unknown[][]) list.length = 0;
  });

  it("tells each city what's on there, on its own dates", async () => {
    pointsByCity = { Prague: { lat: 50.0755, lng: 14.4378 }, Bangkok: { lat: 13.7563, lng: 100.5018 } };
    whatsOns.length = 0;
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    // Prague 20-22 December, then Bangkok 23-25 December.
    await generateMultiCityItinerary(base, [{ city: "Prague", nights: 3 }, { city: "Bangkok", nights: 3 }, { city: "Nowhere", nights: 1 }], "2026-12-20");
    const of = (city: string) => whatsOns.find((w) => w.destination === city)?.whatsOn;
    expect(of("Prague")).toEqual([expect.stringMatching(/Christmas markets are open/)]);
    expect(of("Bangkok")).toEqual([]);
    expect(of("Nowhere")).toEqual([]);
    pointsByCity = {};
    for (const list of [generated, asked, routes, events, daylights, whatsOns] as unknown[][]) list.length = 0;
  });

  it("offers each city its own known places, for its own nights", async () => {
    const base = { budgetTier: "balanced", pace: "moderate", vibes: ["cultural"], interests: [] } as unknown as Parameters<
      typeof generateMultiCityItinerary
    >[0];
    await generateMultiCityItinerary(
      base,
      [
        { city: "Rome", nights: 3 },
        { city: "Florence", nights: 2 },
      ],
      "2027-05-01",
      { language: "it" }
    );
    expect(generated).toEqual([
      { destination: "Rome", knownPlaces: [{ name: "Rome for 3 days in it", type: "landmark" }] },
      { destination: "Florence", knownPlaces: [{ name: "Florence for 2 days in it", type: "landmark" }] },
    ]);
  });

  // Each city was planned from its name alone: "cordoba" on a trip through Argentina came back as Córdoba, Spain.
  it("gives each city the whole route, so a name that fits several places means the one on it", async () => {
    routes.length = 0;
    const legs = [
      { city: "buenos aires", nights: 2 },
      { city: "cordoba", nights: 2 },
      { city: "mendoza", nights: 2 },
    ];
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    await generateMultiCityItinerary(base, legs, "2027-03-10");
    expect(routes).toEqual([legs, legs, legs]);
  });

  // Live, Seoul's plan still put six of Busan's must-dos on its days, and its
  // last day was left empty once they came off.
  it("asks a city that planned another city's must-dos once more, without them", async () => {
    asked.length = 0;
    const busan: Array<[string, number, number]> = [["Gamcheon Culture Village", 35.0975, 129.0106], ["Jagalchi Market", 35.0966, 129.0306]];
    const seoul: Array<[string, number, number]> = [["Gyeongbokgung Palace", 37.5796, 126.977], ["N Seoul Tower", 37.5512, 126.9882]];
    placesFor = (p, call) =>
      p.destination === "Busan"
        ? [busan, [["Haeundae Beach", 35.1587, 129.1604]]]
        : call === 1
          ? [seoul, [["Gamcheon Culture Village", 35.0975, 129.0106]]]
          : [seoul, [["Bukchon Hanok Village", 37.5826, 126.9831]]];
    const base = {
      budgetTier: "balanced",
      pace: "moderate",
      vibes: [],
      interests: [],
      mustDos: ["gamcheon culture village", "gyeongbokgung palace"],
    } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const plan = await generateMultiCityItinerary(base, [{ city: "Busan", nights: 2 }, { city: "Seoul", nights: 2 }], "2027-05-01");
    expect(asked).toEqual([
      { destination: "Busan", mustDos: ["gamcheon culture village", "gyeongbokgung palace"] },
      { destination: "Seoul", mustDos: ["gamcheon culture village", "gyeongbokgung palace"] },
      { destination: "Seoul", mustDos: ["gyeongbokgung palace"] },
    ]);
    expect(plan.days.map((d) => d.activities.filter((a) => a.type !== "transport").map((a) => a.name))).toEqual([
      ["Gamcheon Culture Village", "Jagalchi Market"],
      ["Haeundae Beach"],
      ["Gyeongbokgung Palace", "N Seoul Tower"],
      ["Bukchon Hanok Village"],
    ]);
    // With no must-dos, a stray place only comes off.
    asked.length = 0;
    await generateMultiCityItinerary({ ...base, mustDos: undefined }, [{ city: "Busan", nights: 2 }, { city: "Seoul", nights: 2 }], "2027-05-01");
    expect(asked.map((a) => a.destination)).toEqual(["Busan", "Seoul"]);
    placesFor = null;
  });

  // The card between two cities was an estimate from straight-line distance: Brussels to Paris took three and a half hours.
  it("asks how travellers make each hop while the cities are planned, and the cards between them follow the answer", async () => {
    events.length = 0;
    placesFor = (p) => {
      const city = p.destination.trim();
      return city === "Brussels" ? [[["Grand-Place", 50.8467, 4.3525]]] : city === "Paris" ? [[["Louvre", 48.8606, 2.3376]]] : [[["Belem Tower", 38.6916, -9.216]]];
    };
    hopsAnswer = [{ mode: "train", minutes: 82 }, { mode: "train", minutes: 30 }, { mode: "flight", minutes: 155 }];
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const reports: unknown[] = [];
    const plan = await generateMultiCityItinerary(
      base,
      [{ city: "Brussels", nights: 1 }, { city: " Paris ", nights: 1 }, { city: "Lisbon", nights: 1 }],
      "2027-05-01",
      undefined,
      (report) => reports.push(report)
    );
    // The same question asks the way back from the last city to the first.
    expect(events).toEqual(["hops Brussels > Paris > Lisbon > Brussels", "plan Brussels", "plan  Paris ", "plan Lisbon"]);
    expect(plan.days[1].activities[0]).toMatchObject({ name: "Train to Paris", duration_minutes: 110 });
    // A train from Paris to Lisbon in half an hour can't be right: the card keeps the estimate.
    expect(plan.days[2].activities[0]).toMatchObject({ name: "Flight to Lisbon" });
    expect(plan.days[2].activities.at(-1)).toMatchObject({ name: "Flight to Brussels", duration_minutes: 310 });
    // The report counts the hops between the cities, not the way back.
    expect(reports).toEqual([{ hops: 2, answered: 2, used: 1 }]);
    // No answer for the hop: its card is the estimate, and the report says so.
    hopsAnswer = [undefined];
    reports.length = 0;
    const estimated = await generateMultiCityItinerary(base, [{ city: "Brussels", nights: 1 }, { city: "Paris", nights: 1 }], "2027-05-01", undefined, (r) => reports.push(r));
    expect(estimated.days[1].activities[0].duration_minutes).toBe(210);
    expect(reports).toEqual([{ hops: 1, answered: 0, used: 0 }]);
    // A route that comes back to where it began asks no way back.
    events.length = 0;
    await generateMultiCityItinerary(base, [{ city: "Brussels", nights: 1 }, { city: "Paris", nights: 1 }, { city: "brussels ", nights: 1 }], "2027-05-01");
    expect(events[0]).toBe("hops Brussels > Paris > brussels");
    placesFor = null;
  });

  it("ends in the last city when visitors fly home from there, or this traveller does", async () => {
    placesFor = (p) => (p.destination === "Rome" ? [[["Colosseum", 41.8902, 12.4922]]] : [[["Duomo", 45.4642, 9.19]]]);
    hopsAnswer = [{ mode: "train", minutes: 180 }, { mode: "train", minutes: 180 }];
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const legs = [{ city: "Rome", nights: 1 }, { city: "Milan", nights: 1 }];
    const lastStops = async (own?: boolean) => {
      events.length = 0;
      const plan = await generateMultiCityItinerary(base, legs, "2027-05-01", undefined, undefined, own);
      return plan.days[1].activities.map((a) => a.name);
    };
    homeFromLast = true;
    expect(await lastStops()).toEqual(["Train to Milan", "Duomo"]);
    expect(events[0]).toBe("hops Rome > Milan > Rome");
    // Lima and Cusco, say, or no answer to it: the way back stays.
    homeFromLast = false;
    expect(await lastStops()).toEqual(["Train to Milan", "Duomo", "Train to Rome"]);
    homeFromLast = undefined;
    expect(await lastStops()).toEqual(["Train to Milan", "Duomo", "Train to Rome"]);
    // Theirs to say: nothing is asked about the way back.
    expect(await lastStops(true)).toEqual(["Train to Milan", "Duomo"]);
    expect(events[0]).toBe("hops Rome > Milan");
    placesFor = null;
  });

  // A city written at its longitude's mirror, in China: the card from the city before was a day-long flight that took
  // its first day, and the trip closed with a flight back.
  it("puts a city whose stops came back on the far side of the world back on the route before the cards between are made", async () => {
    pointsByCity = { Flagstaff: { lat: 35.1983, lng: -111.6513 } };
    placesFor = (p) =>
      p.destination === "Sedona"
        ? [[["Cathedral Rock", 34.82, -111.793], ["Chapel of the Holy Cross", 34.8325, -111.7667]]]
        : [[["Lowell Observatory", 35.2029, 111.6646], ["Museum of Northern Arizona", 35.2347, 111.6655]]];
    hopsAnswer = [{ mode: "car", minutes: 45 }, { mode: "car", minutes: 45 }];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const plan = await generateMultiCityItinerary(base, [{ city: "Sedona", nights: 1 }, { city: "Flagstaff", nights: 1 }], "2027-05-01");
    expect(plan.days[1].activities[0]).toMatchObject({ name: "Transfer to Flagstaff", transport_mode: "ground", duration_minutes: 80 });
    // Its stops keep their day, and Flagstaff is under an hour from where the trip began: no way back after them.
    expect(plan.days[1].activities.slice(1).map((a) => [a.name, a.coordinates?.lng])).toEqual([
      ["Lowell Observatory", -111.6646],
      ["Museum of Northern Arizona", -111.6655],
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Flagstaff"));
    warn.mockRestore();
    pointsByCity = {};
    placesFor = null;
    hopsAnswer = [];
  });

  // A route back to a city planned both stays at the same time, and the second came back with the first's sights.
  // A Kochi-and-Munnar trip had all three Kochi days in Kochi, Japan: each city's plan knew the route and still chose
  // the namesake. The route's points know which Kochi it is: that city is asked again with its country named.
  it("plans again, with its country named, a city planned at a namesake on another continent", async () => {
    pointsByCity = { kochi: { lat: 9.93, lng: 76.26, country: "IN" }, munnar: { lat: 10.09, lng: 77.06, country: "IN" } };
    placesFor = (p) =>
      p.destination === "kochi"
        ? [[["Kochi Castle", 33.56, 133.53]], [["Hirome Market", 33.56, 133.54]]]
        : p.destination === "kochi, India"
          ? [[["Fort Kochi Beach", 9.96, 76.24]], [["Mattancherry Palace", 9.96, 76.26]]]
          : [[["Tea Museum", 10.09, 77.06]], [["Echo Point", 10.12, 77.08]]];
    for (const list of [generated, asked, routes, events, daylights] as unknown[][]) list.length = 0;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const trip = await generateMultiCityItinerary(base, [{ city: "kochi", nights: 2 }, { city: "munnar", nights: 2 }], "2027-01-10");
    expect(asked.map((a) => a.destination).sort()).toEqual(["kochi", "kochi, India", "munnar"]);
    const stops = trip.days.flatMap((d) => d.activities.map((a) => a.name));
    expect(stops).toEqual(expect.arrayContaining(["Fort Kochi Beach", "Mattancherry Palace", "Tea Museum"]));
    expect(stops).not.toContain("Kochi Castle");
    expect(trip.days.map((d) => d.city)).toEqual(["kochi", "kochi", "munnar", "munnar"]);
    warn.mockRestore();
    pointsByCity = {};
    placesFor = null;
    for (const list of [generated, asked, routes, events, daylights] as unknown[][]) list.length = 0;
  });

  // A Kruger trip's camp Satara had two days in Satara, India: the only place of that name the cities table has.
  it("leaves a stop where the route is, when the only point of its name is abroad", async () => {
    pointsByCity = { Satara: { lat: 17.69, lng: 74.0, country: "IN" } };
    placesFor = (p) => [[p.destination === "Letaba" ? ["Letaba Elephant Hall", -23.85, 31.58] : ["Sweni Bird Hide", -24.47, 31.97]]];
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const planned = async (country?: string) => {
      for (const list of [asked, daylights] as unknown[][]) list.length = 0;
      await generateMultiCityItinerary(base, [{ city: "Satara", nights: 1, country }, { city: "Letaba", nights: 1, country }], "2027-03-08");
      return { asked: asked.map((a) => a.destination).sort(), daylight: daylights.find((d) => d.destination === "Satara")?.daylight };
    };
    // Typed by hand, no country: planned once, though with that point's sun. As offered, not even its sun.
    const byHand = await planned();
    expect(byHand.asked).toEqual(["Letaba", "Satara"]);
    expect(byHand.daylight).toBeDefined();
    const offered = await planned("South Africa");
    expect(offered.asked).toEqual(["Letaba", "Satara"]);
    expect(offered.daylight).toBeUndefined();
    pointsByCity = {};
    placesFor = null;
    for (const list of [generated, asked, routes, events, daylights] as unknown[][]) list.length = 0;
  });

  it("asks a later stay that repeats an earlier stay in its city once more, told what that stay has", async () => {
    alreadyPlannedAsks.length = 0;
    placesFor = (p) => {
      if (p.destination === "Porto") return [[["Livraria Lello", 41.1469, -8.6149]]];
      if (p.startDate === "2027-05-01") return [[["Belém Tower", 38.6916, -9.216]], [["Alfama walk", 38.7114, -9.13]]];
      return p.alreadyPlanned ? [[["Oceanário de Lisboa", 38.7635, -9.0938]]] : [[["Belém Tower", 38.6916, -9.216]]];
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [] } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const plan = await generateMultiCityItinerary(
      base,
      [{ city: "Lisbon", nights: 2 }, { city: "Porto", nights: 1 }, { city: "Lisbon", nights: 1 }],
      "2027-05-01",
    );
    // Each stay once, then the later Lisbon stay again, told the earlier one's sights.
    expect(alreadyPlannedAsks.map((a) => [a.destination, a.alreadyPlanned])).toEqual([
      ["Lisbon", undefined],
      ["Porto", undefined],
      ["Lisbon", undefined],
      ["Lisbon", ["Belém Tower", "Alfama walk"]],
    ]);
    expect(plan.days.at(-1)?.activities.filter((a) => a.type !== "transport").map((a) => a.name)).toEqual(["Oceanário de Lisboa"]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("asked again: Lisbon"));
    // Lisbon twice is one city, not a city missing from the plan.
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining("city-count mismatch"));
    // Stays with sights of their own are asked once each.
    alreadyPlannedAsks.length = 0;
    placesFor = (p) => (p.destination === "Porto" ? [[["Livraria Lello", 41.1469, -8.6149]]] : p.startDate === "2027-05-01" ? [[["Belém Tower", 38.6916, -9.216]]] : [[["Oceanário de Lisboa", 38.7635, -9.0938]]]);
    await generateMultiCityItinerary(base, [{ city: "Lisbon", nights: 1 }, { city: "Porto", nights: 1 }, { city: "Lisbon", nights: 1 }], "2027-05-01");
    expect(alreadyPlannedAsks).toHaveLength(3);
    warn.mockRestore();
    placesFor = null;
  });
});

describe("a route they travel by car", () => {
  const PARIS = { lat: 48.86, lng: 2.35 };
  const LYON = { lat: 45.76, lng: 4.84 };
  const legs = [{ city: "Paris, France", nights: 2 }, { city: "Lyon", nights: 2 }];
  const plan = async (requirements?: string) => {
    pointsByCity = { "Paris, France": PARIS, Lyon: LYON };
    hopsAnswer = [{ mode: "train", minutes: 120 }, { mode: "train", minutes: 120 }];
    homeFromLast = false;
    driveMinutes = { "Paris > Lyon": 290, "Lyon > Paris": 300 };
    placesFor = (p) => {
      const at = p.destination === "Lyon" ? LYON : PARIS;
      return [[[`${p.destination} walk`, at.lat, at.lng]], [[`${p.destination} museum`, at.lat, at.lng]]];
    };
    drivesAsked.length = 0;
    arrivals.length = 0;
    const base = { budgetTier: "balanced", pace: "moderate", vibes: [], interests: [], requirements } as unknown as Parameters<typeof generateMultiCityItinerary>[0];
    const out = await generateMultiCityItinerary(base, legs, "2027-06-01", { language: "en" } as Parameters<typeof generateMultiCityItinerary>[3]);
    placesFor = null;
    pointsByCity = {};
    hopsAnswer = [];
    homeFromLast = undefined;
    const rides = out.days.flatMap((d) => d.activities.filter((a) => a.transport_mode).map((a) => `${d.day_number}: ${a.name}, ${a.duration_minutes} min`));
    return { rides, arrivesBy: arrivals.find((a) => a.destination === "Lyon")?.arrivesBy };
  };

  it("drives each hop, as long as the road takes, and home again", async () => {
    const { rides, arrivesBy } = await plan("We love wine. We're going by car, no trains");
    expect(drivesAsked).toEqual([["Paris > Lyon", "Lyon > Paris"]]);
    expect(rides).toEqual(["3: Drive to Lyon, 320 min", "4: Transfer to Paris, France, 330 min"]);
    expect(arrivesBy).toMatchObject({ from: "Paris, France", mode: "ground", at: "13:45" });
  });

  it("keeps the usual way for everyone else, and asks nothing about drives", async () => {
    const { rides, arrivesBy } = await plan("We love wine");
    expect(drivesAsked).toEqual([]);
    expect(rides[0]).toMatch(/^3: Train to Lyon/);
    expect(arrivesBy?.mode).toBe("train");
    expect((await plan()).rides).toEqual(rides);
  });
});
