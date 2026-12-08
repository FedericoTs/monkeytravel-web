import { describe, expect, it } from "vitest";
import { GO_PARTNERS, GO_PATH, PARTNER_KIND, goHref, goLinkFrom, partnerUrl, type GoLink } from "./go";
import { airbnbUrl, bookingUrl, googleFlightsUrl, googleMapsTransitUrl } from "./partner-urls";

const TRIP = "4f1c2b9e-8a7d-4c3b-9e2f-1a2b3c4d5e6f";
const FULL: GoLink = {
  partner: "booking",
  place: "Lisbon, Portugal",
  start: "2026-12-20",
  end: "2026-12-27",
  party: { adults: 2, kids: ["under3", "7to12"] },
  language: "it",
  surface: "trip",
  tripId: TRIP,
};

/** The link a card's href names, as the route reads it. */
const read = (href: string) => goLinkFrom(new URL(href, "https://monkeytravel.app").searchParams);
const query = (params: Record<string, string>) => goLinkFrom(new URLSearchParams(params));
const BASE = { p: "airbnb", place: "Lisbon", start: "2026-12-20" };

describe("goHref and goLinkFrom", () => {
  it("send a card's link to the route and read back every fact of it", () => {
    const href = goHref(FULL);
    expect(href.startsWith(`${GO_PATH}?`)).toBe(true);
    expect(read(href)).toEqual(FULL);
    const home: GoLink = { partner: "google_flights", place: "Porto", from: true, start: "2026-12-27", surface: "plan" };
    expect(read(goHref(home))).toEqual(home);
    const ride: GoLink = { partner: "google_maps", place: "Lisbon", to: "Porto", start: "2026-12-23", surface: "trip", tripId: TRIP };
    expect(read(goHref(ride))).toEqual(ride);
    const hop: GoLink = { partner: "google_flights", place: "Lisbon", to: "Faro", start: "2026-12-23", party: { adults: 2, kids: [] }, language: "pt" };
    expect(read(goHref(hop))).toEqual(hop);
  });

  it("read where a ride between two cities goes, which Google Maps needs", () => {
    const RIDE = { p: "google_maps", place: "Lisbon", to: "Porto", start: "2026-12-23" };
    expect(query(RIDE)).toEqual({ partner: "google_maps", place: "Lisbon", to: "Porto", start: "2026-12-23" });
    expect(query({ ...RIDE, to: "" })).toBeNull();
    expect(query({ ...RIDE, to: " lisbon " })).toBeNull();
    expect(query({ ...RIDE, to: "x".repeat(81) })).toBeNull();
    // A flight between two cities names both: it is no way home.
    expect(query({ ...RIDE, p: "google_flights", from: "1" })).toEqual({ partner: "google_flights", place: "Lisbon", to: "Porto", start: "2026-12-23" });
    // A stay has nowhere to go.
    expect(query({ ...RIDE, p: "booking" })).toEqual({ partner: "booking", place: "Lisbon", start: "2026-12-23" });
    expect(query({ ...RIDE, p: "airbnb" })).toEqual({ partner: "airbnb", place: "Lisbon", start: "2026-12-23" });
  });

  it("carry no address: the href names the partner and the trip's facts", () => {
    expect(goHref(FULL)).not.toMatch(/https?:|booking\.com/);
  });

  it("refuse a link without a known partner, a place or a real day", () => {
    expect(query({ ...BASE, p: "skyscanner" })).toBeNull();
    expect(query({ ...BASE, p: "" })).toBeNull();
    expect(query({ ...BASE, place: "   " })).toBeNull();
    expect(query({ ...BASE, place: "x".repeat(81) })).toBeNull();
    expect(query({ ...BASE, place: "Lisbon\u0000" })).toBeNull();
    expect(query({ ...BASE, start: "2026-02-30" })).toBeNull();
    expect(query({ ...BASE, start: "20 Dec" })).toBeNull();
    expect(query({ p: "airbnb", place: "Lisbon" })).toBeNull();
  });

  it("keep a place up to 80 characters, on one line", () => {
    expect(query({ ...BASE, place: "x".repeat(80) })?.place).toHaveLength(80);
    expect(query({ ...BASE, place: "  Lisbon,\n Portugal " })?.place).toBe("Lisbon, Portugal");
  });

  it("leave off what they can't read rather than refusing the link", () => {
    const link = query({ ...BASE, end: "2026-12-19", adults: "10", lang: "fr", on: "email", trip: "not-a-trip", from: "yes" });
    expect(link).toEqual({ partner: "airbnb", place: "Lisbon", start: "2026-12-20" });
  });

  it("read a party of 1 to 9 adults and up to 6 children of known ages", () => {
    expect(query({ ...BASE, adults: "1" })?.party).toEqual({ adults: 1, kids: [] });
    expect(query({ ...BASE, adults: "9", kids: "teen,3to6" })?.party).toEqual({ adults: 9, kids: ["teen", "3to6"] });
    expect(query({ ...BASE, adults: "0" })?.party).toBeUndefined();
    expect(query({ ...BASE, adults: "1.5" })?.party).toBeUndefined();
    expect(query({ ...BASE, kids: "teen" })?.party).toBeUndefined();
    expect(query({ ...BASE, adults: "2", kids: "toddler" })?.party).toBeUndefined();
    expect(query({ ...BASE, adults: "2", kids: Array(7).fill("teen").join(",") })?.party).toBeUndefined();
    expect(query({ ...BASE, adults: "2", kids: Array(6).fill("teen").join(",") })?.party?.kids).toHaveLength(6);
  });

  it("keep an end on or after the start, and a trip's id in lower case", () => {
    expect(query({ ...BASE, end: "2026-12-20" })?.end).toBe("2026-12-20");
    expect(query({ ...BASE, trip: TRIP.toUpperCase() })?.tripId).toBe(TRIP);
  });

  it("read back an airport's code on a flight there, a round trip or the flight home", () => {
    const round: GoLink = { partner: "google_flights", place: "Florence", airport: "PSA", start: "2027-01-10", end: "2027-01-15", party: { adults: 2, kids: [] }, surface: "trip", tripId: TRIP };
    expect(read(goHref(round))).toEqual(round);
    const home: GoLink = { partner: "google_flights", place: "Porto", from: true, airport: "OPO", start: "2027-01-15", surface: "shared" };
    expect(read(goHref(home))).toEqual(home);
  });

  it("keep an airport's code only as three capitals, on a flight to or from a city", () => {
    const FLIGHT = { p: "google_flights", place: "Florence", start: "2027-01-10" };
    expect(query({ ...FLIGHT, code: "BLQ" })?.airport).toBe("BLQ");
    for (const code of ["psa", "PS", "PSAA", "P5A", "PSA ", "", "//x"]) expect(query({ ...FLIGHT, code })?.airport).toBeUndefined();
    // A flight between two of a route's cities names both cities; a stay or a ride has no airport.
    expect(query({ ...FLIGHT, to: "Rome", code: "FCO" })).toEqual({ partner: "google_flights", place: "Florence", to: "Rome", start: "2027-01-10" });
    for (const p of ["booking", "airbnb"]) expect(query({ ...FLIGHT, p, code: "PSA" })?.airport).toBeUndefined();
    expect(query({ ...FLIGHT, p: "google_maps", to: "Rome", code: "PSA" })?.airport).toBeUndefined();
  });
});

