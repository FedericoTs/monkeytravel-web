/**
 * The trip cards' booking links. A card links to /api/go with a partner and the
 * trip's facts (place, dates, party); the route counts the click and forwards to
 * that partner's search, which it builds itself. A link never carries an
 * address, so the route can only ever send someone to a partner listed here.
 * Pure, for the cards and the route alike.
 */
import { CHILD_AGE_BANDS, type ChildAgeBand } from "@/lib/wizard/answers";
import { routing } from "@/lib/i18n/routing-config";
import { isUuid } from "@/lib/utils/uuid";
import { airbnbUrl, bookingUrl, googleFlightsUrl, googleMapsTransitUrl, type Party, type UiLanguage } from "./partner-urls";

export const GO_PARTNERS = ["google_flights", "booking", "airbnb", "google_maps"] as const;
export type GoPartner = (typeof GO_PARTNERS)[number];

/** What each partner books, or shows: Google Maps, the trains and buses between two cities. */
export const PARTNER_KIND: Record<GoPartner, "flight" | "stay" | "ride"> = {
  google_flights: "flight",
  booking: "stay",
  airbnb: "stay",
  google_maps: "ride",
};

/** Where a card was: the plan just made, a saved trip, or a trip a friend shared. */
export const GO_SURFACES = ["plan", "trip", "shared"] as const;
export type GoSurface = (typeof GO_SURFACES)[number];

export interface GoLink {
  partner: GoPartner;
  /** The city flown to (or from, with `from` or `to`), the stay's city, or where a ride leaves from. */
  place: string;
  /** A flight home from a route's last city. */
  from?: boolean;
  /** Where a ride between two of a route's cities goes, by land or by air; Google Maps needs one. */
  to?: string;
  /** One airport near the city, by its code: the flight to it, or home from it, rather than to the city's own. */
  airport?: string;
  /** The flight's day, or the stay's first night. */
  start: string;
  /** The flight back, or the stay's checkout. */
  end?: string;
  party?: Party;
  language?: UiLanguage;
  surface?: GoSurface;
  /** The saved trip the card was on. */
  tripId?: string;
}

export const GO_PATH = "/api/go";

/** The card's href for a link. */
export function goHref(link: GoLink): string {
  const q = new URLSearchParams({ p: link.partner, place: link.place });
  if (link.to) q.set("to", link.to);
  else if (link.from) q.set("from", "1");
  if (link.airport) q.set("code", link.airport);
  q.set("start", link.start);
  if (link.end) q.set("end", link.end);
  if (link.party) {
    q.set("adults", String(link.party.adults));
    if (link.party.kids.length) q.set("kids", link.party.kids.join(","));
  }
  if (link.language) q.set("lang", link.language);
  if (link.surface) q.set("on", link.surface);
  if (link.tripId) q.set("trip", link.tripId);
  return `${GO_PATH}?${q.toString()}`;
}

const oneOf = <T extends string>(list: readonly T[], value: string | null): value is T =>
  value !== null && (list as readonly string[]).includes(value);

/** A real calendar day as YYYY-MM-DD. */
function dayOf(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value ? value : undefined;
}

/** A place as a card writes it: one line of at most 80 characters, no control characters. */
function placeOf(value: string | null): string | undefined {
  const place = (value ?? "").replace(/\s+/g, " ").trim();
  return place && place.length <= 80 && !/[\u0000-\u001f\u007f]/.test(place) ? place : undefined;
}

/** A party of 1 to 9 adults and up to 6 children, or none. */
function partyOf(adults: string | null, kids: string | null): Party | undefined {
  const count = Number(adults);
  if (!adults || !Number.isInteger(count) || count < 1 || count > 9) return undefined;
  const bands = kids ? kids.split(",") : [];
  if (bands.length > 6 || !bands.every((band) => oneOf(CHILD_AGE_BANDS, band))) return undefined;
  return { adults: count, kids: bands as ChildAgeBand[] };
}

/**
 * The link a request names: null without a known partner, a place and a day,
 * or for Google Maps without another city to go to. Anything else it can't
 * read is left off rather than refused.
 */
export function goLinkFrom(q: URLSearchParams): GoLink | null {
  const partner = q.get("p");
  const place = placeOf(q.get("place"));
  const start = dayOf(q.get("start"));
  if (!oneOf(GO_PARTNERS, partner) || !place || !start) return null;
  const going = placeOf(q.get("to"));
  const to = going && going.toLowerCase() !== place.toLowerCase() && partner !== "booking" && partner !== "airbnb" ? going : undefined;
  if (partner === "google_maps" && !to) return null;
  // An airport's code, three capitals: a flight there or home, not between two cities.
  const code = q.get("code");
  const airport = partner === "google_flights" && !to && code && /^[A-Z]{3}$/.test(code) ? code : undefined;
  const end = dayOf(q.get("end"));
  const party = partyOf(q.get("adults"), q.get("kids"));
  const language = q.get("lang");
  const surface = q.get("on");
  const trip = q.get("trip");
  return {
    partner,
    place,
    ...(to ? { to } : q.get("from") === "1" ? { from: true } : {}),
    ...(airport ? { airport } : {}),
    start,
    ...(end && end >= start ? { end } : {}),
    ...(party ? { party } : {}),
    ...(oneOf(routing.locales, language) ? { language } : {}),
    ...(oneOf(GO_SURFACES, surface) ? { surface } : {}),
    ...(isUuid(trip) ? { tripId: trip.toLowerCase() } : {}),
  };
}

/**
 * The partner's search a link opens. No partner code rides along: when one
 * does, it is added here, and the cards say so.
 */
export function partnerUrl(link: GoLink): string {
  const { place, start, end, party, language } = link;
  switch (link.partner) {
    case "google_flights":
      return link.to
        ? googleFlightsUrl({ place: link.to, origin: place, date: start, party, language })
        : googleFlightsUrl({ place: link.airport ?? place, from: link.from, date: start, back: link.from ? undefined : end, party, language });
    case "google_maps":
      return googleMapsTransitUrl(place, link.to ?? place);
    case "booking":
      return bookingUrl({ place, checkin: start, checkout: end ?? start, party, language });
    case "airbnb":
      return airbnbUrl({ place, checkin: start, checkout: end ?? start, party });
  }
}
