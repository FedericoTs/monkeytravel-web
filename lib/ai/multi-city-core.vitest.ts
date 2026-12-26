import { describe, it, expect } from "vitest";
import type { Activity, GeneratedItinerary } from "@/types";
import {
  joinCities,
  addDaysISO,
  validateLegs,
  mergeCityItineraries,
  MultiCityError,
  mustDosOfOtherCities,
  returnStayRepeats,
  placesInOtherCities,
  withoutOtherCitiesPlaces,
  routeCountry,
  type CityLeg,
} from "./multi-city-core";
import { buildJourneyStops } from "./transfer-legs";

function cityResult(
  name: string,
  days: number,
  opts: {
    cost?: number;
    bestFor?: string[];
    packing?: string[];
    highlights?: string[];
    hotels?: { provider: string; url: string; label: string }[];
  } = {}
): GeneratedItinerary {
  return {
    destination: {
      name,
      country: `${name}land`,
      description: `${name} description`,
      best_for: opts.bestFor ?? [],
      weather_note: `${name} weather`,
    },
    // Per-city days come back numbered 1..N with their own sub-range dates;
    // the merge must renumber + re-date them globally.
    days: Array.from({ length: days }, (_, i) => ({
      day_number: i + 1,
      date: "2000-01-01",
      activities: [],
    })),
    trip_summary: {
      total_estimated_cost: opts.cost ?? 0,
      currency: "USD",
      highlights: opts.highlights ?? [],
      packing_suggestions: opts.packing ?? [],
    },
    booking_links: opts.hotels
      ? { flights: [{ provider: "Sky", url: "u", label: "l" }], hotels: opts.hotels }
      : undefined,
  };
}

describe("joinCities", () => {
  it("formats 0/1/2/3 cities", () => {
    expect(joinCities([])).toBe("");
    expect(joinCities(["Rome"])).toBe("Rome");
    expect(joinCities(["Rome", "Paris"])).toBe("Rome & Paris");
    expect(joinCities(["Rome", "Paris", "Berlin"])).toBe("Rome, Paris & Berlin");
  });
  it("trims + drops blanks", () => {
    expect(joinCities([" Rome ", "", "  ", "Paris"])).toBe("Rome & Paris");
  });
});

