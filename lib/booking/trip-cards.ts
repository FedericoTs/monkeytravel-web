/**
 * What a trip's booking cards say, read from the plan itself: the flights there
 * and home, each city's nights, who is coming, and when the first day starts
 * and the last one ends. A flight or a stay already in the plan (a booking the
 * traveller added) gets no search. Pure, so the plan screen and a saved trip
 * show the same cards.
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

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const FLIGHT_WORDS = /\b(flight|fly|flying|volo|vuelo|voo)\b/i;

/** A flight the plan already holds: a flying transfer, or a booking added as a stop. */
function isFlight(activity: Activity): boolean {
  return activity.transport_mode === "flight" || (activity.type === "transport" && FLIGHT_WORDS.test(activity.name ?? ""));
}

const holdsFlight = (day: ItineraryDay | undefined) => Boolean(day?.activities?.some(isFlight));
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

/**
 * The flights: a round trip when the trip ends where it began, else the flight
 * to the first city and the flight home from the last. None for a flight the
 * plan already holds.
 */
export function flightLegs(days: ItineraryDay[], destination: string): FlightLeg[] {
  const dated = datedDays(days);
  const first = dated[0];
  const last = dated[dated.length - 1];
  if (!first || !last) return [];
  const from = cityOf(first, destination);
  const to = cityOf(last, destination);
  if (sameCity(from, to)) {
    return holdsFlight(first) || holdsFlight(last) ? [] : [{ kind: "round", city: from, date: first.date, back: last.date }];
  }
  return [
    ...(holdsFlight(first) ? [] : [{ kind: "there" as const, city: from, date: first.date }]),
    ...(holdsFlight(last) ? [] : [{ kind: "home" as const, city: to, date: last.date }]),
  ];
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
