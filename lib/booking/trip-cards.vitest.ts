import { describe, expect, it } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import { buildTransferActivity, buildWayBack, dayWithWayBack } from "@/lib/ai/transfer-legs";
import { airportKey, daysIn, flightLegs, hasBookingCards, homeFromLastCity, isAhead, planTimes, rideLegs, tripParty, tripStays } from "./trip-cards";

const stop = (start_time: string, duration_minutes = 60, extra: Partial<Activity> = {}) =>
  ({ name: "Museum", type: "museum", time_slot: "morning", start_time, duration_minutes, description: "", location: "", ...extra }) as Activity;
const day = (date: string, activities: Activity[] = [stop("10:00")], city?: string): ItineraryDay => ({
  day_number: 0,
  date,
  activities,
  ...(city ? { city } : {}),
});

/** A week in Lisbon, the 20th to the 27th. */
const WEEK = ["20", "21", "22", "23", "24", "25", "26", "27"].map((d) => day(`2026-12-${d}`));
/** Three days in Lisbon, then Porto to the 27th. */
const ROUTE = [
  ...["20", "21", "22"].map((d) => day(`2026-12-${d}`, undefined, "Lisbon")),
  ...["23", "24", "25", "26", "27"].map((d) => day(`2026-12-${d}`, undefined, "Porto")),
];

describe("homeFromLastCity", () => {
  const back = stop("17:00", 180, { type: "transport", name: "Train to Lisbon", transport_mode: "train", location: "Porto" });
  const roundTrip = { days: [...ROUTE.slice(0, 7), day("2026-12-27", [stop("10:00"), back], "Porto")] };
  const oneWay = { days: ROUTE };

  it("is what the newest plan between the two cities has", () => {
    expect(homeFromLastCity([oneWay], "Lisbon", "Porto")).toBe(true);
    expect(homeFromLastCity([roundTrip], "Lisbon", "Porto")).toBe(false);
    // The ride back taken out of the newest plan, and the other way round.
    expect(homeFromLastCity([oneWay, roundTrip], " lisbon ", "PORTO")).toBe(true);
    expect(homeFromLastCity([roundTrip, oneWay], "Lisbon", "Porto")).toBe(false);
  });

  it("goes past plans of other routes, and is false when there is none", () => {
    const elsewhere = { days: [day("2026-12-20", undefined, "Lisbon"), day("2026-12-21", undefined, "Faro")] };
    const fromFaro = { days: [day("2026-12-20", undefined, "Faro"), day("2026-12-21", undefined, "Porto")] };
    expect(homeFromLastCity([null, { days: [] }, elsewhere, fromFaro, oneWay], "Lisbon", "Porto")).toBe(true);
    expect(homeFromLastCity([elsewhere, fromFaro, { days: WEEK }, undefined], "Lisbon", "Porto")).toBe(false);
    expect(homeFromLastCity([], "Lisbon", "Porto")).toBe(false);
  });

  it("is never so for a trip that ends where it began", () => {
    const round = { days: [...ROUTE, day("2026-12-28", undefined, "Lisbon")] };
    expect(homeFromLastCity([round], "Lisbon", "lisbon ")).toBe(false);
    expect(homeFromLastCity([{ days: WEEK }], "", "")).toBe(false);
  });
});

