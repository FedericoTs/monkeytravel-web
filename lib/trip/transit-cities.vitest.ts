// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { isTransitCity, movesByRoad, transitDaysOf, wayShown } from "./transit-cities";

const day = (n: number, city?: string, rides: Array<"train" | "bus" | "flight" | "ferry" | "ground"> = []) =>
  ({
    day_number: n,
    date: `2027-05-0${n}`,
    ...(city ? { city } : {}),
    activities: [
      ...rides.map((mode) => ({ name: `Ride ${n}`, type: "transport", transport_mode: mode, start_time: "08:30", duration_minutes: 120 })),
      { name: `Sight ${n}`, type: "attraction", start_time: "11:00", duration_minutes: 90 },
    ],
  }) as unknown as ItineraryDay;

describe("isTransitCity", () => {
  it.each(["Paris, France", "Munich", "München, Germany", "São Paulo, Brazil", "Washington, DC", "New York City, United States", "Tokyo, Japan", "Kraków, Poland", "St. Petersburg, Russia"])(
    "a city visitors get around by public transport: %s",
    (place) => {
      expect(isTransitCity(place)).toBe(true);
    }
  );

  it.each(["Naples, Florida, United States", "Rome, United States", "Paris, USA", "Ubud, Indonesia", "Goa, India", "Seaside, Oregon, United States", "Santiago de Compostela, Spain", "", null, undefined])(
    "anywhere else: %s",
    (place) => {
      expect(isTransitCity(place)).toBe(false);
    }
  );
});

describe("movesByRoad", () => {
  it("is a trip through several cities whose every hop is by road", () => {
    expect(movesByRoad([day(1, "Denver"), day(2, "Moab", ["ground"]), day(3, "Page", ["ground"])])).toBe(true);
  });

  it("isn't a trip with a train or a flight among its hops, a one-city trip, or a trip with no hops", () => {
    expect(movesByRoad([day(1, "Florence"), day(2, "Siena", ["ground"]), day(3, "Rome", ["train"])])).toBe(false);
    expect(movesByRoad([day(1), day(2, undefined, ["ground"])])).toBe(false);
    expect(movesByRoad([day(1, "Paris"), day(2, "Paris")])).toBe(false);
  });
});

describe("transitDaysOf", () => {
  it("is every day of a one-city trip to a transit city, and none elsewhere", () => {
    expect(transitDaysOf([day(1), day(2), day(3)], "Paris, France")).toEqual([1, 2, 3]);
    expect(transitDaysOf([day(1), day(2)], "Ubud, Indonesia")).toEqual([]);
  });

  it("follows each city of a trip by train, day by day", () => {
    const route = [day(1, "Zurich"), day(2, "Munich", ["train"]), day(3, "Hallstatt", ["train"]), day(4, "Vienna", ["train"])];
    expect(transitDaysOf(route, "Zurich, Munich, Hallstatt & Vienna")).toEqual([1, 2, 4]);
  });

  it("is none on a trip by road, and none with no days", () => {
    expect(transitDaysOf([day(1, "Lisbon"), day(2, "Porto", ["ground"])], "Lisbon & Porto")).toEqual([]);
    expect(transitDaysOf(undefined, "Paris, France")).toEqual([]);
    expect(transitDaysOf([], "Paris, France")).toEqual([]);
  });

  it("takes the owner's car over a transit city, and none with no choice made", () => {
    expect(transitDaysOf([day(1), day(2)], "Paris, France", "car")).toEqual([]);
    const route = [day(1, "Zurich"), day(2, "Munich", ["train"]), day(3, "Hallstatt", ["train"])];
    expect(transitDaysOf(route, "Zurich, Munich & Hallstatt", "car")).toEqual([]);
    expect(transitDaysOf([day(1), day(2)], "Paris, France", null)).toEqual([1, 2]);
    expect(transitDaysOf([day(1), day(2)], "Paris, France", undefined)).toEqual([1, 2]);
  });

  it("takes the owner's public transport everywhere: a place off the list, a road trip", () => {
    expect(transitDaysOf([day(1), day(2)], "Ubud, Indonesia", "transit")).toEqual([1, 2]);
    expect(transitDaysOf([day(1, "Lisbon"), day(2, "Porto", ["ground"])], "Lisbon & Porto", "transit")).toEqual([1, 2]);
    expect(transitDaysOf([], "Ubud, Indonesia", "transit")).toEqual([]);
  });
});

describe("wayShown", () => {
  it("is public transport when every day goes by it, the car when none does", () => {
    expect(wayShown([day(1), day(2)], [1, 2])).toBe("transit");
    expect(wayShown([day(1), day(2)], [])).toBe("car");
  });

  it("is neither when the days differ, or with no days", () => {
    expect(wayShown([day(1, "Zurich"), day(2, "Hallstatt", ["train"]), day(3, "Vienna", ["train"])], [1, 3])).toBeNull();
    expect(wayShown([], [])).toBeNull();
    expect(wayShown(undefined, [])).toBeNull();
  });
});
