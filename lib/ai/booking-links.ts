/**
 * Search links to book a trip's flights, stays and tours, and to see the way
 * between a route's cities, built by the server. Plain search pages of each
 * site: no partner code rides along. Pure (types and a date helper only), so
 * the multi-city and anchored merges can use it.
 */
import type { BookingLink, GeneratedItinerary, TripCreationParams } from "@/types";
import { addIsoDays } from "@/lib/dates/iso-date";

type TripDates = Pick<TripCreationParams, "destination" | "startDate" | "endDate">;

/**
 * A Google Flights search, which reads a sentence: the destination and the
 * dates, from wherever the traveller is. Without a return date it is one way.
 */
export function flightLink(destination: string, start: string, end?: string): BookingLink {
  const q = end ? `Flights to ${destination} on ${start} through ${end}` : `One way flights to ${destination} on ${start}`;
  return { provider: "Google Flights", url: `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`, label: "Search on Google Flights" };
}

/** Booking.com and Airbnb searches for a stay of at least one night. */
export function hotelLinks(place: string, checkin: string, checkout: string, city?: string): BookingLink[] {
  const encoded = encodeURIComponent(place);
  const out = checkout > checkin ? checkout : (addIsoDays(checkin, 1) ?? checkout);
  const where = city ? { city } : {};
  return [
    { provider: "Booking.com", url: `https://www.booking.com/searchresults.html?ss=${encoded}&checkin=${checkin}&checkout=${out}`, label: "Find hotels on Booking.com", ...where },
    { provider: "Airbnb", url: `https://www.airbnb.com/s/${encoded}/homes?checkin=${checkin}&checkout=${out}`, label: "Browse Airbnb stays", ...where },
  ];
}

/**
 * Tours and tickets in a place: GetYourGuide for the dates given, and Viator. With a `city` (a route's stop) it is one
 * search per city, named like a stay, so a route of several cities stays readable.
 */
export function tourLinks(place: string, start: string, end: string, city?: string): BookingLink[] {
  const getYourGuide = new URL("https://www.getyourguide.com/s/");
  getYourGuide.searchParams.set("q", place);
  getYourGuide.searchParams.set("date_from", start);
  getYourGuide.searchParams.set("date_to", end >= start ? end : start);
  const first: BookingLink = { provider: "GetYourGuide", url: getYourGuide.toString(), label: "Find tours and tickets on GetYourGuide" };
  if (city) return [{ ...first, city }];
  const viator = new URL("https://www.viator.com/searchResults/all");
  viator.searchParams.set("text", place);
  return [first, { provider: "Viator", url: viator.toString(), label: "Find tours and tickets on Viator" }];
}

/** The way from one city of a route to the next, as public transport in Google Maps. None from a city to itself. */
export function rideLinks(from: string, to: string): BookingLink[] {
  const a = from.trim();
  const b = to.trim();
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return [];
  const maps = new URL("https://www.google.com/maps/dir/");
  maps.searchParams.set("api", "1");
  maps.searchParams.set("origin", a);
  maps.searchParams.set("destination", b);
  maps.searchParams.set("travelmode", "transit");
  return [{ provider: "Google Maps", url: maps.toString(), label: `Trains and buses from ${a} to ${b}`, city: `${a} → ${b}` }];
}

/** The links to book flights, stays and tours for a trip in one place. */
export function bookingLinksFor(params: TripDates): NonNullable<GeneratedItinerary["booking_links"]> {
  return {
    flights: [flightLink(params.destination, params.startDate, params.endDate)],
    hotels: hotelLinks(params.destination, params.startDate, params.endDate),
    tours: tourLinks(params.destination, params.startDate, params.endDate),
  };
}
