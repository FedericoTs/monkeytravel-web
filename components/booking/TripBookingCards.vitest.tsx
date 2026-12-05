import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enTrips from "@/messages/en/trips.json";
import esTrips from "@/messages/es/trips.json";
import itTrips from "@/messages/it/trips.json";
import ptTrips from "@/messages/pt/trips.json";
import type { Activity, ItineraryDay } from "@/types";
import { goHref } from "@/lib/booking/go";
import TripBookingCards from "./TripBookingCards";

const TRIPS = { en: enTrips, es: esTrips, it: itTrips, pt: ptTrips } as const;
type Locale = keyof typeof TRIPS;
const TRIP = "4f1c2b9e-8a7d-4c3b-9e2f-1a2b3c4d5e6f";

const stop = (start_time: string, duration_minutes = 60) =>
  ({ name: "Museum", type: "museum", time_slot: "morning", start_time, duration_minutes, description: "", location: "" }) as Activity;
const day = (date: string, city?: string, activities = [stop("11:00")]): ItineraryDay => ({ day_number: 0, date, activities, ...(city ? { city } : {}) });
const WEEK = ["20", "21", "22", "23", "24", "25", "26", "27"].map((d) => day(`2026-12-${d}`));
WEEK[0] = day("2026-12-20", undefined, [stop("13:00"), stop("09:30")]);
WEEK[7] = day("2026-12-27", undefined, [stop("10:00"), stop("15:30", 90)]);
const ROUTE = [
  ...["20", "21", "22"].map((d) => day(`2026-12-${d}`, "Lisbon")),
  ...["23", "24", "25", "26", "27"].map((d) => day(`2026-12-${d}`, "Porto")),
];
/** A ride the planner estimated (lib/ai/transfer-legs.ts). */
const ride = (name: string, location: string, transport_mode: Activity["transport_mode"], duration_minutes: number, start_time = "08:30") =>
  ({ ...stop(start_time, duration_minutes), type: "transport", name, transport_mode, location }) as Activity;
/** ROUTE with the planner's train to Porto, and its way back to Lisbon by plane. */
const RIDDEN = [
  ...ROUTE.slice(0, 3),
  day("2026-12-23", "Porto", [ride("Train to Porto", "Lisbon", "train", 180), stop("13:00")]),
  ...ROUTE.slice(4, 7),
  day("2026-12-27", "Porto", [stop("10:00"), ride("Flight to Lisbon", "Porto", "flight", 105, "18:30")]),
];