describe("flightLegs", () => {
  it("is a round trip when the trip ends where it began", () => {
    expect(flightLegs(WEEK, "Lisbon, Portugal")).toEqual([{ kind: "round", city: "Lisbon, Portugal", date: "2026-12-20", back: "2026-12-27" }]);
  });

  it("flies a route there to its first city and home from its last", () => {
    expect(flightLegs(ROUTE, "Portugal")).toEqual([
      { kind: "there", city: "Lisbon", date: "2026-12-20" },
      { kind: "home", city: "Porto", date: "2026-12-27" },
    ]);
  });

  it("reads the days in date order and leaves out undated ones", () => {
    const shuffled = [ROUTE[7], day(""), ROUTE[0], ...ROUTE.slice(1, 7)];
    expect(flightLegs(shuffled, "Portugal").map((leg) => `${leg.kind} ${leg.city} ${leg.date}`)).toEqual([
      "there Lisbon 2026-12-20",
      "home Porto 2026-12-27",
    ]);
  });

  it("counts a city written twice in different cases as one", () => {
    const back = [...ROUTE.slice(0, 7), day("2026-12-27", undefined, "LISBON")];
    expect(flightLegs(back, "Portugal")).toEqual([{ kind: "round", city: "Lisbon", date: "2026-12-20", back: "2026-12-27" }]);
  });

  it("searches no flight the traveller fixed in the plan", () => {
    const fixed = (at: string, name: string, own: Partial<Activity>) => stop(at, 120, { type: "transport", name, ...own });
    // Either mark is theirs: lib/ai/anchors-core.ts sets both, a trip saved before anchor ids only the lock.
    const flying = fixed("07:40", "Flight to Lisbon", { locked: true });
    const homeFlight = fixed("18:00", "Volo per Milano", { anchor_id: "a-home" });
    expect(flightLegs([day("2026-12-20", [flying], "Lisbon"), ...ROUTE.slice(1)], "Portugal").map((l) => l.kind)).toEqual(["home"]);
    expect(flightLegs([...ROUTE.slice(0, 7), day("2026-12-27", [homeFlight], "Porto")], "Portugal").map((l) => l.kind)).toEqual(["there"]);
    expect(flightLegs([...WEEK.slice(0, 7), day("2026-12-27", [homeFlight])], "Lisbon")).toEqual([]);
    expect(flightLegs([day("2026-12-20", [flying]), ...WEEK.slice(1)], "Lisbon")).toEqual([]);
    // Their own plan that isn't a flight leaves the search, whatever its name says.
    const dinner = fixed("20:00", "Fado dinner", { type: "event", locked: true, anchor_id: "a-fado" });
    const fishing = fixed("09:00", "Fly fishing on the Tagus", { type: "activity", locked: true, anchor_id: "a-fish" });
    const train = fixed("08:00", "Train to Sintra", { locked: true, anchor_id: "a-train" });
    for (const theirs of [dinner, fishing, train]) {
      expect(flightLegs([...WEEK.slice(0, 7), day("2026-12-27", [theirs])], "Lisbon")).toHaveLength(1);
    }
  });

  it("takes nothing the planner wrote for a booked flight", () => {
    const written = stop("07:40", 60, { type: "transport", name: "Flight to Lisbon and transfer to the hotel" });
    expect(flightLegs([day("2026-12-20", [written]), ...WEEK.slice(1)], "Lisbon")).toHaveLength(1);
    // A last city of one day, reached on the ride the planner estimated: still a flight home from it.
    const estimated = stop("09:00", 150, { type: "transport", name: "Flight to Porto", transport_mode: "flight", location: "Lisbon" });
    const lisbon = ["20", "21", "22", "23", "24", "25", "26"].map((d) => day(`2026-12-${d}`, undefined, "Lisbon"));
    expect(flightLegs([...lisbon, day("2026-12-27", [estimated, stop("13:00")], "Porto")], "Portugal")).toEqual([
      { kind: "there", city: "Lisbon", date: "2026-12-20" },
      { kind: "home", city: "Porto", date: "2026-12-27" },
    ]);
  });

  it("doesn't take a ride to the airport for a flight", () => {
    const ride = stop("16:00", 45, { type: "transport", name: "Airport transfer" });
    expect(flightLegs([...WEEK.slice(0, 7), day("2026-12-27", [ride])], "Lisbon")).toHaveLength(1);
  });

  it("flies a round trip to the first city when the route ends with the way back there", () => {
    const back = (name: string, transport_mode: Activity["transport_mode"]) =>
      stop("18:30", 180, { type: "transport", name, transport_mode, location: "Porto" });
    const ending = (ride: Activity, route = ROUTE) => [...route.slice(0, 7), day("2026-12-27", [stop("10:00"), ride], "Porto")];
    const round = [{ kind: "round", city: "Lisbon", date: "2026-12-20", back: "2026-12-27" }];
    expect(flightLegs(ending(back("Train to Lisbon", "train")), "Portugal")).toEqual(round);
    // The way back by plane is the planner's estimate, not the flight home.
    expect(flightLegs(ending(back("Flight to Lisbon", "flight")), "Portugal")).toEqual(round);
    // Their day then ends on arriving.
    expect(planTimes(ending(back("Train to Lisbon", "train"))).ends).toBe("21:30");
  });

  it("knows the planner's own way back, in each language it writes", () => {
    const seen = (lat: number, lng: number) => [stop("10:00", 60, { coordinates: { lat, lng } })];
    const madrid = ["20", "21", "22"].map((d) => day(`2026-12-${d}`, seen(40.4168, -3.7038), "Madrid"));
    const barcelona = ["23", "24", "25", "26", "27"].map((d) => day(`2026-12-${d}`, seen(41.3874, 2.1686), "Barcelona"));
    for (const language of ["en", "es", "it", "pt"]) {
      const back = buildWayBack({ fromCity: "Barcelona", toCity: "Madrid", fromDays: barcelona, toDays: madrid, currency: "EUR", language });
      if (!back) throw new Error("no way back between Barcelona and Madrid");
      const last = { ...barcelona[4], activities: dayWithWayBack(back, barcelona[4].activities) };
      expect(last.activities.map((stop) => stop.name)).toContain(back.name);
      expect(flightLegs([...madrid, ...barcelona.slice(0, 4), last], "Spain")).toEqual([
        { kind: "round", city: "Madrid", date: "2026-12-20", back: "2026-12-27" },
      ]);
    }
  });

  it("takes no other stop for the way back", () => {
    const fromElsewhere = stop("09:00", 120, { type: "transport", name: "Train to Lisbon", transport_mode: "train", location: "Coimbra" });
    const namedForIt = stop("15:00", 60, { type: "cafe", name: "Taste of Lisbon", location: "Porto" });
    for (const ride of [fromElsewhere, namedForIt]) {
      expect(flightLegs([...ROUTE.slice(0, 7), day("2026-12-27", [stop("10:00"), ride], "Porto")], "Portugal").map((l) => l.kind)).toEqual(["there", "home"]);
    }
    // A ride out of the last city to a place whose name only ends like the first city's.
    const nice = [...["20", "21", "22"].map((d) => day(`2026-12-${d}`, undefined, "Nice")), ...["23", "24", "25", "26"].map((d) => day(`2026-12-${d}`, undefined, "Milan"))];
    const venice = stop("08:00", 150, { type: "transport", name: "Train to Venice", transport_mode: "train", location: "Milan" });
    expect(flightLegs([...nice, day("2026-12-27", [venice, stop("11:00")], "Milan")], "Europe").map((l) => l.kind)).toEqual(["there", "home"]);
  });

  it("has nothing to fly without a dated day", () => {
    expect(flightLegs([], "Lisbon")).toEqual([]);
    expect(flightLegs([day("soon")], "Lisbon")).toEqual([]);
  });
});

