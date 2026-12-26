import { MAX_CITIES } from "@/lib/ai/multi-city-core";
import { addIsoDays } from "@/lib/dates/iso-date";
import {
  DESTINATION_ALLOWLIST,
  DESTINATION_MAX_LENGTH,
  DESTINATION_MIN_LENGTH,
  ROUTE_STOP_NIGHTS_MAX,
} from "@/lib/trips/request-limits";
import { isSameDestination } from "@/lib/trips/sameDestination";
import type { ItineraryDay } from "@/types";
import { placeLabel, type TripPlace } from "./elsewhere";

/**
 * The trip's route, told anew: "we go back to Lisbon on the 27th", "Lisbon,
 * then Porto, then Lisbon again". The wizard's assistant offers the cities in
 * order with their days, and the page plans the trip anew along them for the
 * same dates, as it plans another place (elsewhere.ts), rather than the
 * assistant moving days between cities under the old route's title, map and
 * stays. Client-safe.
 */
export interface RouteStop extends TripPlace {
  days: number;
}

/** The stops in order, as the traveller reads them: "Lisboa → Porto → Lisboa". */
export function routeLabel(stops: RouteStop[]): string {
  return stops.map((s) => s.name).join(" → ");
}

/**
 * The route as the wizard's multi-city rows: a city's name, as the request
 * reader fills them (lib/wizard/request-reading.ts), and its days ("nights").
 */
export function routeRows(stops: RouteStop[]): Array<{ city: string; nights: number }> {
  return stops.map((s) => ({ city: s.name, nights: s.days }));
}

/**
 * The plan's stays in order, each with its days: three days in Lisboa, then two in Porto, read [Lisboa 3, Porto 2].
 * A day with no city counts in the stay before it.
 */
export function planRoute(days: Array<{ city?: string }>): Array<{ name: string; days: number }> {
  const out: Array<{ name: string; days: number }> = [];
  for (const d of days) {
    const city = (d.city ?? "").split(",")[0].trim();
    const last = out[out.length - 1];
    if (last && (!city || isSameDestination(last.name, city))) last.days++;
    else if (city) out.push({ name: city, days: 1 });
  }
  return out;
}

/** A name or a message as it is compared: lower case, no accents, no punctuation. */
const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/**
 * The plan's cities a new route leaves out although the traveller's message never names them. A route they tell
 * names what it drops ("skip Bologna", "Pisa instead of Bologna"); one that loses a city they never mentioned was
 * read into a message about something else: a stop on the way, a day's visit.
 */
export function leftOutUnnamed(current: Array<{ name: string }>, route: Array<{ name: string }>, message: string): string[] {
  const said = ` ${plain(message)} `;
  return current
    .map((stop) => stop.name)
    .filter((name, i, all) => all.findIndex((other) => isSameDestination(other, name)) === i)
    .filter((name) => !route.some((stop) => isSameDestination(stop.name, name)))
    .filter((name) => !said.includes(` ${plain(name)} `));
}

/** How many of the route's places the message names, a place it comes back to counted once. */
export function namedIn(route: Array<{ name: string }>, message: string): number {
  const said = ` ${plain(message)} `;
  return new Set(route.map((stop) => plain(stop.name)).filter((name) => said.includes(` ${name} `))).size;
}

/** The plan's days as a trip along `stops` has them: each its city and date. */
export function daysAlong(stops: Array<{ name: string; days: number }>, startDate?: string): ItineraryDay[] {
  return stops
    .flatMap((stop) => Array.from({ length: stop.days }, () => stop.name))
    .map((city, i) => ({ day_number: i + 1, date: (startDate && addIsoDays(startDate, i)) || "", city, activities: [] }));
}

// What puts places in order, in the four languages, as `plain` writes it: a word ("then", "first", "arrive"), a day
// number, or a date. "May" and "March" count only beside a day of the month.
const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|gennaio|febbraio|aprile|maggio|giugno|luglio|settembre|ottobre|dicembre|janeiro|fevereiro|marco|maio|junho|julho|setembro|outubro|dezembro";
const ORDERED = new RegExp(
  [
    "\\b(?:then|first|start|starting|begin|arrive|arriving|land|landing|after|before|next|finally|last|end|order|reverse)\\b",
    "\\b(?:luego|despues|primero|empezar|empezamos|comenzamos|llegar|llegamos|antes|hasta|orden|invertir)\\b",
    "\\b(?:poi|prima|dopo|iniziare|iniziamo|cominciamo|arrivare|arriviamo|infine|ordine|invertire)\\b",
    "\\b(?:depois|primeiro|comecar|comecamos|chegar|chegamos|ordem|inverter)\\b",
    "\\b(?:day|dia|giorno) \\d{1,2}\\b",
    `\\b\\d{1,2}(?:st|nd|rd|th)?(?: of| de| di)? (?:${MONTHS})\\b`,
    `\\b(?:${MONTHS}) \\d{1,2}\\b`,
    "\\b\\d{1,2}(?:st|nd|rd|th)\\b",
  ].join("|"),
);
/** A visit for a day, not where they sleep ("a day trip from Salzburg to Vienna"). */
const DAY_TRIP = /\b(?:day trip|daytrip|excursion|excursao|gita|bate volta)\b/;

