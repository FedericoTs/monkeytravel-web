import { countryCode, destinationKey, foldText } from "@/lib/ai/destination-key";
import { isSameDestination } from "@/lib/trips/sameDestination";
import { DESTINATION_ALLOWLIST, DESTINATION_MAX_LENGTH, DESTINATION_MIN_LENGTH } from "@/lib/trips/request-limits";

/**
 * Another place for the whole trip, offered by the wizard's assistant when the
 * traveller asks for one ("give me Málaga", "I don't want to visit Mysore").
 * The page plans the place picked anew, for the same dates, rather than the
 * assistant rewriting the days under the old place's name: the title, the
 * photos and the checks all follow the destination. Client-safe.
 */
export interface TripPlace {
  name: string;
  country: string;
}

/** Places one reply offers, at most. */
export const MAX_ELSEWHERE = 3;

/** How a place reads in the destination field: "Málaga, Spain". */
export function placeLabel(p: TripPlace): string {
  return p.country ? `${p.name}, ${p.country}` : p.name;
}

/** What a destination says of its place: its name, any state or region, and its country's code when it names one. */
function partsOf(label: string): string[] {
  const key = destinationKey(label);
  return [...key.city.split(", "), ...(key.country ? [key.country] : [])].filter(Boolean);
}

/**
 * Whether a place is the one a destination already names: the same name, saying nothing the destination doesn't.
 * The same name with another country, or with a state or region the destination doesn't carry, is another place of
 * that name: Valencia in Venezuela on a trip to "Valencia, Spain", "Seaside, Florida" on one to "Seaside, United
 * States". A country written another way ("USA", "Stati Uniti") is the same country.
 */
export function isPlaceOf(place: TripPlace, destination: string): boolean {
  if (!isSameDestination(place.name, destination)) return false;
  const known = new Set(partsOf(destination));
  return partsOf(placeLabel(place)).every((part) => known.has(part));
}

/** A name without a last part that only says its country again: "Austin, United States" in the United States is Austin. */
function withoutCountry(name: string, country: string): string {
  const parts = name.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || !country) return name;
  const last = parts[parts.length - 1];
  const code = countryCode(last);
  const repeats = foldText(last) === foldText(country) || (code !== null && code === countryCode(country));
  return repeats ? parts.slice(0, -1).join(", ") : name;
}

/**
 * The places a reply offers that the planner can take: names the destination
 * field would accept, none of them the trip's own place (`current`), each once.
 */
export function readElsewhere(raw: unknown, current: string): TripPlace[] {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const places: TripPlace[] = [];
  for (const item of raw) {
    if (places.length === MAX_ELSEWHERE) break;
    if (!item || typeof item !== "object") continue;
    const country = text((item as { country?: unknown }).country);
    const place = { name: withoutCountry(text((item as { name?: unknown }).name), country), country };
    const label = placeLabel(place);
    if (place.name.length < DESTINATION_MIN_LENGTH || label.length > DESTINATION_MAX_LENGTH || !DESTINATION_ALLOWLIST.test(label)) {
      continue;
    }
    // A place already offered, said again or less exactly, adds nothing; one said more exactly is another offer.
    if (isPlaceOf(place, current) || places.some((p) => isPlaceOf(place, placeLabel(p)))) continue;
    places.push(place);
  }
  return places;
}