describe("routeCountry", () => {
  const country = (cities: string[], countries: string[]) => routeCountry(joinCities(cities), cities, countries);

  it("names the one country a route stays in, however each city's plan writes it", () => {
    expect(country(["Kyoto", "Osaka"], ["Japan", "Japan"])).toBe("Japan");
    expect(country(["Denver", "Boulder"], ["United States", "USA"])).toBe("United States");
    expect(country(["Kyoto", "Osaka"], ["", " Japan "])).toBe("Japan");
    expect(country(["Kyoto", "Osaka"], [" Japan ", "Japan"])).toBe("Japan");
    expect(country(["Kyoto", "Osaka"], ["", ""])).toBe("");
    // One that is a stop as well: the country is all there is to say.
    expect(country(["Singapore", "Sentosa"], ["Singapore", "Singapore"])).toBe("Singapore");
  });

  it("names every country a route crosses, once each, in the order it gets there", () => {
    expect(country(["Vienna", "Budapest"], ["Austria", "Hungary"])).toBe("Austria & Hungary");
    expect(country(["Vienna", "Budapest", "Graz"], ["Austria", "Hungary", "Österreich"])).toBe("Austria & Hungary");
    const north = country(["Seattle", "Vancouver", "Whistler"], ["United States", "Canada", "Canada"]);
    expect(north).toBe("United States & Canada");
    const central = country(["Prague", "Vienna", "Budapest"], ["Czechia", "Austria", "Hungary"]);
    expect(central).toBe("Czechia, Austria & Hungary");
    // A place the names don't know as a country still counts once, by its words.
    expect(country(["Prague", "Vienna"], ["Atlantis", "atlantis"])).toBe("Atlantis");
  });

  it("leaves out a country that is itself one of the stops", () => {
    expect(country(["Lisbon", "Spain", "Morocco"], ["Portugal", "Spain", "Morocco"])).toBe("Portugal");
    expect(country(["Edinburgh", "Ireland"], ["Scotland", "Ireland"])).toBe("Scotland");
    expect(country(["Johor Bahru", "Singapur"], ["Malaysia", "Singapore"])).toBe("Malaysia");
  });

  it("keeps the first country when no other is left to add or the label would grow too long", () => {
    expect(country(["Portugal", "Spain"], [" Portugal ", "Spain"])).toBe("Portugal");
    expect(country(["Scotland", "Norway"], ["United Kingdom", "Norway"])).toBe("United Kingdom");
    const far = ["Santiago de Compostela", "Saint-Jean-Pied-de-Port", "Rio de Janeiro", "Ho Chi Minh City", "Lima"];
    expect(country(far, ["Spain", "France", "Brazil", "Vietnam", "Peru"])).toBe("Spain");
    // A city whose plan named no country is passed over.
    expect(country(far, ["", "France", "Brazil", "Vietnam", "Peru"])).toBe("France");
    // Exactly as long as the destination field takes is still short enough.
    const city = "A".repeat(100 - ", Spain & France".length - " & B".length);
    expect(routeCountry(`${city} & B`, [city, "B"], ["Spain", "France"])).toBe("Spain & France");
    expect(routeCountry(`${city}A & B`, [`${city}A`, "B"], ["Spain", "France"])).toBe("Spain");
  });

  it("gives the merged route its countries", () => {
    const vienna = cityResult("Vienna", 2);
    vienna.destination.country = "Austria";
    const budapest = cityResult("Budapest", 2);
    budapest.destination.country = "Hungary";
    const legs = [{ city: "Vienna", nights: 2 }, { city: "Budapest", nights: 2 }];
    const merged = mergeCityItineraries(legs, [vienna, budapest], "2026-05-10");
    expect(merged.destination).toMatchObject({ name: "Vienna & Budapest", country: "Austria & Hungary" });
  });
});

describe("addDaysISO", () => {
  it("adds days and crosses a month boundary", () => {
    expect(addDaysISO("2026-05-10", 0)).toBe("2026-05-10");
    expect(addDaysISO("2026-05-10", 4)).toBe("2026-05-14");
    expect(addDaysISO("2026-05-30", 3)).toBe("2026-06-02");
  });
  it("throws on an invalid date", () => {
    expect(() => addDaysISO("not-a-date", 1)).toThrow(MultiCityError);
  });
});

describe("validateLegs", () => {
  const ok: CityLeg[] = [
    { city: "Rome", nights: 3 },
    { city: "Paris", nights: 2 },
  ];
  it("accepts valid legs", () => {
    expect(() => validateLegs(ok)).not.toThrow();
    expect(() => validateLegs(ok, 5)).not.toThrow();
  });
  it("rejects empty / too many", () => {
    expect(() => validateLegs([])).toThrow(MultiCityError);
    const legs = (n: number) => Array.from({ length: n }, (_, i) => ({ city: `City ${i + 1}`, nights: 1 }));
    expect(() => validateLegs(legs(8))).not.toThrow();
    expect(() => validateLegs(legs(9))).toThrow(/at most 8/);
    expect(() => validateLegs([{ city: "a".repeat(100), nights: 1 }])).not.toThrow();
    expect(() => validateLegs([{ city: "a".repeat(101), nights: 1 }])).toThrow(/too long/);
  });
  it("rejects missing name / bad nights", () => {
    expect(() => validateLegs([{ city: "  ", nights: 1 }])).toThrow(/name/);
    expect(() => validateLegs([{ city: "Rome", nights: 0 }])).toThrow(/night/);
    expect(() => validateLegs([{ city: "Rome", nights: 1.5 }])).toThrow(/night/);
  });
  it("rejects a nights-vs-trip-length mismatch", () => {
    expect(() => validateLegs(ok, 6)).toThrow(/sum to the trip length/);
  });
});