describe("partnerUrl", () => {
  it("opens each partner's own search with the link's facts", () => {
    const party = { adults: 2, kids: [] };
    expect(partnerUrl({ partner: "google_flights", place: "Lisbon", start: "2026-12-20", end: "2026-12-27", party, language: "es" })).toBe(
      googleFlightsUrl({ place: "Lisbon", date: "2026-12-20", back: "2026-12-27", party, language: "es" }),
    );
    expect(partnerUrl({ partner: "google_flights", place: "Porto", from: true, start: "2026-12-27", end: "2026-12-30" })).toBe(
      googleFlightsUrl({ place: "Porto", from: true, date: "2026-12-27" }),
    );
    expect(partnerUrl({ partner: "booking", place: "Lisbon", start: "2026-12-20", end: "2026-12-27", party, language: "pt" })).toBe(
      bookingUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-27", party, language: "pt" }),
    );
    expect(partnerUrl({ partner: "airbnb", place: "Lisbon", start: "2026-12-20", end: "2026-12-27", party })).toBe(
      airbnbUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-27", party }),
    );
    expect(partnerUrl({ partner: "google_maps", place: "Lisbon", to: "Porto", start: "2026-12-23", party })).toBe(googleMapsTransitUrl("Lisbon", "Porto"));
    expect(partnerUrl({ partner: "google_flights", place: "Lisbon", to: "Faro", start: "2026-12-23", end: "2026-12-30", party, language: "it" })).toBe(
      googleFlightsUrl({ place: "Faro", origin: "Lisbon", date: "2026-12-23", party, language: "it" }),
    );
  });

  it("searches an airport by its code in place of the city, there and back or home from it", () => {
    const party = { adults: 2, kids: [] };
    expect(partnerUrl({ partner: "google_flights", place: "Florence", airport: "PSA", start: "2027-01-10", end: "2027-01-15", party, language: "it" })).toBe(
      googleFlightsUrl({ place: "PSA", date: "2027-01-10", back: "2027-01-15", party, language: "it" }),
    );
    expect(partnerUrl({ partner: "google_flights", place: "Porto", from: true, airport: "OPO", start: "2027-01-15" })).toBe(
      googleFlightsUrl({ place: "OPO", from: true, date: "2027-01-15" }),
    );
    // The sentence Google Flights reads, checked in Chrome: it fills in "Pisa PSA" from the code.
    const q = new URL(partnerUrl({ partner: "google_flights", place: "Florence", airport: "PSA", start: "2027-01-10", end: "2027-01-15", party })).searchParams.get("q");
    expect(q).toBe("Flights to PSA on 2027-01-10 through 2027-01-15 for 2 adults");
  });

  it("books a stay without an end for one night", () => {
    expect(new URL(partnerUrl({ partner: "booking", place: "Lisbon", start: "2026-12-20" })).searchParams.get("checkout")).toBe("2026-12-21");
    expect(new URL(partnerUrl({ partner: "airbnb", place: "Lisbon", start: "2026-12-20" })).searchParams.get("checkout")).toBe("2026-12-21");
  });

  it("only ever sends someone to the partner's own site, whatever the place says", () => {
    const HOSTS = { google_flights: "www.google.com", booking: "www.booking.com", airbnb: "www.airbnb.com", google_maps: "www.google.com" };
    const HOSTILE = ["//evil.example", "https://evil.example/x", "@evil.example", "../../evil", "a?b#c"];
    for (const partner of GO_PARTNERS) {
      for (const place of HOSTILE) {
        for (const [from, to] of [[place, "Porto"], ["Porto", place]]) {
          const link = query({ p: partner, place: from, to, start: "2026-12-20", end: "2026-12-22" });
          expect(link).not.toBeNull();
          expect(new URL(partnerUrl(link!)).host).toBe(HOSTS[partner]);
        }
      }
    }
  });

  it("knows what each partner books", () => {
    expect(PARTNER_KIND).toEqual({ google_flights: "flight", booking: "stay", airbnb: "stay", google_maps: "ride" });
  });
});
