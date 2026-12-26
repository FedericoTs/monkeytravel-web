/**
 * What a trip's booking cards say, read from the plan itself: the flights there
 * and home, each city's nights, who is coming, and when the first day starts
 * and the last one ends. A flight or a stay the traveller fixed in the plan (one
 * of their own plans, lib/ai/anchors-core.ts) gets no search; what the planner
 * wrote itself is no booking. Pure, so the plan screen and a saved trip show the
 * same cards.
 */
import type { Activity, ItineraryDay } from "@/types";
import type { ChildAgeBand, ChosenTripIntent } from "@/lib/wizard/answers";
import { tripNights } from "@/lib/dates/iso-date";
import type { Party } from "./partner-urls";

export interface FlightLeg {
  /** A round trip to one city, or a route's flight there and its flight home. */
  kind: "round" | "there" | "home";
  /** The city flown to; for the flight home, the city flown from. */
  city: string;
  date: string;
  /** The day back, on a round trip. */
  back?: string;
}

export interface StayLeg {
  city: string;
  checkin: string;
  checkout: string;
  nights: number;
}

/** A ride between two of a route's cities. */
export interface RideLeg {
  from: string;
  to: string;
  /** The next city's first day; for the way back, the trip's last. */
  date: string;
  /** How the planner estimated it, when the plan holds its ride. */
  mode?: NonNullable<Activity["transport_mode"]>;
  /** Its estimated length, with the mode. */
  minutes?: number;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const FLIGHT_WORDS = /\b(flight|fly|flying|volo|vuelo|voo)\b/i;

/**
 * A flight the traveller holds: one of their own plans, a ride named for a
 * flight. A "Flight to Lisbon" the planner wrote, or a ride it estimated (the
 * only stops with a transport_mode), is not booked.
 */
function isOwnFlight(activity: Activity): boolean {
  return Boolean(activity.locked || activity.anchor_id) && activity.type === "transport" && FLIGHT_WORDS.test(activity.name ?? "");
}

const holdsFlight = (day: ItineraryDay | undefined) => Boolean(day?.activities?.some(isOwnFlight));
/** A stay the traveller fixed: only their own plans are of type lodging; the planner writes accommodation. */
const holdsStay = (day: ItineraryDay) => Boolean(day.activities?.some((activity) => activity.type === "lodging"));

/** The plan's dated days, in order. */
function datedDays(days: ItineraryDay[]): ItineraryDay[] {
  return days.filter((day) => ISO_DAY.test(day.date ?? "")).sort((a, b) => a.date.localeCompare(b.date));
}

/** Whether the trip's first day is today or still ahead: flights and stays are booked before a trip. */
export function isAhead(days: ItineraryDay[], today: string): boolean {
  const first = datedDays(days)[0];
  return Boolean(first && first.date >= today);
}

const cityOf = (day: ItineraryDay, destination: string) => day.city?.trim() || destination;
const sameCity = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The plan's days in a city: the days that name it, or, for days that name none, the trip's place. */
export function daysIn(days: ItineraryDay[], city: string, destination: string): ItineraryDay[] {
  return datedDays(days).filter((day) => sameCity(cityOf(day, destination), city));
}

/**
 * An airport near a city the trip flies to or home from (lib/booking/airports.ts):
 * its code, its name, and how far it is from the middle of the plan's stops
 * there, as the crow flies.
 */
export interface NearAirport {
  code: string;
  name: string;
  km: number;
  /** One of the large airports, which a flight search knows by its code; a smaller field it may not know. */
  large: boolean;
}

/** How a city's airports are found: by its name as the plan writes it, in any case. */
export const airportKey = (city: string) => city.trim().toLowerCase();

/**
 * The ride the planner estimated on a day from one city to another
 * (lib/ai/transfer-legs.ts): leaving from the first, its name ending with the
 * second ("Train to Lisbon", "Treno per Lisbona"; not "Train to Venice" on the
 * way to Nice). It writes one on each city's first morning, from the city
 * before, and when a route ends far from where it began, the way back to the
 * first city at the end of the last day, as the flight home often leaves from
 * there (buildWayBack).
 */
function rideOn(day: ItineraryDay, from: string, to: string): Activity | undefined {
  const named = ` ${to.toLowerCase()}`;
  return (day.activities ?? []).find(
    (activity) =>
      Boolean(activity.transport_mode) &&
      sameCity((activity.location ?? "").trim(), from) &&
      (activity.name ?? "").trim().toLowerCase().endsWith(named),
  );
}

/**
 * The flights: a round trip when the trip ends where it began, or when the
 * plan takes them back there at the end; else the flight to the first city and
 * the flight home from the last. None for a flight the traveller holds.
 */
export function flightLegs(days: ItineraryDay[], destination: string): FlightLeg[] {
  const dated = datedDays(days);
  const first = dated[0];
  const last = dated[dated.length - 1];
  if (!first || !last) return [];
  const from = cityOf(first, destination);
  const to = cityOf(last, destination);
  if (sameCity(from, to) || rideOn(last, to, from)) {
    return holdsFlight(first) || holdsFlight(last) ? [] : [{ kind: "round", city: from, date: first.date, back: last.date }];
  }
  return [
    ...(holdsFlight(first) ? [] : [{ kind: "there" as const, city: from, date: first.date }]),
    ...(holdsFlight(last) ? [] : [{ kind: "home" as const, city: to, date: last.date }]),
  ];
}

/**
 * Whether the trip home begins in the last city of a route from `from` to `to`, as the newest of these plans along
 * such a route has it: no ride back to the first city, which the planner left out or the traveller had taken out. A
 * plan made again then has none either. False when no plan ran between the two.
 */
export function homeFromLastCity(plans: Array<{ days?: ItineraryDay[] } | null | undefined>, from: string, to: string): boolean {
  if (!from.trim() || !to.trim() || sameCity(from.trim(), to.trim())) return false;
  for (const plan of plans) {
    const days = datedDays(plan?.days ?? []);
    const last = days[days.length - 1];
    if (!last || !sameCity(cityOf(days[0], ""), from.trim()) || !sameCity(cityOf(last, ""), to.trim())) continue;
    return !rideOn(last, to.trim(), from.trim());
  }
  return false;
}

/** A leg with the planner's estimate of its ride, if the plan holds one. */
function rideLeg(from: string, to: string, day: ItineraryDay): RideLeg {
  const ride = rideOn(day, from, to);
  const minutes = Number(ride?.duration_minutes);
  return {
    from,
    to,
    date: day.date,
    ...(ride?.transport_mode ? { mode: ride.transport_mode } : {}),
    ...(ride?.transport_mode && Number.isFinite(minutes) && minutes > 0 ? { minutes } : {}),
  };
}

/**
 * The rides between a route's cities: from each city to the next, on the next
 * one's first day, and the way back to the first city when the plan ends with
 * it. None on a trip to one place.
 */
export function rideLegs(days: ItineraryDay[], destination: string): RideLeg[] {
  const dated = datedDays(days);
  const legs = dated.flatMap((day, i) => {
    const from = i > 0 ? cityOf(dated[i - 1], destination) : "";
    const to = cityOf(day, destination);
    return i > 0 && !sameCity(from, to) ? [rideLeg(from, to, day)] : [];
  });
  const first = dated[0];
  const last = dated[dated.length - 1];
  if (!first || !last) return legs;
  const home = cityOf(first, destination);
  const end = cityOf(last, destination);
  return !sameCity(home, end) && rideOn(last, end, home) ? [...legs, rideLeg(end, home, last)] : legs;
}

/**
 * Whether the booking cards have anything to show on `today`: a trip not begun,
 * with a flight, a bed or a ride between its cities still to book.
 */
export function hasBookingCards(days: ItineraryDay[], destination: string, today: string): boolean {
  return (
    isAhead(days, today) &&
    (flightLegs(days, destination).length > 0 ||
      tripStays(days, destination).length > 0 ||
      rideLegs(days, destination).length > 0)
  );
}

/**
 * The stays: days in a row in one city are one stay, from its first day to the
 * next city's first day, or to the trip's last day. None where the plan already
 * holds a place to sleep, nor for a city left the day it is reached.
 */
export function tripStays(days: ItineraryDay[], destination: string): StayLeg[] {
  const dated = datedDays(days);
  const runs: { city: string; days: ItineraryDay[] }[] = [];
  for (const day of dated) {
    const city = cityOf(day, destination);
    const run = runs[runs.length - 1];
    if (run && sameCity(run.city, city)) run.days.push(day);
    else runs.push({ city, days: [day] });
  }
  return runs.flatMap((run, i) => {
    const checkin = run.days[0].date;
    const checkout = runs[i + 1]?.days[0].date ?? run.days[run.days.length - 1].date;
    const nights = tripNights(checkin, checkout);
    return nights >= 1 && !run.days.some(holdsStay) ? [{ city: run.city, checkin, checkout, nights }] : [];
  });
}

/**
 * Who is coming, as far as the answers tell: one, two, or a family of two
 * adults and the children whose ages were given. A group's size isn't asked.
 */
export function tripParty(intent?: ChosenTripIntent, childrenAges?: ChildAgeBand[]): Party | undefined {
  if (intent === "solo") return { adults: 1, kids: [] };
  if (intent === "couple") return { adults: 2, kids: [] };
  if (intent === "family" && childrenAges?.length) return { adults: 2, kids: childrenAges.slice(0, 6) };
  return undefined;
}

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
const clockOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The day's stops with a time, not counting the place to sleep. */
const timedStops = (day: ItineraryDay | undefined) =>
  (day?.activities ?? []).filter((activity) => activity.type !== "lodging" && CLOCK.test(activity.start_time ?? ""));

/**
 * When the plan's first day starts (its first stop) and its last day ends (its
 * last stop's end, if before midnight), as HH:MM: the times a flight should fit.
 */
export function planTimes(days: ItineraryDay[]): { starts?: string; ends?: string } {
  const dated = datedDays(days);
  const firstStops = timedStops(dated[0]);
  const lastStops = timedStops(dated[dated.length - 1]);
  const starts = firstStops.length ? Math.min(...firstStops.map((stop) => minutesOf(stop.start_time))) : undefined;
  const ends = lastStops.length
    ? Math.max(...lastStops.map((stop) => minutesOf(stop.start_time) + Math.max(0, Number(stop.duration_minutes) || 0)))
    : undefined;
  return {
    ...(starts !== undefined ? { starts: clockOf(starts) } : {}),
    ...(ends !== undefined && ends < 24 * 60 ? { ends: clockOf(ends) } : {}),
  };
}
