import { MUST_DO_MAX_LENGTH } from "@/lib/trips/request-limits";
import { cleanStayName } from "@/lib/trips/stay";

/**
 * A host's link for their guests: the place they run, where it is and the few
 * places they send every guest to. All of it travels in the link itself, so a
 * host has nothing to sign up for and no profile to keep.
 */
export interface GuestLink {
  /** The place's name, as guests know it. */
  place: string;
  /** Its neighbourhood or street, so a plan can start near it. "" when the host gave none. */
  area: string;
  /** The city or town the guests are visiting. */
  city: string;
  /** The places the host recommends, in their words. */
  tips: string[];
  /** Where the place is, when the host found it on the map: the planner gets the very spot, not a guess from a name. */
  pin?: { lat: number; lng: number };
}

export const HOST_PLACE_MAX = 60;
export const HOST_AREA_MAX = 50;
export const HOST_CITY_MAX = 80;
export const HOST_TIP_MAX = MUST_DO_MAX_LENGTH;
export const HOST_TIPS_MAX = 5;

// Anyone can write a link, and its words show on our page: so they stay plain
// words, with nothing to follow, write to or ring.
const NOT_PLAIN_WORDS = /:\/\/|www\.|[<>@]/i;
const MOST_DIGITS = 8;

/** A host's words as one clean line of at most `max` characters, or "" when they aren't plain words. */
export function hostWords(raw: unknown, max: number): string {
  const whole = cleanStayName(raw);
  if (NOT_PLAIN_WORDS.test(whole) || (whole.match(/\d/g)?.length ?? 0) > MOST_DIGITS) return "";
  return whole.slice(0, max).trim();
}

/** A point on the map from a link, to 5 decimals (about a metre), or undefined when it isn't one. */
export function cleanPin(lat: unknown, lng: unknown): { lat: number; lng: number } | undefined {
  const a = typeof lat === "string" && lat.trim() !== "" ? Number(lat) : lat;
  const b = typeof lng === "string" && lng.trim() !== "" ? Number(lng) : lng;
  if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) return undefined;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return undefined;
  return { lat: Math.round(a * 1e5) / 1e5, lng: Math.round(b * 1e5) / 1e5 };
}

/** What a host wrote, cleaned, or null without both a place and a city. */
export function cleanGuestLink(raw: {
  place?: unknown;
  area?: unknown;
  city?: unknown;
  tips?: readonly unknown[];
  pin?: { lat?: unknown; lng?: unknown };
}): GuestLink | null {
  const place = hostWords(raw.place, HOST_PLACE_MAX);
  const city = hostWords(raw.city, HOST_CITY_MAX);
  if (!place || !city) return null;
  const tips = (raw.tips ?? []).map((tip) => hostWords(tip, HOST_TIP_MAX)).filter(Boolean);
  const pin = raw.pin ? cleanPin(raw.pin.lat, raw.pin.lng) : undefined;
  return { place, area: hostWords(raw.area, HOST_AREA_MAX), city, tips: [...new Set(tips)].slice(0, HOST_TIPS_MAX), ...(pin ? { pin } : {}) };
}

type Query = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** What a guest's link says, or null when it doesn't name both a place and a city. */
export function readGuestLink(query: Query): GuestLink | null {
  const pin = { lat: first(query.la), lng: first(query.lo) };
  return cleanGuestLink({ place: first(query.s), area: first(query.a), city: first(query.c), tips: [query.t ?? []].flat(), pin });
}

/** A short mark that tells two links apart when their names read alike in plain letters. */
function mark(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text.toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(4, "0").slice(-4);
}

/**
 * The link's name in its address: the place and the city in plain letters.
 * Visits are counted by address, so this is how one host's guests are told
 * from another's. It never holds a dot, which an address counted as a page
 * may not.
 */
export function hostSlug(place: string, city: string): string {
  const plain = `${place} ${city}`
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return `${plain || "host"}-${mark(`${place}|${city}`)}`;
}

/** The page a guest lands on, with everything the host wrote in its address. */
export function guestPath(link: GuestLink): string {
  const query = new URLSearchParams({ c: link.city, s: link.place });
  if (link.area) query.set("a", link.area);
  for (const tip of link.tips) query.append("t", tip);
  if (link.pin) {
    query.set("la", link.pin.lat.toFixed(5));
    query.set("lo", link.pin.lng.toFixed(5));
  }
  return `/guests/${hostSlug(link.place, link.city)}?${query}`;
}

/** Where the guest is staying, as the one line the planner takes. */
export function stayLine(link: Pick<GuestLink, "place" | "area">): string {
  return link.area ? `${link.place}, ${link.area}` : link.place;
}

/** The planner, opened on the city with the stay filled in and the host's places to keep. */
export function plannerPath(link: GuestLink): string {
  const query = new URLSearchParams({ destination: link.city, stay: stayLine(link) });
  for (const tip of link.tips) query.append("must", tip);
  if (link.pin) {
    query.set("stayLat", link.pin.lat.toFixed(5));
    query.set("stayLng", link.pin.lng.toFixed(5));
  }
  query.set("from", "host");
  return `/trips/new?${query}`;
}
