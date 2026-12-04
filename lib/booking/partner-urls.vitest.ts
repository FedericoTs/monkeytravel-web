import { describe, expect, it } from "vitest";
import { airbnbUrl, bookingUrl, googleFlightsUrl, googleMapsTransitUrl, partyCounts, type Party } from "./partner-urls";

const q = (url: string) => new URL(url).searchParams.get("q");
const FAMILY: Party = { adults: 2, kids: ["under3", "3to6", "7to12", "teen"] };

describe("partyCounts", () => {
  it("counts a child under 3 as an infant and a teenager as an adult", () => {
    expect(partyCounts(FAMILY)).toEqual({ adults: 3, children: 2, infants: 1 });
    expect(partyCounts({ adults: 1, kids: [] })).toEqual({ adults: 1, children: 0, infants: 0 });
  });
});

describe("googleFlightsUrl", () => {
  it("reads a round trip from a sentence, from wherever the traveller is", () => {
    const url = googleFlightsUrl({ place: "Lisbon, Portugal", date: "2026-12-20", back: "2026-12-27" });
    expect(url).toBe(`https://www.google.com/travel/flights?q=${encodeURIComponent("Flights to Lisbon, Portugal on 2026-12-20 through 2026-12-27")}`);
  });

  it("is one way without a day back, and from a place for the way home", () => {
    expect(q(googleFlightsUrl({ place: "Lisbon", date: "2026-12-20" }))).toBe("One way flights to Lisbon on 2026-12-20");
    expect(q(googleFlightsUrl({ place: "Porto", from: true, date: "2026-12-27", back: "2026-12-30" }))).toBe("One way flights from Porto on 2026-12-27");
  });

  it("names the party the way Google Flights reads it", () => {
    expect(q(googleFlightsUrl({ place: "Lisbon", date: "2026-12-20", back: "2026-12-27", party: FAMILY }))).toBe(
      "Flights to Lisbon on 2026-12-20 through 2026-12-27 for 3 adults, 2 children and 1 infant",
    );
    expect(q(googleFlightsUrl({ place: "Lisbon", date: "2026-12-20", party: { adults: 2, kids: [] } }))).toBe("One way flights to Lisbon on 2026-12-20 for 2 adults");
    expect(q(googleFlightsUrl({ place: "Lisbon", date: "2026-12-20", party: { adults: 1, kids: ["7to12"] } }))).toBe(
      "One way flights to Lisbon on 2026-12-20 for 1 adult and 1 child",
    );
    expect(q(googleFlightsUrl({ place: "Porto", from: true, date: "2026-12-27", party: { adults: 2, kids: ["under3", "under3"] } }))).toBe(
      "One way flights from Porto on 2026-12-27 for 2 adults and 2 infants",
    );
  });

  it("opens in the app's language, English being Google's own", () => {
    const hl = (language: "en" | "es" | "it" | "pt") => new URL(googleFlightsUrl({ place: "Lisbon", date: "2026-12-20", language })).searchParams.get("hl");
    expect([hl("en"), hl("es"), hl("it"), hl("pt")]).toEqual([null, "es", "it", "pt-BR"]);
  });

  it("flies one way between two of a route's cities, naming both", () => {
    expect(q(googleFlightsUrl({ place: "Faro", origin: "Lisbon", date: "2026-12-23", back: "2026-12-30", party: { adults: 2, kids: [] } }))).toBe(
      "One way flights from Lisbon to Faro on 2026-12-23 for 2 adults",
    );
  });
});

describe("googleMapsTransitUrl", () => {
  it("opens the trains and buses from one city to the next, as the plan's links always did", () => {
    expect(googleMapsTransitUrl("Florence", "São Paulo")).toBe(
      "https://www.google.com/maps/dir/?api=1&origin=Florence&destination=S%C3%A3o+Paulo&travelmode=transit",
    );
  });
});

describe("bookingUrl", () => {
  it("searches the place for the nights, as the plan's links always did", () => {
    expect(bookingUrl({ place: "Lisbon, Portugal", checkin: "2026-12-20", checkout: "2026-12-27" })).toBe(
      "https://www.booking.com/searchresults.html?ss=Lisbon%2C%20Portugal&checkin=2026-12-20&checkout=2026-12-27",
    );
  });

  it("books one room for the party, with each child's age", () => {
    const url = new URL(bookingUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-27", party: FAMILY }));
    expect(url.searchParams.get("group_adults")).toBe("2");
    expect(url.searchParams.get("group_children")).toBe("4");
    expect(url.searchParams.getAll("age")).toEqual(["1", "5", "9", "15"]);
    expect(url.searchParams.get("no_rooms")).toBe("1");
  });

  it("opens in the app's language where Booking.com has it", () => {
    const lang = (language: "en" | "es" | "it" | "pt") => new URL(bookingUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-21", language })).searchParams.get("lang");
    expect([lang("en"), lang("es"), lang("it"), lang("pt")]).toEqual([null, "es", "it", "pt-br"]);
  });

  it("makes a checkout on or before the checkin the next day", () => {
    expect(new URL(bookingUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-20" })).searchParams.get("checkout")).toBe("2026-12-21");
    expect(new URL(bookingUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-19" })).searchParams.get("checkout")).toBe("2026-12-21");
  });
});

describe("airbnbUrl", () => {
  it("searches homes in the place for the nights, as the plan's links always did", () => {
    expect(airbnbUrl({ place: "Lisbon, Portugal", checkin: "2026-12-20", checkout: "2026-12-27" })).toBe(
      "https://www.airbnb.com/s/Lisbon%2C%20Portugal/homes?checkin=2026-12-20&checkout=2026-12-27",
    );
  });

  it("counts the guests as Airbnb does", () => {
    const params = new URL(airbnbUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-27", party: FAMILY })).searchParams;
    expect([params.get("adults"), params.get("children"), params.get("infants")]).toEqual(["3", "2", "1"]);
    const couple = new URL(airbnbUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-27", party: { adults: 2, kids: [] } })).searchParams;
    expect([couple.get("adults"), couple.has("children"), couple.has("infants")]).toEqual(["2", false, false]);
  });

  it("makes a checkout on the checkin the next day", () => {
    expect(new URL(airbnbUrl({ place: "Lisbon", checkin: "2026-12-20", checkout: "2026-12-20" })).searchParams.get("checkout")).toBe("2026-12-21");
  });
});
