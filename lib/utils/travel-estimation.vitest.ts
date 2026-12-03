// @vitest-environment node
import { describe, expect, it } from "vitest";
import { estimateTravelTime, formatMetricDistance } from "./travel-estimation";

/** A point `meters` north of the origin (Earth radius 6,371 km). */
const METERS_PER_DEGREE = (2 * Math.PI * 6371000) / 360;
const ORIGIN = { lat: 0, lng: 0 };
const north = (meters: number) => ({ lat: meters / METERS_PER_DEGREE, lng: 0 });

describe("estimateTravelTime", () => {
  it("walks a short leg: the path a little longer than the line, crossings added", () => {
    const leg = estimateTravelTime(ORIGIN, north(500));
    expect(leg).toMatchObject({ mode: "WALKING", distanceMeters: 575, distanceText: "575 m", isEstimate: true });
    // 575 m at 4.8 km/h is 431 s, plus 15 s for each of 3 crossings.
    expect(leg.durationSeconds).toBe(476);
    expect(leg.durationText).toBe("8 min");
  });

  it("drives a longer leg: the road longer still, traffic lights added", () => {
    const leg = estimateTravelTime(ORIGIN, north(3100));
    expect(leg).toMatchObject({ mode: "DRIVING", distanceMeters: 4185, distanceText: "4.2 km" });
    // 4,185 m at 22 km/h is 685 s, plus 30 s for each of 8 stops.
    expect(leg.durationSeconds).toBe(925);
    expect(leg.durationText).toBe("15 min");
  });

  it("follows a preferred mode over the distance rule", () => {
    expect(estimateTravelTime(ORIGIN, north(500), "DRIVING").mode).toBe("DRIVING");
    expect(estimateTravelTime(ORIGIN, north(3000), "WALKING").mode).toBe("WALKING");
  });

  // In a city visitors get around by metro, tram or bus, a hop of more than a walk goes by it, not by car.
  it("takes public transport in a transit city: the walk to the stop and the wait, then the ride", () => {
    const leg = estimateTravelTime(ORIGIN, north(3100), "AUTO", { transit: true });
    expect(leg).toMatchObject({ mode: "TRANSIT", distanceMeters: 4185, distanceText: "4.2 km", isEstimate: true });
    // 10 minutes to and from the stops and waiting, then 4,185 m at 22 km/h (11.4 min).
    expect(leg.durationSeconds).toBe(1285);
    expect(leg.durationText).toBe("21 min");
  });

  it("still walks a short hop, and drives a hop out of town or one asked to be driven", () => {
    expect(estimateTravelTime(ORIGIN, north(500), "AUTO", { transit: true }).mode).toBe("WALKING");
    expect(estimateTravelTime(ORIGIN, north(14_900), "AUTO", { transit: true }).mode).toBe("TRANSIT");
    expect(estimateTravelTime(ORIGIN, north(15_100), "AUTO", { transit: true }).mode).toBe("DRIVING");
    expect(estimateTravelTime(ORIGIN, north(3100), "DRIVING", { transit: true }).mode).toBe("DRIVING");
    // Outside a transit city, the hop is a drive as before.
    expect(estimateTravelTime(ORIGIN, north(3100)).mode).toBe("DRIVING");
  });

  it("states long durations in hours", () => {
    expect(estimateTravelTime(ORIGIN, north(50000)).durationText).toMatch(/^\d+ h( \d+ min)?$/);
  });
});

describe("formatMetricDistance", () => {
  it("gives metres below a kilometre and kilometres to one decimal from one", () => {
    expect(formatMetricDistance(849.6)).toBe("850 m");
    expect(formatMetricDistance(1000)).toBe("1.0 km");
    expect(formatMetricDistance(3420)).toBe("3.4 km");
    expect(formatMetricDistance(23460)).toBe("23.5 km");
  });
});