describe("mergeCityItineraries", () => {
  const legs: CityLeg[] = [
    { city: "Rome", nights: 3 },
    { city: "Paris", nights: 2 },
  ];
  const results = [
    cityResult("Rome", 3, {
      cost: 300,
      bestFor: ["food", "art"],
      packing: ["shoes"],
      highlights: ["Colosseum"],
      hotels: [{ provider: "B", url: "r", label: "Rome hotel" }],
    }),
    cityResult("Paris", 2, {
      cost: 200,
      bestFor: ["art", "wine"],
      packing: ["shoes", "umbrella"],
      highlights: ["Louvre"],
      hotels: [{ provider: "B", url: "p", label: "Paris hotel" }],
    }),
  ];
  const merged = mergeCityItineraries(legs, results, "2026-05-10");

  it("concatenates + renumbers days globally", () => {
    expect(merged.days).toHaveLength(5);
    expect(merged.days.map((d) => d.day_number)).toEqual([1, 2, 3, 4, 5]);
  });
  it("re-assigns contiguous dates from the trip start", () => {
    expect(merged.days.map((d) => d.date)).toEqual([
      "2026-05-10",
      "2026-05-11",
      "2026-05-12",
      "2026-05-13",
      "2026-05-14",
    ]);
  });
  it("tags each day with its city in order", () => {
    expect(merged.days.map((d) => d.city)).toEqual([
      "Rome",
      "Rome",
      "Rome",
      "Paris",
      "Paris",
    ]);
  });
  it("builds the combined destination label", () => {
    expect(merged.destination.name).toBe("Rome & Paris");
  });
  it("sums cost, the transfer between the cities included, and merges/dedupes summary fields", () => {
    const transfer = merged.days[3].activities.find((a) => a.transport_mode)!;
    expect(transfer.estimated_cost).toMatchObject({ amount: 40, currency: "USD" });
    expect(merged.trip_summary.total_estimated_cost).toBe(540);
    expect(merged.destination.best_for).toEqual(["food", "art", "wine"]);
    expect(merged.trip_summary.packing_suggestions).toEqual(["shoes", "umbrella"]);
    expect(merged.trip_summary.highlights).toEqual(["Colosseum", "Louvre"]);
  });
  // Seen on real trips through several cities: the ride in, then the plan's own hour at "Milano Centrale".
  it("lets the ride into a city stand for the plan's own stop at the station it gets in to", () => {
    const milan = cityResult("Milan", 2);
    milan.days[0].activities = [
      { name: "Milano Centrale", type: "transport", start_time: "11:45", duration_minutes: 60, time_slot: "morning" } as Activity,
      { name: "Duomo di Milano", type: "landmark", start_time: "13:00", duration_minutes: 90, time_slot: "afternoon" } as Activity,
    ];
    const route = mergeCityItineraries([{ city: "Florence", nights: 2 }, { city: "Milan", nights: 2 }], [cityResult("Florence", 2), milan], "2026-05-10");
    const arrival = route.days[2].activities;
    expect(arrival.filter((a) => a.transport_mode)).toHaveLength(1);
    expect(arrival.filter((a) => !a.transport_mode).map((a) => `${a.start_time} ${a.name}`)).toEqual(["13:00 Duomo di Milano"]);
  });

  it("times the ride into a city to the day it begins, in by one o'clock on a day with no lunch of its own", () => {
    const duomo = { name: "Duomo di Milano", type: "landmark", start_time: "14:00", duration_minutes: 90, time_slot: "afternoon" } as Activity;
    const lunch = { name: "Lunch at Luini", type: "restaurant", start_time: "13:00", duration_minutes: 60, time_slot: "afternoon" } as Activity;
    const arrival = (stops: Activity[]) => {
      const milan = cityResult("Milan", 2);
      milan.days[0].activities = stops;
      // No stop has a point, so the ride takes three hours.
      const legs = [{ city: "Florence", nights: 2 }, { city: "Milan", nights: 2 }];
      const route = mergeCityItineraries(legs, [cityResult("Florence", 2), milan], "2026-05-10");
      return route.days[2].activities.map((a) => `${a.start_time} ${a.transport_mode ? "ride" : a.name}`);
    };
    // In at one o'clock, an hour before the Duomo: lunch goes between (lib/ai/lunches.ts).
    expect(arrival([duomo])).toEqual(["10:00 ride", "14:00 Duomo di Milano"]);
    // Half an hour before the day's own lunch.
    expect(arrival([lunch, duomo])).toEqual(["09:30 ride", "13:00 Lunch at Luini", "14:00 Duomo di Milano"]);
  });

  it("searches a stay per city, to the morning the next city starts, and flies one way into the first", () => {
    const hotels = merged.booking_links?.hotels ?? [];
    expect(hotels.map((h) => `${h.provider} · ${h.city}`)).toEqual([
      "Booking.com · Rome",
      "Airbnb · Rome",
      "Booking.com · Paris",
      "Airbnb · Paris",
    ]);
    expect(hotels[0].url).toContain("checkin=2026-05-10&checkout=2026-05-13");
    expect(hotels[2].url).toContain("checkin=2026-05-13&checkout=2026-05-14");
    const flights = merged.booking_links?.flights ?? [];
    expect(flights).toHaveLength(1);
    expect(new URL(flights[0].url).searchParams.get("q")).toBe("One way flights to Rome on 2026-05-10");
  });

  it("searches tours in each city for its own days, and the way from each city to the next", () => {
    const tours = merged.booking_links?.tours ?? [];
    expect(tours.map((l) => `${l.provider} · ${l.city}`)).toEqual(["GetYourGuide · Rome", "GetYourGuide · Paris"]);
    expect(Object.fromEntries(new URL(tours[0].url).searchParams)).toEqual({ q: "Rome", date_from: "2026-05-10", date_to: "2026-05-13" });
    expect(new URL(tours[1].url).searchParams.get("date_from")).toBe("2026-05-13");
    const rides = merged.booking_links?.rides ?? [];
    expect(rides.map((l) => `${l.provider} · ${l.city}`)).toEqual(["Google Maps · Rome → Paris"]);
    expect(new URL(rides[0].url).searchParams.get("travelmode")).toBe("transit");
  });

  it("gives a one-night stop a one-night stay", () => {
    const short = mergeCityItineraries(
      [{ city: "Rome", nights: 1 }, { city: "Paris", nights: 1 }],
      [cityResult("Rome", 1), cityResult("Paris", 1)],
      "2026-05-10"
    );
    const hotels = short.booking_links?.hotels ?? [];
    expect(hotels[0].url).toContain("checkin=2026-05-10&checkout=2026-05-11");
    expect(hotels[2].url).toContain("checkin=2026-05-11&checkout=2026-05-12");
  });
  it("adds a transfer to the total only in the trip's currency, and none when transfers are off", () => {
    const vnd = (name: string) => {
      const r = cityResult(name, 1, { cost: 1_000_000 });
      r.trip_summary.currency = "VND";
      return r;
    };
    const twoCities = [{ city: "Hanoi", nights: 1 }, { city: "Hue", nights: 1 }];
    expect(mergeCityItineraries(twoCities, [vnd("Hanoi"), vnd("Hue")], "2026-05-10").trip_summary.total_estimated_cost).toBe(2_000_000);
    expect(
      mergeCityItineraries(legs, results, "2026-05-10", { insertTransfers: false }).trip_summary.total_estimated_cost
    ).toBe(500);
  });
  it("throws when legs and results lengths differ", () => {
    expect(() => mergeCityItineraries(legs, [results[0]], "2026-05-10")).toThrow(
      MultiCityError
    );
  });
});

