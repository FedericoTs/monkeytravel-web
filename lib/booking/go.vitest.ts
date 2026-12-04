import { describe, expect, it } from "vitest";
import { GO_PARTNERS, GO_PATH, PARTNER_KIND, goHref, goLinkFrom, partnerUrl, type GoLink } from "./go";
import { airbnbUrl, bookingUrl, googleFlightsUrl } from "./partner-urls";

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
  });

  it("books a stay without an end for one night", () => {
    expect(new URL(partnerUrl({ partner: "booking", place: "Lisbon", start: "2026-12-20" })).searchParams.get("checkout")).toBe("2026-12-21");
    expect(new URL(partnerUrl({ partner: "airbnb", place: "Lisbon", start: "2026-12-20" })).searchParams.get("checkout")).toBe("2026-12-21");
  });

  it("only ever sends someone to the partner's own site, whatever the place says", () => {
    const HOSTS = { google_flights: "www.google.com", booking: "www.booking.com", airbnb: "www.airbnb.com" };
    for (const partner of GO_PARTNERS) {
      for (const place of ["//evil.example", "https://evil.example/x", "@evil.example", "../../evil", "a?b#c"]) {
        const link = query({ p: partner, place, start: "2026-12-20", end: "2026-12-22" });
        expect(link).not.toBeNull();
        expect(new URL(partnerUrl(link!)).host).toBe(HOSTS[partner]);
      }
    }
  });

  it("knows what each partner books", () => {
    expect(PARTNER_KIND).toEqual({ google_flights: "flight", booking: "stay", airbnb: "stay" });
  });
});