describe("rideLegs", () => {
  const ride = (name: string, location: string, transport_mode: Activity["transport_mode"], minutes: number, at = "08:30") =>
    stop(at, minutes, { type: "transport", name, transport_mode, location });
  /** ROUTE with Porto's first day as given. */
  const arrivingWith = (activities: Activity[]) => [...ROUTE.slice(0, 3), day("2026-12-23", activities, "Porto"), ...ROUTE.slice(4)];

  it("rides from each of a route's cities to the next, on the next one's first day", () => {
    const three = [...ROUTE.slice(0, 5), ...["25", "26", "27"].map((d) => day(`2026-12-${d}`, undefined, "Coimbra"))];
    expect(rideLegs(three, "Portugal")).toEqual([
      { from: "Lisbon", to: "Porto", date: "2026-12-23" },
      { from: "Porto", to: "Coimbra", date: "2026-12-25" },
    ]);
    expect(rideLegs(WEEK, "Lisbon")).toEqual([]);
    expect(rideLegs([], "Lisbon")).toEqual([]);
  });

  it("takes how the planner estimated each ride from the ride in the plan", () => {
    expect(rideLegs(arrivingWith([ride("Train to Porto", "Lisbon", "train", 180), stop("13:00")]), "Portugal")).toEqual([
      { from: "Lisbon", to: "Porto", date: "2026-12-23", mode: "train", minutes: 180 },
    ]);
    expect(rideLegs(arrivingWith([ride("Train to Porto", "Lisbon", "train", 0)]), "Portugal")).toEqual([
      { from: "Lisbon", to: "Porto", date: "2026-12-23", mode: "train" },
    ]);
  });

  it("takes no other stop for a ride's estimate", () => {
    const others = [
      ride("Train to Sintra", "Lisbon", "train", 40),
      stop("12:00", 60, { type: "cafe", name: "Taste of Porto", location: "Lisbon" }),
      ride("Train to Porto", "Coimbra", "train", 60),
    ];
    for (const other of others) {
      expect(rideLegs(arrivingWith([other, stop("13:00")]), "Portugal")).toEqual([{ from: "Lisbon", to: "Porto", date: "2026-12-23" }]);
    }
  });

  it("ends with the way back to the first city when the plan does", () => {
    const leaving = day("2026-12-27", [stop("10:00"), ride("Flight to Lisbon", "Porto", "flight", 75, "18:30")], "Porto");
    expect(rideLegs([...ROUTE.slice(0, 7), leaving], "Portugal")).toEqual([
      { from: "Lisbon", to: "Porto", date: "2026-12-23" },
      { from: "Porto", to: "Lisbon", date: "2026-12-27", mode: "flight", minutes: 75 },
    ]);
  });

  it("rides a route back to where it began, with no way back besides", () => {
    const back = [...ROUTE.slice(0, 6), ...["26", "27"].map((d) => day(`2026-12-${d}`, undefined, "Lisbon"))];
    expect(rideLegs(back, "Portugal").map((leg) => `${leg.from} ${leg.to} ${leg.date}`)).toEqual(["Lisbon Porto 2026-12-23", "Porto Lisbon 2026-12-26"]);
  });

  it("reads the planner's own rides, in each language it writes", () => {
    const seen = (lat: number, lng: number) => [stop("10:00", 60, { coordinates: { lat, lng } })];
    const madrid = ["20", "21", "22"].map((d) => day(`2026-12-${d}`, seen(40.4168, -3.7038), "Madrid"));
    const barcelona = ["23", "24", "25", "26", "27"].map((d) => day(`2026-12-${d}`, seen(41.3874, 2.1686), "Barcelona"));
    for (const language of ["en", "es", "it", "pt"]) {
      const hop = { currency: "EUR", language };
      const there = buildTransferActivity({ ...hop, fromCity: "Madrid", toCity: "Barcelona", fromDays: madrid, toDays: barcelona });
      const back = buildWayBack({ ...hop, fromCity: "Barcelona", toCity: "Madrid", fromDays: barcelona, toDays: madrid });
      if (!back) throw new Error("no way back between Barcelona and Madrid");
      const arriving = { ...barcelona[0], activities: [there, ...barcelona[0].activities] };
      const leaving = { ...barcelona[4], activities: dayWithWayBack(back, barcelona[4].activities) };
      const placed = leaving.activities.find((stop) => stop.name === back.name);
      expect(rideLegs([...madrid, arriving, ...barcelona.slice(1, 4), leaving], "Spain")).toEqual([
        { from: "Madrid", to: "Barcelona", date: "2026-12-23", mode: there.transport_mode, minutes: there.duration_minutes },
        { from: "Barcelona", to: "Madrid", date: "2026-12-27", mode: placed?.transport_mode, minutes: placed?.duration_minutes },
      ]);
    }
  });
});