// A route through Thailand planned a full last day in the south and said nothing about the way back north.
describe("mergeCityItineraries: the way back", () => {
  const pinned = (name: string, days: number, lat: number, lng: number, cost = 0): GeneratedItinerary => {
    const r = cityResult(name, days, { cost });
    r.days = r.days.map((d) => ({
      ...d,
      activities: [
        { time_slot: "afternoon", start_time: "15:00", duration_minutes: 120, name: `${name} sight`, type: "attraction", coordinates: { lat, lng } } as Activity,
      ],
    }));
    return r;
  };
  const route: CityLeg[] = [
    { city: "Bangkok", nights: 3 },
    { city: "Chiang Mai", nights: 2 },
    { city: "Krabi", nights: 2 },
  ];
  const cities = () => [pinned("Bangkok", 3, 13.75, 100.5, 300), pinned("Chiang Mai", 2, 18.79, 98.98, 200), pinned("Krabi", 2, 8.09, 98.91, 100)];
  const lastDay = (it: GeneratedItinerary) => it.days[it.days.length - 1].activities;

  it("ends a route that finishes far from its start with the way back to the first city, after the day's last stop", () => {
    const day = lastDay(mergeCityItineraries(route, cities(), "2026-05-10"));
    expect(day.map((a) => a.name)).toEqual(["Krabi sight", "Flight to Bangkok"]);
    expect(day[1]).toMatchObject({ type: "transport", transport_mode: "flight", location: "Krabi", start_time: "17:30", time_slot: "evening" });
    expect(day[1].description).toContain("where the trip began");
  });
  it("takes how travellers make the way back, as answered", () => {
    const hops = [undefined, undefined, { mode: "flight" as const, minutes: 80 }];
    const day = lastDay(mergeCityItineraries(route, cities(), "2026-05-10", { hops }));
    expect(day[1]).toMatchObject({ name: "Flight to Bangkok", duration_minutes: 230 });
  });
  it("ends in the last city when the trip home begins there", () => {
    const day = lastDay(mergeCityItineraries(route, cities(), "2026-05-10", { wayBack: false }));
    expect(day.map((a) => a.name)).toEqual(["Krabi sight"]);
    expect(lastDay(mergeCityItineraries(route, cities(), "2026-05-10", { wayBack: true }))).toHaveLength(2);
  });
  it("leaves the way back out of the trip's total: the way home may start where the trip ends", () => {
    const merged = mergeCityItineraries(route, cities(), "2026-05-10");
    const between = merged.days.flatMap((d) => d.activities).filter((a) => a.transport_mode && a.location !== "Krabi");
    const rides = between.reduce((sum, a) => sum + (a.estimated_cost?.amount ?? 0), 0);
    expect(between).toHaveLength(2);
    expect(merged.trip_summary.total_estimated_cost).toBe(600 + rides);
  });
  it("names it in the trip's language", () => {
    const day = lastDay(mergeCityItineraries(route, cities(), "2026-05-10", { language: "it" }));
    expect(day[1].name).toBe("Volo per Bangkok");
    expect(day[1].description).toContain("dove è iniziato il viaggio");
  });
  it("adds none when the route ends near its start, a city has no pin, or transfers are off", () => {
    const near: CityLeg[] = [{ city: "Bangkok", nights: 2 }, { city: "Chiang Mai", nights: 2 }, { city: "Ayutthaya", nights: 2 }];
    const nearby = [pinned("Bangkok", 2, 13.75, 100.5), pinned("Chiang Mai", 2, 18.79, 98.98), pinned("Ayutthaya", 2, 14.35, 100.57)];
    expect(lastDay(mergeCityItineraries(near, nearby, "2026-05-10")).map((a) => a.name)).toEqual(["Ayutthaya sight"]);
    const unpinned = cities();
    unpinned[0] = cityResult("Bangkok", 3);
    expect(lastDay(mergeCityItineraries(route, unpinned, "2026-05-10")).map((a) => a.name)).toEqual(["Krabi sight"]);
    expect(lastDay(mergeCityItineraries(route, cities(), "2026-05-10", { insertTransfers: false })).map((a) => a.name)).toEqual(["Krabi sight"]);
  });
  it("keeps the route ribbon's stops as they were", () => {
    const merged = mergeCityItineraries(route, cities(), "2026-05-10");
    expect(buildJourneyStops(merged.days).map((s) => s.city)).toEqual(["Bangkok", "Chiang Mai", "Krabi"]);
  });
});

