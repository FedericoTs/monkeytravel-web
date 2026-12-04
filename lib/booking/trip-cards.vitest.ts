import { describe, expect, it } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import { flightLegs, isAhead, planTimes, tripParty, tripStays } from "./trip-cards";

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

  it("searches no flight the plan already holds", () => {
    const flying = stop("07:40", 120, { type: "transport", name: "Flight to Lisbon" });
    const homeFlight = stop("18:00", 120, { type: "transport", name: "Volo per Milano" });
    const transfer = stop("19:00", 120, { type: "transport", name: "Fly to Milan", transport_mode: "flight" });
    expect(flightLegs([day("2026-12-20", [flying], "Lisbon"), ...ROUTE.slice(1)], "Portugal").map((l) => l.kind)).toEqual(["home"]);
    expect(flightLegs([...ROUTE.slice(0, 7), day("2026-12-27", [homeFlight], "Porto")], "Portugal").map((l) => l.kind)).toEqual(["there"]);
    expect(flightLegs([...WEEK.slice(0, 7), day("2026-12-27", [transfer])], "Lisbon")).toEqual([]);
    expect(flightLegs([day("2026-12-20", [flying]), ...WEEK.slice(1)], "Lisbon")).toEqual([]);
  });

  it("doesn't take a ride to the airport for a flight", () => {
    const ride = stop("16:00", 45, { type: "transport", name: "Airport transfer" });
    expect(flightLegs([...WEEK.slice(0, 7), day("2026-12-27", [ride])], "Lisbon")).toHaveLength(1);
  });

  it("has nothing to fly without a dated day", () => {
    expect(flightLegs([], "Lisbon")).toEqual([]);
    expect(flightLegs([day("soon")], "Lisbon")).toEqual([]);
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