/** Travelling on, or time in a place, on a plain text: "by car from Porto", "2 nights in Porto", "3 giorni a Pisa". */
const TRAVELS_ON =
  /\b(?:travel\w*|drive|driving|road ?trip|by (?:car|train|bus)|from|viaj\w*|en (?:coche|carro|tren)|desde|viagg\w*|in (?:auto|macchina|treno)|viag\w*|de (?:carro|trem|comboio))\b|\b\w+ (?:nights?|days?|noches?|dias?|nott[ei]|giorn[oi]|noites?)\b/;

/**
 * Whether a message about a trip in one place may tell a route, and is worth asking (route-reading.ts): it puts things
 * in order, travels on, or gives a place its days. Most messages do none of that.
 */
export function mayTellRoute(message: string): boolean {
  const said = plain(message);
  return ORDERED.test(` ${said} `) || TRAVELS_ON.test(said);
}

/**
 * The plan's cities in the order a message puts them, when it names two or more of them in an order the plan doesn't
 * have and orders them ("we land in Vienna on the 16th, then Salzburg"), as the plan writes them, each once; none when
 * it compares them ("Salzburg or Vienna?"), names one, or speaks of a day trip. Names are matched as `leftOutUnnamed`
 * matches them, so a city written another way ("Wien" for "Vienna") isn't read.
 */
export function orderTold(message: string, now: Array<{ name: string }>): string[] {
  const said = ` ${plain(message)} `;
  if (!ORDERED.test(said) || DAY_TRIP.test(said)) return [];
  const cities = now.map((stop) => stop.name).filter((name, i, all) => all.findIndex((other) => isSameDestination(other, name)) === i);
  const named = cities
    .map((name) => ({ name, at: said.indexOf(` ${plain(name)} `) }))
    .filter((city) => city.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((city) => city.name);
  const compared = named.some((a, i) => named.slice(i + 1).some((b) => new RegExp(` ${plain(a)} (?:or|o|ou|oppure|vs|versus) ${plain(b)} `).test(said)));
  const planOrder = cities.filter((name) => named.includes(name));
  return compared || named.every((name, i) => name === planOrder[i]) ? [] : named;
}

/**
 * How long a route may make the trip: its own `length` unless the traveller asked for more days ("add a week in X":
 * up to `longest`) or fewer ("one night less in Lisbon": down to `shortest`). The page plans a route of another
 * length ending later or earlier.
 */
export interface RouteSpan {
  shortest?: number;
  longest?: number;
}

/**
 * The route a reply offers that the page can plan, or none: 2 to MAX_CITIES
 * stops the destination field would accept, one after another in different
 * places, each 1 to ROUTE_STOP_NIGHTS_MAX days, the days adding up to the trip's
 * `length` (or within `span`), and not the plan's own route (`current`): the same places with the same days. Days
 * moved from one of its places to another ("back to Edinburgh a day earlier") are a new route.
 */
export function readRoute(raw: unknown, length: number, current: Array<{ name: string; days: number }>, span: RouteSpan = {}): RouteStop[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_CITIES) return [];
  const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const stops: RouteStop[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return [];
    const o = item as { name?: unknown; country?: unknown; days?: unknown };
    const stop = { name: text(o.name), country: text(o.country), days: typeof o.days === "number" ? Math.round(o.days) : NaN };
    const label = placeLabel(stop);
    if (stop.name.length < DESTINATION_MIN_LENGTH || label.length > DESTINATION_MAX_LENGTH || !DESTINATION_ALLOWLIST.test(label)) return [];
    if (!(stop.days >= 1 && stop.days <= ROUTE_STOP_NIGHTS_MAX)) return [];
    if (stops.length > 0 && isSameDestination(stops[stops.length - 1].name, stop.name)) return [];
    stops.push(stop);
  }
  const total = routeDays(stops);
  if (total < Math.min(length, span.shortest ?? length) || total > Math.max(length, span.longest ?? length)) return [];
  const same = current.length === stops.length && stops.every((s, i) => isSameDestination(s.name, current[i].name) && s.days === current[i].days);
  return same ? [] : stops;
}

/** How many days a trip along the route has. */
export function routeDays(stops: Array<{ days: number }>): number {
  return stops.reduce((sum, s) => sum + s.days, 0);
}

/** The last day of a trip planned along `stops` from `startDate`: as many days as the route has. Null with no route or no real date. */
export function routeEndDate(startDate: string, stops: RouteStop[]): string | null {
  const days = routeDays(stops);
  return days > 0 ? addIsoDays(startDate, days - 1) : null;
}