// Asked with the whole trip's must-dos, Seoul's plan put Busan's sights on its days.
describe("withoutOtherCitiesPlaces", () => {
  const place = (name: string, lat?: number, lng?: number, type = "attraction") =>
    ({ name, type, time_slot: "morning", start_time: "10:00", duration_minutes: 90, ...(lat !== undefined ? { coordinates: { lat, lng } } : {}) }) as unknown as Activity;
  const city = (name: string, days: Activity[][]): GeneratedItinerary => ({
    ...cityResult(name, days.length),
    days: days.map((activities, i) => ({ day_number: i + 1, date: "2000-01-01", activities })),
  });
  const busan = city("Busan", [
    [place("Gamcheon Culture Village", 35.0975, 129.0106), place("Jagalchi Market", 35.0966, 129.0306), place("Jeju Olle Trail", 33.4996, 126.5312)],
    [place("Haeundae Beach", 35.1587, 129.1604), place("Gyeongbokgung Palace", 37.5796, 126.977)],
  ]);
  const seoul = city("Seoul", [
    [place("Train to Seoul", 35.1151, 129.0414, "transport"), place("Bukchon Hanok Village", 37.5826, 126.9831), place("Songdo Cable Car", 35.0758, 129.0166)],
    [place("Gangchon Rail Bike", 37.8178, 127.6248), place("N Seoul Tower", 37.5512, 126.9882), place("Myeongdong street food"), place("Gamcheon Culture Village", 35.0975, 129.0106)],
  ]);
  const names = (r: GeneratedItinerary) => r.days.map((d) => d.activities.map((a) => a.name));

  it("leaves each city's places on its own days, and the others out", () => {
    const { results: kept, dropped } = withoutOtherCitiesPlaces([busan, seoul]);
    expect(names(kept[0])).toEqual([["Gamcheon Culture Village", "Jagalchi Market", "Jeju Olle Trail"], ["Haeundae Beach"]]);
    // Far from both, Jeju isn't in Seoul. The train between them, a day trip out of Seoul,
    // and a place with no point stay too.
    expect(names(kept[1])).toEqual([["Train to Seoul", "Bukchon Hanok Village"], ["Gangchon Rail Bike", "N Seoul Tower", "Myeongdong street food"]]);
    expect(dropped).toEqual(["Gyeongbokgung Palace", "Songdo Cable Car", "Gamcheon Culture Village"]);
    expect(withoutOtherCitiesPlaces([busan, seoul]).strayed).toEqual([0, 1]);
  });

  it("names the must-dos another city's plan holds, by the words that tell them apart", () => {
    const mustDos = ["gamcheon culture village", "haedong yonggungsa temple", "gyeongbukgung palace", "busan tower", "jagalchi"];
    expect(mustDosOfOtherCities(mustDos, [busan, seoul], 1)).toEqual(["gamcheon culture village", "jagalchi"]);
    // Its own city's plan doesn't count, and a kind of place alone ("tower") isn't one…
    expect(mustDosOfOtherCities(["n seoul tower", "busan tower"], [busan, seoul], 1)).toEqual([]);
    // …nor needed: "Haedong Yonggungsa" is the temple.
    const temple = city("Busan", [[place("Haedong Yonggungsa", 35.1884, 129.2233)]]);
    expect(mustDosOfOtherCities(["haedong yonggungsa temple"], [temple, seoul], 1)).toEqual(["haedong yonggungsa temple"]);
    // One word of it is another place.
    const village = city("Busan", [[place("Haedong Haenyeo Chon", 35.1891, 129.2232)]]);
    expect(mustDosOfOtherCities(["haedong yonggungsa temple"], [village, seoul], 1)).toEqual([]);
  });

  // The plan made before: Seoul's last two days held only Busan's must-dos.
  it("finds a city's own places when most of its plan is another city's", () => {
    const mostlyBusan = city("Seoul", [
      [place("Seoul Grand Park", 37.4363, 127.0122), place("Banpo Bridge Rainbow Fountain", 37.5106, 126.9958)],
      [place("Haedong Yonggungsa Temple", 35.1884, 129.2233), place("Skyline Luge Busan", 35.1964, 129.2148), place("Songdo Cable Car", 35.0758, 129.0166)],
    ]);
    const { results: kept, dropped } = withoutOtherCitiesPlaces([busan, mostlyBusan]);
    expect(names(kept[1])).toEqual([["Seoul Grand Park", "Banpo Bridge Rainbow Fountain"], []]);
    expect(dropped).toEqual(["Gyeongbokgung Palace", "Haedong Yonggungsa Temple", "Skyline Luge Busan", "Songdo Cable Car"]);
    // A city with no area of its own keeps its plan as it is.
    const allBusan = city("Seoul", [[place("Songdo Cable Car", 35.0758, 129.0166)]]);
    const withoutArea = withoutOtherCitiesPlaces([busan, allBusan]);
    expect(names(withoutArea.results[1])).toEqual([["Songdo Cable Car"]]);
    // Nor does it take the other city's area from it.
    expect(withoutArea.dropped).toEqual([]);
  });

  it("takes a city's area from most of its places, not its first", () => {
    const seoulFirst = city("Busan", [[place("Gyeongbokgung Palace", 37.5796, 126.977), place("Gamcheon Culture Village", 35.0975, 129.0106), place("Jagalchi Market", 35.0966, 129.0306)]]);
    expect(withoutOtherCitiesPlaces([seoulFirst, seoul]).dropped).toEqual(["Gyeongbokgung Palace", "Songdo Cable Car", "Gamcheon Culture Village"]);
  });

  it("names the city each place out of its own is in", () => {
    const at = (city: string, lat: number, lng: number) => ({ city, point: { lat, lng } });
    const away = placesInOtherCities([at("busan", 35.0975, 129.0106), at("busan", 35.1587, 129.1604), at("seoul", 37.5796, 126.977), at("seoul", 35.0758, 129.0166)]);
    expect([...away]).toEqual([[3, "busan"]]);
  });

  it("keeps a day trip between cities close together", () => {
    const kyoto = city("Kyoto", [[place("Fushimi Inari", 34.9671, 135.7727), place("Osaka Castle", 34.6873, 135.5262)]]);
    const osaka = city("Osaka", [[place("Dotonbori", 34.6687, 135.5013)]]);
    expect(withoutOtherCitiesPlaces([kyoto, osaka]).dropped).toEqual([]);
  });

  it("changes nothing on a trip to one place, or with no points", () => {
    expect(withoutOtherCitiesPlaces([busan]).dropped).toEqual([]);
    const blank = city("Seoul", [[place("Somewhere")]]);
    expect(withoutOtherCitiesPlaces([busan, blank]).dropped).toEqual([]);
  });
});