describe("tripStays", () => {
  it("is one stay from the first day to the last on a trip to one place", () => {
    expect(tripStays(WEEK, "Lisbon")).toEqual([{ city: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-27", nights: 7 }]);
  });

  it("gives each city of a route its nights, up to the next city's first day", () => {
    expect(tripStays(ROUTE, "Portugal")).toEqual([
      { city: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-23", nights: 3 },
      { city: "Porto", checkin: "2026-12-23", checkout: "2026-12-27", nights: 4 },
    ]);
  });

  it("names a day without a city for the trip's place", () => {
    expect(tripStays([day("2026-12-20", undefined, "  "), day("2026-12-21")], "Lisbon").map((stay) => stay.city)).toEqual(["Lisbon"]);
  });

  it("searches no stay for a city the plan already sleeps in", () => {
    const hotel = stop("15:00", 30, { type: "lodging", name: "Check in at Hotel Avenida" });
    const booked = [day("2026-12-20", [hotel], "Lisbon"), ...ROUTE.slice(1)];
    expect(tripStays(booked, "Portugal").map((stay) => stay.city)).toEqual(["Porto"]);
  });

  it("has no stay for a city left the day it's reached, nor for a day trip", () => {
    const passingThrough = [...ROUTE.slice(0, 7), day("2026-12-27", undefined, "Coimbra")];
    expect(tripStays(passingThrough, "Portugal").map((stay) => `${stay.city} ${stay.nights}`)).toEqual(["Lisbon 3", "Porto 4"]);
    expect(tripStays([day("2026-12-20")], "Lisbon")).toEqual([]);
  });
});

describe("tripParty", () => {
  it("knows one, two, and a family whose children's ages were given", () => {
    expect(tripParty("solo")).toEqual({ adults: 1, kids: [] });
    expect(tripParty("couple", ["teen"])).toEqual({ adults: 2, kids: [] });
    expect(tripParty("family", ["under3", "teen"])).toEqual({ adults: 2, kids: ["under3", "teen"] });
  });

  it("doesn't guess a group's size, a family's without ages, or an unanswered question", () => {
    expect(tripParty("group")).toBeUndefined();
    expect(tripParty("family", [])).toBeUndefined();
    expect(tripParty("family")).toBeUndefined();
    expect(tripParty(undefined, ["teen"])).toBeUndefined();
  });

  it("takes up to six children", () => {
    expect(tripParty("family", Array(8).fill("3to6"))?.kids).toHaveLength(6);
  });
});

describe("planTimes", () => {
  it("is the first day's first stop and the end of the last day's last stop", () => {
    const first = day("2026-12-20", [stop("14:30"), stop("09:15", 90), stop("11:00")]);
    const last = day("2026-12-22", [stop("10:00", 120), stop("15:45", 105), stop("13:00", 30)]);
    expect(planTimes([last, day("2026-12-21", [stop("06:00"), stop("22:00", 60)]), first])).toEqual({ starts: "09:15", ends: "17:30" });
  });

  it("doesn't count the place to sleep, nor a stop without a clock time", () => {
    const hotel = stop("08:00", 30, { type: "lodging" });
    expect(planTimes([day("2026-12-20", [hotel, stop("9:00"), stop("10:30")]), day("2026-12-21", [stop("12:00"), stop("23:00", 30, { type: "lodging" })])])).toEqual({
      starts: "10:30",
      ends: "13:00",
    });
  });

  it("leaves out an end past midnight, and a day with no timed stop", () => {
    expect(planTimes([day("2026-12-20", []), day("2026-12-21", [stop("23:30", 45)])])).toEqual({});
    expect(planTimes([day("2026-12-20", [stop("20:00")]), day("2026-12-21", [stop("22:00", 119)])])).toEqual({ starts: "20:00", ends: "23:59" });
  });

  it("reads a stop without a length as ending when it starts", () => {
    const unmeasured = stop("10:00", 60, { duration_minutes: undefined as unknown as number });
    expect(planTimes([day("2026-12-20", [unmeasured])])).toEqual({ starts: "10:00", ends: "10:00" });
  });
});

describe("isAhead", () => {
  it("is true while the trip's first day is today or later", () => {
    expect(isAhead(WEEK, "2026-12-19")).toBe(true);
    expect(isAhead(WEEK, "2026-12-20")).toBe(true);
    expect(isAhead(WEEK, "2026-12-21")).toBe(false);
    expect(isAhead([], "2026-12-01")).toBe(false);
  });
});

describe("daysIn", () => {
  it("is the dated days in a city, in date order, whatever case the plan writes it in", () => {
    const shuffled = [ROUTE[5], day("", undefined, "Porto"), ROUTE[3], day("2026-12-28", undefined, "PORTO")];
    expect(daysIn(shuffled, "Porto", "Portugal").map((d) => d.date)).toEqual(["2026-12-23", "2026-12-25", "2026-12-28"]);
    expect(daysIn(ROUTE, "Lisbon", "Portugal")).toHaveLength(3);
  });

  it("counts a day that names no city as the trip's place", () => {
    expect(daysIn(WEEK, "Lisbon, Portugal", "Lisbon, Portugal")).toHaveLength(8);
    expect(daysIn(WEEK, "Lisbon", "Lisbon, Portugal")).toEqual([]);
  });

  it("is keyed for its airports by the city in lower case, without the spaces around it", () => {
    expect(airportKey("  Lisbon, Portugal ")).toBe("lisbon, portugal");
  });
});

describe("hasBookingCards", () => {
  // The traveller's own flight, and a bed the plan already sleeps in.
  const own = (at: string, name: string) => stop(at, 120, { type: "transport", name, locked: true });
  const hotel = stop("15:00", 30, { type: "lodging", name: "Check in at Hotel Avenida" });
  const flown = (days: ItineraryDay[]) => [
    { ...days[0], activities: [own("07:40", "Flight to Lisbon"), ...(days[0].activities ?? [])] },
    ...days.slice(1, -1),
    { ...days[days.length - 1], activities: [...(days[days.length - 1].activities ?? []), own("18:00", "Flight to Milan")] },
  ];
  const sleptOn = (days: ItineraryDay[], ...at: number[]) =>
    days.map((d, i) => (at.includes(i) ? { ...d, activities: [hotel, ...(d.activities ?? [])] } : d));

  it("is true for a trip not begun with something to book", () => {
    expect(hasBookingCards(WEEK, "Lisbon", "2026-12-19")).toBe(true);
    expect(hasBookingCards(ROUTE, "Portugal", "2026-12-20")).toBe(true);
  });

  it("is false once the trip has begun", () => {
    expect(hasBookingCards(WEEK, "Lisbon", "2026-12-21")).toBe(false);
    expect(hasBookingCards([], "Lisbon", "2026-12-01")).toBe(false);
  });

  it("is false when the plan holds the flights and the beds, with no ride between cities", () => {
    expect(hasBookingCards(sleptOn(flown(WEEK), 0), "Lisbon", "2026-12-19")).toBe(false);
  });

  it("is true for any one card left: the flight, the bed, or the ride between two cities", () => {
    expect(hasBookingCards(sleptOn(WEEK, 0), "Lisbon", "2026-12-19")).toBe(true);
    expect(hasBookingCards(flown(WEEK), "Lisbon", "2026-12-19")).toBe(true);
    const held = sleptOn(flown(ROUTE), 0, 3);
    expect([flightLegs(held, "Portugal"), tripStays(held, "Portugal")]).toEqual([[], []]);
    expect(hasBookingCards(held, "Portugal", "2026-12-19")).toBe(true);
  });
});
