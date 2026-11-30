import { describe, it, expect } from "vitest";
import { bookingLinksFor, flightLink, hotelLinks, rideLinks, tourLinks } from "./booking-links";

const query = (url: string) => new URL(url).searchParams.get("q");

describe("bookingLinksFor", () => {
  const links = bookingLinksFor({ destination: "Lisbon, Portugal", startDate: "2026-11-07", endDate: "2026-11-12" });

  it("searches flights to the destination for the trip's dates, from wherever the traveller is", () => {
    expect(links.flights).toHaveLength(1);
    expect(links.flights[0].provider).toBe("Google Flights");
    expect(query(links.flights[0].url)).toBe("Flights to Lisbon, Portugal on 2026-11-07 through 2026-11-12");
    expect(links.flights.some((l) => /skyscanner|\/nyc\//i.test(l.url))).toBe(false);
  });

  it("searches stays from the first day to the last", () => {
    expect(links.hotels.map((l) => l.provider)).toEqual(["Booking.com", "Airbnb"]);
    for (const l of links.hotels) expect(l.url).toContain("checkin=2026-11-07&checkout=2026-11-12");
  });

  it("searches tours and tickets in the place, for the trip's dates where the site reads them", () => {
    expect(links.tours?.map((l) => l.provider)).toEqual(["GetYourGuide", "Viator"]);
    const [getYourGuide, viator] = (links.tours ?? []).map((l) => new URL(l.url));
    expect(getYourGuide.origin + getYourGuide.pathname).toBe("https://www.getyourguide.com/s/");
    expect(Object.fromEntries(getYourGuide.searchParams)).toEqual({ q: "Lisbon, Portugal", date_from: "2026-11-07", date_to: "2026-11-12" });
    expect(viator.origin + viator.pathname).toBe("https://www.viator.com/searchResults/all");
    expect(Object.fromEntries(viator.searchParams)).toEqual({ text: "Lisbon, Portugal" });
    expect(links.tours?.every((l) => l.city === undefined)).toBe(true);
  });

  it("gives a trip in one place no way between cities", () => {
    expect(links.rides).toBeUndefined();
  });
});

describe("tourLinks", () => {
  it("names the city when given one, as a stay does, and is one search per city then", () => {
    const perCity = tourLinks("Lyon", "2026-11-13", "2026-11-15", "Lyon");
    expect(perCity.map((l) => `${l.provider} · ${l.city}`)).toEqual(["GetYourGuide · Lyon"]);
    expect(new URL(perCity[0].url).searchParams.get("date_to")).toBe("2026-11-15");
  });
});

describe("rideLinks", () => {
  it("opens the way from one city to the next as public transport in Google Maps, naming the pair", () => {
    const [maps, ...more] = rideLinks("Florence", "São Paulo");
    expect(more).toEqual([]);
    const url = new URL(maps.url);
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/dir/");
    expect(Object.fromEntries(url.searchParams)).toEqual({ api: "1", origin: "Florence", destination: "São Paulo", travelmode: "transit" });
    expect(maps).toMatchObject({ provider: "Google Maps", city: "Florence → São Paulo" });
  });

  it("has none from a city to itself, or with a city missing", () => {
    expect(rideLinks("Rome", " rome ")).toEqual([]);
    expect(rideLinks("Rome", "")).toEqual([]);
  });
});

describe("hotelLinks", () => {
  it("asks for one night at least, and names the city when given one", () => {
    const [booking, airbnb] = hotelLinks("Coimbra", "2026-11-13", "2026-11-13", "Coimbra");
    expect(booking.url).toContain("checkin=2026-11-13&checkout=2026-11-14");
    expect(airbnb.url).toContain("checkin=2026-11-13&checkout=2026-11-14");
    expect(booking.city).toBe("Coimbra");
    expect(hotelLinks("Rome", "2026-11-13", "2026-11-15")[0].city).toBeUndefined();
  });
});

describe("flightLink", () => {
  it("is one way without a return date", () => {
    expect(query(flightLink("Madrid", "2026-11-07").url)).toBe("One way flights to Madrid on 2026-11-07");
  });
});