const errors: string[] = [];
function show(props: Partial<Parameters<typeof TripBookingCards>[0]> = {}, locale: Locale = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={{ trips: TRIPS[locale] }} onError={(e) => void errors.push(e.message)}>
      <TripBookingCards days={WEEK} destination="Lisbon, Portugal" surface="trip" tripId={TRIP} {...props} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  errors.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const FAMILY = { tripIntent: "family" as const, childrenAges: ["under3" as const, "7to12" as const] };
const PARTY = { adults: 2, kids: ["under3" as const, "7to12" as const] };

describe("TripBookingCards", () => {
  it("shows the round trip as a ticket: where, out and back, who, and the plan's hours", () => {
    show(FAMILY);
    const flights = screen.getByRole("article", { name: "Flights" });
    expect(within(flights).getByText("Lisbon")).toBeTruthy();
    expect(within(flights).getByText("Out").nextElementSibling?.textContent).toBe("Sun, Dec 20");
    expect(within(flights).getByText("Back").nextElementSibling?.textContent).toBe("Sun, Dec 27");
    expect(within(flights).getByText("2 adults · 1 child · 1 baby")).toBeTruthy();
    expect(within(flights).getByText("Your first day starts at 09:30 and your last day ends at 17:00.")).toBeTruthy();
    const search = within(flights).getByRole("link", { name: "Search flights to Lisbon on Google Flights, in a new tab" });
    expect(search.getAttribute("href")).toBe(
      goHref({ partner: "google_flights", place: "Lisbon, Portugal", start: "2026-12-20", end: "2026-12-27", party: PARTY, language: "en", surface: "trip", tripId: TRIP }),
    );
  });

  it("shows the stay's nights and days, with a search on each partner", () => {
    show(FAMILY);
    const stays = screen.getByRole("article", { name: "Where to stay" });
    expect(within(stays).getByText("7 nights")).toBeTruthy();
    expect(within(stays).getByText("Sun, Dec 20 – Sun, Dec 27")).toBeTruthy();
    const stay = { place: "Lisbon, Portugal", start: "2026-12-20", end: "2026-12-27", party: PARTY, language: "en" as const, surface: "trip" as const, tripId: TRIP };
    expect(within(stays).getByRole("link", { name: "Search stays in Lisbon on Booking.com, in a new tab" }).getAttribute("href")).toBe(goHref({ ...stay, partner: "booking" }));
    expect(within(stays).getByRole("link", { name: "Search stays in Lisbon on Airbnb, in a new tab" }).getAttribute("href")).toBe(goHref({ ...stay, partner: "airbnb" }));
  });

  it("opens every search through the counting route, in a new tab, followed by no crawler", () => {
    show(FAMILY);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link.getAttribute("href")).toMatch(/^\/api\/go\?/);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("nofollow noopener");
    }
    // Maps carries the two cities but no day: "for your dates" was true of every button but the rides'.
    expect(screen.getByText("Each button opens that site's own search, filled in for your trip.")).toBeTruthy();
  });

  it("flies a route there and home, and gives each city its nights", () => {
    show({ days: ROUTE, destination: "Portugal", tripId: undefined, surface: "plan" });
    const flights = screen.getByRole("article", { name: "Flights" });
    expect(within(flights).getByText("To Lisbon").nextElementSibling?.textContent).toBe("Sun, Dec 20");
    expect(within(flights).getByText("Home from Porto").nextElementSibling?.textContent).toBe("Sun, Dec 27");
    expect(within(flights).getByRole("link", { name: "Search flights to Lisbon on Google Flights, in a new tab" }).getAttribute("href")).toBe(
      goHref({ partner: "google_flights", place: "Lisbon", start: "2026-12-20", language: "en", surface: "plan" }),
    );
    expect(within(flights).getByRole("link", { name: "Search flights home from Porto on Google Flights, in a new tab" }).getAttribute("href")).toBe(
      goHref({ partner: "google_flights", place: "Porto", from: true, start: "2026-12-27", language: "en", surface: "plan" }),
    );
    const stays = screen.getByRole("article", { name: "Where to stay" });
    expect(within(stays).getAllByText(/nights$/).map((n) => n.textContent)).toEqual(["3 nights", "4 nights"]);
    expect(within(stays).getByRole("link", { name: "Search stays in Porto on Airbnb, in a new tab" }).getAttribute("href")).toBe(
      goHref({ partner: "airbnb", place: "Porto", start: "2026-12-23", end: "2026-12-27", language: "en", surface: "plan" }),
    );
  });

  it("shows each ride between the route's cities, with the plan's estimate and its trains and buses", () => {
    show({ days: RIDDEN, destination: "Portugal", tripId: undefined, surface: "plan" });
    const rides = screen.getByRole("article", { name: "Between cities" });
    expect(within(rides).getByText("From Lisbon to Porto")).toBeTruthy();
    expect(within(rides).getByText("Wed, Dec 23 · Train, about 3 h")).toBeTruthy();
    expect(within(rides).getByText("Sun, Dec 27 · Flight, about 1 h 45 min")).toBeTruthy();
    const base = { language: "en" as const, surface: "plan" as const };
    const there = within(rides).getByRole("link", { name: "Trains and buses from Lisbon to Porto on Google Maps, in a new tab" });
    expect(there.textContent).toBe("Trains and buses↗");
    expect(there.getAttribute("href")).toBe(goHref({ ...base, partner: "google_maps", place: "Lisbon", to: "Porto", start: "2026-12-23" }));
    // The way back flies: its flights first, then the trains and buses.
    expect(within(rides).getAllByRole("link").slice(1).map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual([
      [
        "Search flights from Porto to Lisbon on Google Flights, in a new tab",
        goHref({ ...base, partner: "google_flights", place: "Porto", to: "Lisbon", start: "2026-12-27" }),
      ],
      ["Trains and buses from Porto to Lisbon on Google Maps, in a new tab", goHref({ ...base, partner: "google_maps", place: "Porto", to: "Lisbon", start: "2026-12-27" })],
    ]);
    expect(within(rides).getByText("Times are the plan's estimate. Google Maps shows today's departures: pick your day there.")).toBeTruthy();
  });

  it("lists a route's rides without an estimate when the plan holds none, and no rides for one place", () => {
    show({ days: ROUTE, destination: "Portugal", tripId: undefined, surface: "plan" });
    const rides = screen.getByRole("article", { name: "Between cities" });
    expect(within(rides).getByText("Wed, Dec 23")).toBeTruthy();
    expect(within(rides).getAllByRole("link")).toHaveLength(1);
    cleanup();
    show(FAMILY);
    expect(screen.queryByRole("article", { name: "Between cities" })).toBeNull();
  });

  it("still shows the rides when the traveller holds their flights and beds", () => {
    const theirs = (name: string, type: string) => ({ ...stop("09:00"), name, type, locked: true, anchor_id: name }) as Activity;
    const held = RIDDEN.map((d, i) => ({ ...d, activities: [...d.activities, theirs("Hotel", "lodging"), ...(i === 0 ? [theirs("Flight to Lisbon", "transport")] : [])] }));
    show({ days: held, destination: "Portugal", tripId: undefined, surface: "plan" });
    expect(screen.queryByRole("article", { name: "Flights" })).toBeNull();
    expect(screen.queryByRole("article", { name: "Where to stay" })).toBeNull();
    expect(within(screen.getByRole("article", { name: "Between cities" })).getAllByRole("link")).toHaveLength(3);
  });

  it.each(["es", "it", "pt"] as const)("says the rides in %s", (locale) => {
    const { container } = show({ days: RIDDEN, destination: "Portugal", tripId: undefined, surface: "plan" }, locale);
    expect(errors).toEqual([]);
    expect(container.textContent).not.toMatch(/bookingCards\./);
  });

  it("says nothing about who is coming when it wasn't said", () => {
    show({ tripIntent: "group" });
    expect(screen.queryByText(/adult/)).toBeNull();
    for (const link of screen.getAllByRole("link")) expect(link.getAttribute("href")).not.toMatch(/adults=/);
  });

  it("shows nothing once the trip has begun", () => {
    vi.setSystemTime(new Date("2026-12-21T12:00:00Z"));
    const { container } = show(FAMILY);
    expect(container.innerHTML).toBe("");
  });

  it("keeps its space below in a page, and none in a card that spaces it already", () => {
    expect(show(FAMILY).container.querySelector("section")?.className).toBe("mb-8");
    cleanup();
    expect(show({ ...FAMILY, className: "" }).container.querySelector("section")?.className).toBe("");
  });

  it.each(["es", "it", "pt"] as const)("speaks %s, and opens the searches in it", (locale) => {
    const { container } = show(FAMILY, locale);
    expect(errors).toEqual([]);
    expect(container.textContent).not.toMatch(/bookingCards\./);
    for (const link of screen.getAllByRole("link")) expect(new URL(link.getAttribute("href") ?? "", "https://x.test").searchParams.get("lang")).toBe(locale);
  });

  it("reads the Italian card in Italian", () => {
    show(FAMILY, "it");
    expect(screen.getByText("Andata").nextElementSibling?.textContent).toBe("dom 20 dic");
    expect(screen.getByText("7 notti")).toBeTruthy();
    // Each card says who it is for.
    expect(screen.getAllByText("2 adulti · 1 bambino · 1 neonato")).toHaveLength(2);
    cleanup();
    show({ days: RIDDEN, destination: "Portogallo" }, "it");
    expect(screen.getByText("mer 23 dic · Treno, circa 3 h")).toBeTruthy();
  });
});

