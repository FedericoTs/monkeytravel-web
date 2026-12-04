/**
 * The partners' own search pages, opened on a trip's place, dates and people.
 * Plain searches: no partner code rides along. Pure, so the plan's stored
 * links (lib/ai/booking-links.ts) and the cards' forwarding route
 * (lib/booking/go.ts) build the same addresses.
 */
import type { ChildAgeBand } from "@/lib/wizard/answers";
import { addIsoDays } from "@/lib/dates/iso-date";

/** Who is travelling, as the traveller said: the adults, and each child's age band. */
export interface Party {
  adults: number;
  kids: ChildAgeBand[];
}

/** The app's languages, for the partner pages that can open in one. */
export type UiLanguage = "en" | "es" | "it" | "pt";

/**
 * How a booking site counts the party: a child under 3 is an infant (a lap on a
 * plane, not a guest in a home), a teenager pays and sleeps as an adult.
 */
export function partyCounts(party: Party): { adults: number; children: number; infants: number } {
  const count = (bands: ChildAgeBand[]) => party.kids.filter((kid) => bands.includes(kid)).length;
  return { adults: party.adults + count(["teen"]), children: count(["3to6", "7to12"]), infants: count(["under3"]) };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "for 2 adults, 1 child and 1 infant": Google Flights reads the party from the sentence. */
function forWhom(party: Party): string {
  const { adults, children, infants } = partyCounts(party);
  const parts = [plural(adults, "adult", "adults")];
  if (children) parts.push(plural(children, "child", "children"));
  if (infants) parts.push(plural(infants, "infant", "infants"));
  const last = parts.pop();
  return ` for ${parts.length ? `${parts.join(", ")} and ${last}` : last}`;
}

export interface FlightSearch {
  /** The city flown to; with `from`, the city flown from (a route's way home). */
  place: string;
  from?: boolean;
  /** Where a flight between two of a route's cities leaves from. */
  origin?: string;
  date: string;
  /** The day back: a round trip. */
  back?: string;
  party?: Party;
  language?: UiLanguage;
}

/**
 * A Google Flights search, which reads a sentence and starts from wherever the
 * traveller is. A way home names only where it leaves from: the traveller's
 * home is theirs to type. A flight between two cities of the route names both.
 */
export function googleFlightsUrl(search: FlightSearch): string {
  const people = search.party ? forWhom(search.party) : "";
  const q = search.origin
    ? `One way flights from ${search.origin} to ${search.place} on ${search.date}${people}`
    : search.from
    ? `One way flights from ${search.place} on ${search.date}${people}`
    : search.back
      ? `Flights to ${search.place} on ${search.date} through ${search.back}${people}`
      : `One way flights to ${search.place} on ${search.date}${people}`;
  const hl = search.language && search.language !== "en" ? `&hl=${search.language === "pt" ? "pt-BR" : search.language}` : "";
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}${hl}`;
}

/** Google Maps' public transport from one city to another: the trains and buses between them. */
export function googleMapsTransitUrl(from: string, to: string): string {
  const maps = new URL("https://www.google.com/maps/dir/");
  maps.searchParams.set("api", "1");
  maps.searchParams.set("origin", from);
  maps.searchParams.set("destination", to);
  maps.searchParams.set("travelmode", "transit");
  return maps.toString();
}

export interface StaySearch {
  place: string;
  checkin: string;
  checkout: string;
  party?: Party;
  language?: UiLanguage;
}

/** At least one night: a checkout on or before the checkin becomes the next day. */
function checkoutOf(search: StaySearch): string {
  return search.checkout > search.checkin ? search.checkout : (addIsoDays(search.checkin, 1) ?? search.checkout);
}

/** A child's age for a hotel search, which asks each one: the middle of the band. */
const BAND_AGE: Record<ChildAgeBand, number> = { under3: 1, "3to6": 5, "7to12": 9, teen: 15 };

const BOOKING_LANGUAGE: Partial<Record<UiLanguage, string>> = { es: "es", it: "it", pt: "pt-br" };

/** A Booking.com search: one room for the party, each child with an age. */
export function bookingUrl(search: StaySearch): string {
  let url = `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(search.place)}&checkin=${search.checkin}&checkout=${checkoutOf(search)}`;
  if (search.party) {
    url += `&group_adults=${search.party.adults}&group_children=${search.party.kids.length}&no_rooms=1`;
    for (const kid of search.party.kids) url += `&age=${BAND_AGE[kid]}`;
  }
  const language = search.language && BOOKING_LANGUAGE[search.language];
  return language ? `${url}&lang=${language}` : url;
}

/** An Airbnb search of homes, with the guests counted as Airbnb counts them. */
export function airbnbUrl(search: StaySearch): string {
  let url = `https://www.airbnb.com/s/${encodeURIComponent(search.place)}/homes?checkin=${search.checkin}&checkout=${checkoutOf(search)}`;
  if (search.party) {
    const { adults, children, infants } = partyCounts(search.party);
    url += `&adults=${adults}`;
    if (children) url += `&children=${children}`;
    if (infants) url += `&infants=${infants}`;
  }
  return url;
}