describe("returnStayRepeats", () => {
  const stop = (name: string, type = "attraction") => ({ name, type, time_slot: "morning", start_time: "10:00" }) as Activity;
  const stay = (name: string, days: Activity[][]): GeneratedItinerary => ({
    ...cityResult(name, days.length),
    days: days.map((activities, i) => ({ day_number: i + 1, date: "2000-01-01", activities })),
  });
  const legs: CityLeg[] = [
    { city: "Lisbon", nights: 2 },
    { city: "Porto", nights: 2 },
    { city: "lisbon", nights: 2 },
  ];
  const first = stay("Lisbon", [[stop("Belém Tower"), stop("Lunch at Pastéis de Belém", "restaurant")], [stop("Jerónimos Monastery"), stop("Alfama walk")]]);
  const porto = stay("Porto", [[stop("Livraria Lello")], [stop("Ribeira walk")]]);

  // The two stays of a city the route comes back to are planned at the same time, and came back with the same sights.
  it("finds a later stay that repeats a sight of an earlier stay in its city, with all the earlier stay's sights", () => {
    const again = stay("Lisbon", [[stop("Belem Tower Lisbon"), stop("Oceanário de Lisboa")], [stop("LX Factory")]]);
    expect(returnStayRepeats(legs, [first, porto, again])).toEqual([
      { index: 2, earlier: ["Belém Tower", "Jerónimos Monastery", "Alfama walk"] },
    ]);
  });

  it("checks a third stay against both earlier stays in its city", () => {
    const third: CityLeg[] = [...legs, { city: "Faro", nights: 1 }, { city: "Lisbon", nights: 1 }];
    const second = stay("Lisbon", [[stop("LX Factory")]]);
    const faro = stay("Faro", [[stop("Ria Formosa")]]);
    expect(returnStayRepeats(third, [first, porto, second, faro, stay("Lisbon", [[stop("Belém Tower")]])])).toEqual([
      { index: 4, earlier: ["Belém Tower", "Jerónimos Monastery", "Alfama walk", "LX Factory"] },
    ]);
  });

  it("leaves a later stay with sights of its own, and counts no meal, ride or place to stay", () => {
    const fresh = stay("Lisbon", [[stop("Oceanário de Lisboa"), stop("Lunch at Pastéis de Belém", "restaurant")], [stop("LX Factory")]]);
    expect(returnStayRepeats(legs, [first, porto, fresh])).toEqual([]);
    const ride = stay("Lisbon", [[stop("Train to Lisbon", "transport"), stop("Check in at the hotel", "accommodation"), stop("LX Factory")]]);
    const withRide = stay("Lisbon", [[stop("Train to Lisbon", "transport"), stop("Check in at the hotel", "accommodation"), stop("Belém Tower")]]);
    expect(returnStayRepeats(legs, [ride, porto, withRide])).toEqual([]);
  });

  it("doesn't take one sight for another that shares a word, nor a sight of another city", () => {
    const tower = stay("Lisbon", [[stop("Vasco da Gama Tower")]]);
    expect(returnStayRepeats(legs, [first, porto, tower])).toEqual([]);
    // Two places, either way round: one name's words inside the other's isn't the same place.
    const centre = stay("Lisbon", [[stop("Belém Cultural Centre")]]);
    const belem = stay("Lisbon", [[stop("Belém Tower")]]);
    expect(returnStayRepeats(legs, [centre, porto, belem])).toEqual([]);
    expect(returnStayRepeats(legs, [belem, porto, centre])).toEqual([]);
    // A stop named after the city alone is no sight.
    expect(returnStayRepeats(legs, [stay("Lisbon", [[stop("Lisbon")]]), porto, stay("Lisbon", [[stop("lisbon")]])])).toEqual([]);
    // The same name in two different cities is two places.
    expect(returnStayRepeats([{ city: "Lisbon", nights: 2 }, { city: "Porto", nights: 2 }], [first, stay("Porto", [[stop("Belém Tower")]])])).toEqual([]);
  });
});