describe("the airports on the flight card", () => {
  const LIS = { code: "LIS", name: "Lisbon Humberto Delgado", km: 8, large: true };
  const OPO = { code: "OPO", name: "Francisco de Sá Carneiro", km: 13, large: true };
  /** The rows of a list of airports, as read: code, name, distance (a large one's row is its search). */
  const rows = (list: HTMLElement) =>
    within(list)
      .getAllByRole("listitem")
      .map((item) => [...(item.querySelector("a") ?? item).children].slice(0, 3).map((part) => part.textContent));

  it("names the airports near a round trip's city, nearest first, with how far each is", () => {
    show({ ...FAMILY, airports: { "lisbon, portugal": [LIS, { code: "XYZ", name: "Further", km: 95, large: true }] } });
    const flights = screen.getByRole("article", { name: "Flights" });
    const list = within(flights).getByRole("list", { name: "Airports near your stops" });
    expect(rows(list)).toEqual([
      ["LIS", "Lisbon Humberto Delgado", "8 km"],
      ["XYZ", "Further", "95 km"],
    ]);
    // A name too long for the card still reads whole on hover.
    expect(within(list).getByText("Lisbon Humberto Delgado").getAttribute("title")).toBe("Lisbon Humberto Delgado");
  });

  it("names each leg's own airports on a route: there under the flight there, home under the flight home", () => {
    show({ days: ROUTE, destination: "Portugal", tripId: undefined, surface: "plan", airports: { lisbon: [LIS], porto: [OPO] } });
    const flights = screen.getByRole("article", { name: "Flights" });
    const [there, home] = within(flights).getAllByRole("list", { name: "Airports near your stops" });
    expect(rows(there)).toEqual([["LIS", "Lisbon Humberto Delgado", "8 km"]]);
    expect(rows(home)).toEqual([["OPO", "Francisco de Sá Carneiro", "13 km"]]);
    // Each list sits in its own leg, beside that leg's search.
    expect(there.closest("li")?.textContent).toContain("To Lisbon");
    expect(home.closest("li")?.textContent).toContain("Home from Porto");
  });

  it("finds a city's airports whatever case the plan writes it in", () => {
    show({ days: ROUTE.map((d) => ({ ...d, city: d.city?.toUpperCase() })), destination: "Portugal", airports: { lisbon: [LIS] } });
    expect(screen.getByRole("list", { name: "Airports near your stops" })).toBeTruthy();
  });

  it("names none for a city it has none for, and leaves the card as it was without any", () => {
    show({ days: ROUTE, destination: "Portugal", airports: { porto: [OPO] } });
    expect(screen.getAllByRole("list", { name: "Airports near your stops" })).toHaveLength(1);
    cleanup();
    show({ ...FAMILY, airports: { "lisbon, portugal": [] } });
    expect(screen.queryByText("Airports near your stops")).toBeNull();
    cleanup();
    show(FAMILY);
    expect(screen.queryByText("Airports near your stops")).toBeNull();
    // With no airports, the searches are the city's own.
    expect(screen.getAllByRole("link")).toHaveLength(3);
  });

  it("makes each large airport a search of its own: there and back to it, for the party, counted", () => {
    show({ ...FAMILY, airports: { "lisbon, portugal": [LIS, { code: "XYZ", name: "Further", km: 95, large: true }] } });
    const list = screen.getByRole("list", { name: "Airports near your stops" });
    const lis = within(list).getByRole("link", { name: "Search flights to Lisbon Humberto Delgado (LIS) on Google Flights, in a new tab" });
    const trip = { partner: "google_flights" as const, place: "Lisbon, Portugal", start: "2026-12-20", end: "2026-12-27", party: PARTY, language: "en" as const, surface: "trip" as const, tripId: TRIP };
    expect(lis.getAttribute("href")).toBe(goHref({ ...trip, airport: "LIS" }));
    expect(within(list).getByRole("link", { name: /\(XYZ\)/ }).getAttribute("href")).toBe(goHref({ ...trip, airport: "XYZ" }));
    for (const link of within(list).getAllByRole("link")) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("nofollow noopener");
    }
    // The arrow says it opens elsewhere, to the eye only.
    expect(lis.lastElementChild?.textContent?.trim()).toBe("↗");
    expect(lis.lastElementChild?.getAttribute("aria-hidden")).toBe("true");
    // The city's own search stays as it was.
    expect(screen.getByRole("link", { name: "Search flights to Lisbon on Google Flights, in a new tab" }).getAttribute("href")).toBe(goHref(trip));
  });

  it("searches a route's airports for their own leg: to one there, home from one", () => {
    show({ days: ROUTE, destination: "Portugal", tripId: undefined, surface: "plan", airports: { lisbon: [LIS], porto: [OPO] } });
    const flights = screen.getByRole("article", { name: "Flights" });
    const base = { partner: "google_flights" as const, language: "en" as const, surface: "plan" as const };
    expect(within(flights).getByRole("link", { name: "Search flights to Lisbon Humberto Delgado (LIS) on Google Flights, in a new tab" }).getAttribute("href")).toBe(
      goHref({ ...base, place: "Lisbon", airport: "LIS", start: "2026-12-20" }),
    );
    expect(
      within(flights).getByRole("link", { name: "Search flights home from Francisco de Sá Carneiro (OPO) on Google Flights, in a new tab" }).getAttribute("href"),
    ).toBe(goHref({ ...base, place: "Porto", from: true, airport: "OPO", start: "2026-12-27" }));
    // Each city's own button still searches the city.
    expect(within(flights).getByRole("link", { name: "Search flights to Lisbon on Google Flights, in a new tab" }).getAttribute("href")).toBe(
      goHref({ ...base, place: "Lisbon", start: "2026-12-20" }),
    );
    expect(within(flights).getByRole("link", { name: "Search flights home from Porto on Google Flights, in a new tab" }).getAttribute("href")).toBe(
      goHref({ ...base, place: "Porto", from: true, start: "2026-12-27" }),
    );
  });

  it("names a smaller field without a search: a flight search may not know its code", () => {
    show({ ...FAMILY, airports: { "lisbon, portugal": [{ code: "CAT", name: "Cascais", km: 30, large: false }] } });
    const list = screen.getByRole("list", { name: "Airports near your stops" });
    expect(rows(list)).toEqual([["CAT", "Cascais", "30 km"]]);
    expect(within(list).queryAllByRole("link")).toHaveLength(0);
  });

  it.each([
    ["it", "Aeroporti vicini alle tue tappe"],
    ["es", "Aeropuertos cerca de tus paradas"],
    ["pt", "Aeroportos perto das suas paradas"],
  ] as const)("says it in %s", (locale, label) => {
    show({ ...FAMILY, airports: { "lisbon, portugal": [LIS] } }, locale);
    expect(errors).toEqual([]);
    expect(screen.getByRole("list", { name: label })).toBeTruthy();
  });
});

describe("the cards' words", () => {
  const placeholders = (text: string) => [...text.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
  /** Every message under its dotted key. */
  const flat = (words: object, at = ""): Record<string, string> =>
    Object.fromEntries(
      Object.entries(words).flatMap(([key, value]) =>
        typeof value === "string" ? [[`${at}${key}`, value]] : Object.entries(flat(value as object, `${at}${key}.`)),
      ),
    );
  it.each(["es", "it", "pt"] as const)("%s says everything English says, with the same blanks", (locale) => {
    const en = flat(enTrips.bookingCards);
    const other = flat(TRIPS[locale].bookingCards);
    expect(Object.keys(en)).toContain("mode.ground");
    expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
    for (const key of Object.keys(en)) expect(placeholders(other[key]), key).toEqual(placeholders(en[key]));
  });
});
