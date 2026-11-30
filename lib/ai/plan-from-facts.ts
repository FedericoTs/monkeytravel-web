/**
 * A long trip's days built from facts. The outline (lib/ai/trip-outline.ts) names each day's places, lunch and
 * dinner; one short question per day (lib/ai/write-from-facts.ts) asks only facts about them: where each is, what
 * kind of place, how long a visit takes, its usual hours and the weekdays it is shut, the meals a place to eat
 * serves, the price, whether to book, a description and a tip; and two spare sights near the day's area. This file
 * puts the day in time, so the model never writes one: the checked list's hours first (lib/ai/known-closings.ts),
 * the walk or ride between stops from the distance, lunch and dinner at the local hour (lib/ai/meal-hours.ts), the
 * hours the traveller arrives and leaves, a young family's rest after lunch, and spare sights only into free time.
 * Plans written whole and then mended had a full day with no dinner in 1 long plan in 6, and a three-hour hole in
 * 3 in 4; here a meal is placed whenever its place serves it then, and free time is filled before the plan is shown.
 */
import tzlookup from "tz-lookup";
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { foldText } from "@/lib/ai/destination-key";
import { dinnerHours } from "@/lib/ai/meal-hours";
import { hoursOn, knownClosingFor, shutBy } from "@/lib/ai/known-closings";
import { closedOn } from "@/lib/ai/long-closures";
import { LANGUAGE_NAMES, type SupportedLanguage } from "@/lib/ai/language";
import { addIsoDays } from "@/lib/dates/iso-date";
import { sunTimes } from "@/lib/sky/sun";
import { determineTimeSlot } from "@/lib/utils/activity-id";
import type { OutlineDay } from "@/lib/ai/trip-outline";
import type { Activity, ItineraryDay, TripCreationParams } from "@/types";

export const PLACE_KINDS = [
  "sight", "museum", "church", "temple", "park", "garden", "viewpoint", "market", "neighbourhood",
  "activity", "tour", "beach", "shopping", "restaurant", "cafe",
] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** Shut days are asked by name: numbered, the answer counted from Monday as often as from Sunday. */
const SHUT_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

/** The facts of one place, as read from the answer: times in minutes after midnight. */
export interface PlaceFacts {
  name: string;
  kind: PlaceKind;
  lat: number;
  lng: number;
  minutes: number;
  opens: number;
  closes: number;
  shutWeekdays: number[];
  /**
   * At its best at sunset or after dark (a night market, a nightlife street, a night view, a fountain show, a sunset
   * temple): the day's last visit before dinner, or after dinner when it can't end by then.
   */
  evening: boolean;
  serves: "lunch" | "dinner" | "both" | "neither";
  price: number;
  currency: string;
  booking: boolean;
  description: string;
  tip: string;
  address: string;
}

/** What the day's question answers: the listed places by name, the spare sights, and spare places to eat. */
export interface DayFacts {
  places: Map<string, PlaceFacts>;
  spares: PlaceFacts[];
  /**
   * Places to eat the answer added on its own, used for a listed lunch or dinner place that is shut that day. Not
   * asked for: asking doubled the answer's length, and the meal steps after the plan fill a meal left out.
   */
  spareMeals: PlaceFacts[];
  /** Day 1 only: the words about the destination the plan's header shows, its highlights and what to pack. */
  trip?: { description: string; best_for: string[]; weather_note: string; highlights: string[]; packing: string[] };
}

const PLACE_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    name: { type: SchemaType.STRING, description: "The place's name exactly as listed; a spare place's own name." },
    spare: { type: SchemaType.BOOLEAN, description: "false for a listed place, true for a spare sight you add." },
    kind: { type: SchemaType.STRING, format: "enum", enum: [...PLACE_KINDS] },
    lat: { type: SchemaType.NUMBER },
    lng: { type: SchemaType.NUMBER },
    minutes: { type: SchemaType.INTEGER, description: "How long a visit usually takes, in minutes. A meal: 60 to 90." },
    opens: { type: SchemaType.STRING, description: "Its usual opening time on this day, HH:MM. 00:00 for a place that never closes (a square, a street)." },
    closes: { type: SchemaType.STRING, description: "Its usual closing time on this day, HH:MM. 23:59 for a place that never closes." },
    shut_days: {
      type: SchemaType.ARRAY,
      items: { type: SchemaType.STRING, format: "enum", enum: [...SHUT_DAYS] },
      description: "The days of the week it is shut all day. [] when none.",
    },
    evening: {
      type: SchemaType.BOOLEAN,
      description: "true for a place at its best at sunset or after dark: a night market, a nightlife street, a night view, a light or fountain show, a sunset temple or viewpoint. Else false.",
    },
    serves: { type: SchemaType.STRING, format: "enum", enum: ["lunch", "dinner", "both", "neither"], description: "For a place to eat, the meals it serves. Anything else: neither." },
    price: { type: SchemaType.NUMBER, description: "What one person usually pays there, in the local currency. 0 when free." },
    currency: { type: SchemaType.STRING, description: "ISO code of the local currency." },
    booking: { type: SchemaType.BOOLEAN, description: "Whether a ticket or a table is best booked ahead." },
    address: { type: SchemaType.STRING, description: "Its street address, short." },
    description: { type: SchemaType.STRING, description: "One sentence, 20 words at most." },
    tip: { type: SchemaType.STRING, description: "One practical tip, 12 words at most." },
  },
  required: ["name", "spare", "kind", "lat", "lng", "minutes", "opens", "closes", "shut_days", "evening", "serves", "price", "currency", "booking", "address", "description", "tip"],
};

/** The answer to one day's question. `trip` is asked on day 1 only (dayFactsSchema(true)). */
export function dayFactsSchema(withTrip: boolean): ResponseSchema {
  return {
    type: SchemaType.OBJECT,
    properties: {
      places: { type: SchemaType.ARRAY, items: PLACE_SCHEMA },
      ...(withTrip
        ? {
            trip: {
              type: SchemaType.OBJECT,
              properties: {
                description: { type: SchemaType.STRING, description: "The destination in one or two sentences." },
                best_for: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: "Two to four short words: what it is best for." },
                weather_note: { type: SchemaType.STRING, description: "The usual weather on these dates, in words only: no temperature figure." },
                highlights: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: "Three or four of the trip's best moments, a few words each." },
                packing: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: "Four to six things to pack for this place and these dates." },
              },
              required: ["description", "best_for", "weather_note", "highlights", "packing"],
            },
          }
        : {}),
    },
    required: withTrip ? ["places", "trip"] : ["places"],
  };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/** The places a day lists, its meals included. */
export const placesOf = (day: OutlineDay): string[] => [...day.places, day.lunch ?? "", day.dinner ?? ""].filter((p) => p.trim() !== "");

/**
 * One day's question. `elsewhere` is every place the other days hold, so a spare sight is never one of them.
 */
export function dayFactsQuestion(
  params: Pick<TripCreationParams, "destination" | "startDate" | "endDate">,
  day: OutlineDay,
  elsewhere: string[],
  language: SupportedLanguage,
  withTrip: boolean
): string {
  const date = addIsoDays(params.startDate, day.day_number - 1) ?? params.startDate;
  const words = LANGUAGE_NAMES[language];
  return [
    `Facts about places in ${params.destination}, for day ${day.day_number} of a trip from ${params.startDate} to ${params.endDate}: ${WEEKDAYS[weekdayOf(date)]} ${date}, in ${day.area}.`,
    `The day's places: ${day.places.join("; ")}.`,
    day.lunch ? `Lunch: ${day.lunch}.` : "",
    day.dinner ? `Dinner: ${day.dinner}.` : "",
    "",
    "For each of them give the facts asked, true of that place: its own pin (not the city's), what kind of place it is, how long a visit usually takes, its usual opening hours on this day and the weekdays it is shut, whether it is at its best at sunset or after dark, for a place to eat the meals it serves, what one person pays, whether to book ahead and its address. Name each exactly as listed and leave none out.",
    `Then add two spare sights (spare: true) near ${day.area} that suit the trip and are open on ${WEEKDAYS[weekdayOf(date)]}: places a traveller could add in free time, not places to eat.`,
    // A meal place shut that day is left out of the day (mealPlace), and the lunch step after skips a trip's first and
    // last days: a stand-in is asked every time, as "only if it's shut" was skipped about half the time.
    day.lunch || day.dinner
      ? `And for each meal listed above, add one other place to eat for it (spare: true), open for that meal on ${WEEKDAYS[weekdayOf(date)]} and near ${day.area}: a stand-in in case the listed one is shut or doesn't serve it.`
      : "",
    elsewhere.length ? `A spare sight is never one of these, planned on the trip's other days: ${elsewhere.join("; ")}.` : "",
    withTrip
      ? "Also describe the destination (trip): what it is, what it is best for, its usual weather on these dates in words only, three or four highlights of the trip, and what to pack."
      : "",
    `Write every description, tip and the trip's words in ${words}.`,
  ]
    .filter((line, i, all) => line !== "" || (i > 0 && all[i - 1] !== ""))
    .join("\n");
}

// A name as matched: accents and joined letters folded (lib/ai/destination-key.ts foldText), so the outline's
// "Sacré-Cœur" or "Topkapı" is the answer's "Sacre-Coeur" or "Topkapi", then words only.
const key = (name: string) =>
  foldText(name)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Two names for one place: equal, or one holding the other ("Pyramid of the Sun", "Teotihuacan Pyramid of the Sun"). */
export function samePlace(a: string, b: string): boolean {
  const x = key(a);
  const y = key(b);
  if (!x || !y) return false;
  return x === y || (x.length > 5 && y.length > 5 && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)));
}

const timeOf = (value: unknown): number | null => {
  const m = typeof value === "string" ? /^(\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 ? Math.min(minutes, 24 * 60 - 1) : null;
};
/** A character written as a reference ("Pal&#xE1;cio", "&amp;"), as the answer sometimes writes an accented letter. */
const REFERENCES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
const unreferenced = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] !== "#") return REFERENCES[ref.toLowerCase()] ?? whole;
    const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
const text = (value: unknown, max: number) =>
  typeof value === "string" ? unreferenced(value).replace(/\s+/g, " ").trim().slice(0, max) : "";
/** A name that lost a letter to a digit ("Pal3cio", "Bel3m"): it can't be put right, so a spare named so is left out. */
const garbled = (name: string) => /\p{L}\d\p{L}/u.test(name);
/** The days an answer says a place is shut, by name (or, in the old shape, numbered from Sunday). */
const shutDaysOf = (o: Record<string, unknown>): number[] =>
  Array.isArray(o.shut_days)
    ? [...new Set(o.shut_days.map((d) => SHUT_DAYS.indexOf(String(d).trim().toLowerCase() as (typeof SHUT_DAYS)[number])).filter((d) => d >= 0))]
    : Array.isArray(o.shut_weekdays)
      ? o.shut_weekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6)
      : [];

/** One place of the answer, or null when it can't be placed: no name, no pin, no kind. */
export function readPlace(raw: unknown): PlaceFacts | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const name = text(o.name, 120);
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  const kind = PLACE_KINDS.includes(o.kind as PlaceKind) ? (o.kind as PlaceKind) : null;
  if (!name || !kind || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  const minutes = Number(o.minutes);
  const opens = timeOf(o.opens) ?? 0;
  const closes = timeOf(o.closes) ?? 24 * 60 - 1;
  const eats = kind === "restaurant" || kind === "cafe";
  return {
    name,
    kind,
    lat,
    lng,
    minutes: Number.isFinite(minutes) ? Math.min(Math.max(Math.round(minutes), 15), 300) : eats ? 75 : 90,
    opens,
    // A closing time before the opening one is past midnight: open until the day ends.
    closes: closes <= opens ? 24 * 60 - 1 : closes,
    shutWeekdays: shutDaysOf(o),
    evening: o.evening === true,
    serves: ["lunch", "dinner", "both", "neither"].includes(o.serves as string) ? (o.serves as PlaceFacts["serves"]) : eats ? "both" : "neither",
    price: Number.isFinite(Number(o.price)) && Number(o.price) >= 0 ? Number(o.price) : 0,
    currency: /^[A-Z]{3}$/.test(text(o.currency, 3).toUpperCase()) ? text(o.currency, 3).toUpperCase() : "",
    booking: o.booking === true,
    description: text(o.description, 400),
    tip: text(o.tip, 200),
    address: text(o.address, 160),
  };
}

/** The day's answer: its listed places by name, and the spare sights (never a place to eat, never a listed place). */
export function readDayFacts(raw: unknown, day: OutlineDay): DayFacts {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const listed = placesOf(day);
  const places = new Map<string, PlaceFacts>();
  const spares: PlaceFacts[] = [];
  const spareMeals: PlaceFacts[] = [];
  // A name holding another ("Armando al Pantheon" holds "Pantheon") is matched exactly first, and a place to eat only
  // to the day's meals, a sight only to its places: else a restaurant's facts were taken for the sight's.
  const meals = [day.lunch ?? "", day.dinner ?? ""].filter((n) => n.trim() !== "");
  for (const item of Array.isArray(o.places) ? o.places : []) {
    const place = readPlace(item);
    if (!place) continue;
    const isSpare = (item as { spare?: unknown }).spare === true;
    const eats = place.kind === "restaurant" || place.kind === "cafe";
    const named =
      listed.find((n) => key(n) === key(place.name)) ?? (eats ? meals : day.places).find((n) => samePlace(n, place.name));
    if (named && !isSpare) {
      // The first answer for a listed name stays.
      if (!places.has(key(named))) places.set(key(named), { ...place, name: named });
    } else if (isSpare && !named && !garbled(place.name)) (eats ? spareMeals : spares).push(place);
  }
  const t = o.trip && typeof o.trip === "object" ? (o.trip as Record<string, unknown>) : null;
  const list = (value: unknown, max: number, count: number) => (Array.isArray(value) ? value.map((w) => text(w, max)).filter(Boolean).slice(0, count) : []);
  const trip = t
    ? {
        description: text(t.description, 400),
        best_for: list(t.best_for, 40, 4),
        weather_note: text(t.weather_note, 200),
        highlights: list(t.highlights, 120, 4),
        packing: list(t.packing, 80, 6),
      }
    : undefined;
  return { places, spares, spareMeals, ...(trip ? { trip } : {}) };
}

/**
 * The place for a meal: the listed one when it serves that meal that day, else a spare place to eat that does and
 * that the trip doesn't already hold, else none (the meal steps after the plan find one).
 */
export function mealPlace(
  listed: PlaceFacts | null,
  spareMeals: PlaceFacts[],
  meal: "lunch" | "dinner",
  destination: string,
  date: string,
  taken: string[]
): PlaceFacts | null {
  if (servesOn(listed, meal, destination, date)) return listed;
  const spare = spareMeals.find((p) => servesOn(p, meal, destination, date) && !taken.some((t) => samePlace(t, p.name)));
  if (spare) taken.push(spare.name);
  return spare ?? null;
}

/** A listed place's facts, by the name the outline gave it. */
export const factsFor = (facts: DayFacts, name: string | undefined): PlaceFacts | null => (name ? facts.places.get(key(name)) ?? null : null);

// ---- When the day can hold what.

/** The part of a day the plan may fill, from when they arrive and leave, the pace and who is going. */
export interface DayWindow {
  /** The first stop starts no earlier than this (minutes after midnight). */
  start: number;
  /** Nothing runs past this. */
  end: number;
  lunch: boolean;
  dinner: boolean;
  /** Sights may be planned (false on a day that holds only a dinner). */
  visits: boolean;
  /** A free stretch after lunch (a young child's nap): no stop starts in it. */
  rest: { from: number; until: number } | null;
  /** Dinner by this time at the latest, for young children. */
  dinnerBy: number | null;
}

const H = (h: number, m = 0) => h * 60 + m;

/**
 * The window of day `dayNumber` of `totalDays`, in the words the plan prompt uses (lib/ai/trip-prompt.ts): arriving
 * in the morning starts the day at 11:00, in the afternoon at 15:30 with no lunch, in the evening with dinner only,
 * at night with nothing; leaving in the morning leaves nothing after 09:30, in the afternoon ends by 12:30, in the
 * evening by 16:00. Null for a day that holds nothing.
 */
export function dayWindow(params: TripCreationParams, dayNumber: number, totalDays: number): DayWindow | null {
  const honeymoon = params.occasion?.kind === "honeymoon";
  const pace = params.pace === "relaxed" || honeymoon ? H(10) : params.pace === "active" ? H(9) : H(9, 30);
  const ages = params.tripIntent === "family" ? params.childrenAges ?? [] : [];
  const nap = ages.includes("under3");
  const young = nap || ages.includes("3to6");
  const window: DayWindow = {
    start: pace,
    end: H(22, 30),
    lunch: true,
    dinner: true,
    visits: true,
    rest: nap ? { from: H(13, 30), until: H(15, 30) } : null,
    dinnerBy: nap ? H(18, 30) : young ? H(19) : null,
  };
  if (dayNumber === 1 && params.arrival && params.arrival.date === params.startDate) {
    switch (params.arrival.when) {
      case "morning":
        window.start = Math.max(window.start, H(11));
        break;
      case "afternoon":
        window.start = H(15, 30);
        window.lunch = false;
        break;
      case "evening":
        window.start = H(19, 30);
        window.lunch = false;
        window.visits = false;
        break;
      case "night":
        return null;
    }
  }
  if (dayNumber === totalDays && params.departure && params.departure.date === params.endDate) {
    switch (params.departure.when) {
      case "morning":
        return null;
      case "afternoon":
        window.end = H(12, 30);
        window.lunch = false;
        window.dinner = false;
        break;
      case "evening":
        window.end = H(16);
        window.dinner = false;
        break;
    }
  }
  return window;
}

// ---- Putting the day in time.

interface Point {
  lat: number;
  lng: number;
}
const km = (a: Point, b: Point) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const up5 = (m: number) => Math.ceil(m / 5) * 5;

/** Minutes between two stops: a walk up to 1.2 km, else a ride (ten minutes to get going, then 20 km/h). */
export function travelMinutes(a: Point | null, b: Point): number {
  if (!a) return 0;
  const d = km(a, b);
  return d <= 1.2 ? Math.max(5, up5((d / 4.5) * 60)) : up5(10 + (d / 20) * 60);
}

/** Lunch where the day is: from 14:00 in Spain, else from 12:30. */
export function lunchHours(at: Point | null): { from: number; by: number } {
  const spain = !!at && dinnerHours(at).from >= H(20);
  return spain ? { from: H(14), by: H(15, 15) } : { from: H(12, 30), by: H(14) };
}

/** A place's hours on a date: the checked list's first, else the answer's; null when it is shut that day. */
export function hoursOnDate(place: PlaceFacts, destination: string, date: string): { open: number; close: number } | null {
  // Shut for long works then (lib/ai/long-closures.ts), whatever the answer says: left out before the day is put in
  // time, so a spare takes its place, instead of taken out of the finished plan and leaving a hole.
  if (closedOn(place.name, destination, date)) return null;
  // The checked list is of sights: a place to eat is never the one it is named after ("Armando al Pantheon").
  const entry = place.kind === "restaurant" || place.kind === "cafe" ? null : knownClosingFor(place.name, destination);
  if (entry) {
    if (shutBy(entry, date)) return null;
    const h = hoursOn(entry, date);
    if (h) return { open: h.open, close: h.lastEntry !== undefined ? Math.min(h.close, h.lastEntry + place.minutes) : h.close };
  }
  if (place.shutWeekdays.includes(weekdayOf(date))) return null;
  return { open: place.opens, close: place.closes };
}

/**
 * Whether a meal can be had at a place on a date: it serves that meal, isn't shut that day, and is open for it by its
 * own hours: lunch where it opens by the lunch hour's last start (a night spot opening at 16:00 isn't), dinner at a
 * café still open an hour into the dinner hour (a day café shut at 18:00 isn't). A restaurant's hours are often its
 * lunch service alone, so its closing time isn't held against a dinner; the meal steps after the plan
 * (lib/ai/lunches.ts, lib/ai/dinners.ts) find another place for a meal left out here.
 */
export function servesOn(place: PlaceFacts | null, meal: "lunch" | "dinner", destination: string, date: string): place is PlaceFacts {
  if (!place || !(place.serves === "both" || place.serves === meal)) return false;
  const hours = hoursOnDate(place, destination, date);
  if (!hours) return false;
  if (meal === "lunch") return hours.open <= lunchHours(place).by;
  return place.kind !== "cafe" || hours.close >= dinnerHours(place).from + 60;
}

/** A visit this long through midday has lunch there (as lib/ai/lunches.ts reads a day with one long visit). */
const LUNCH_THERE_MINUTES = 240;

/** Places seen outdoors, in daylight: a park, a garden, a beach, a view. */
const OUTDOORS: ReadonlySet<PlaceKind> = new Set<PlaceKind>(["park", "garden", "beach", "viewpoint"]);
/** An outdoor visit ends by this long after sunset: dusk. */
const DUSK_MINUTES = 15;
/** An evening place seen outdoors (a sunset view) ends by this long after sunset: the blue hour. */
const AFTERGLOW_MINUTES = 45;

/** When the sun sets at a point on a date, in minutes after local midnight; null where it can't be told. */
export function sunsetAt(at: Point | null, date: string): number | null {
  if (!at) return null;
  try {
    return sunTimes(date, at.lat, at.lng, tzlookup(at.lat, at.lng)).sunset;
  } catch {
    return null;
  }
}

/**
 * Hours that end by dusk for a place seen outdoors: Yoyogi Park was planned 16:20-17:20 in a Tokyo December, dark
 * from 16:30. An evening one (a sunset view, a park the model calls best at sunset) ends by the blue hour instead:
 * held to a late dinner, Park Güell went 18:00-19:30 with sunset at 17:25.
 */
function daylit(place: PlaceFacts, hours: { open: number; close: number }, sunset: number | null): { open: number; close: number } {
  if (!OUTDOORS.has(place.kind) || sunset === null) return hours;
  return { open: hours.open, close: Math.min(hours.close, sunset + (place.evening ? AFTERGLOW_MINUTES : DUSK_MINUTES)) };
}

interface Slot {
  place: PlaceFacts;
  start: number;
  minutes: number;
  meal?: "lunch" | "dinner";
  spare?: boolean;
}

export interface ScheduledDay {
  slots: Slot[];
  /** Listed places the day couldn't hold, and why. */
  left: Array<{ name: string; why: "shut" | "no room" }>;
}

function orders<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((x, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [x, ...rest]));
}

/**
 * One day put in time: the listed visits in the order that keeps them inside their hours with the least travel,
 * lunch when the day reaches the lunch hour (before a visit that doesn't open until then too), dinner at the local
 * hour, then a spare sight in each free stretch of two hours or more, the morning before the first stop included.
 * `from` is where the day starts (the stay), `taken` every place the trip already holds.
 */
export function scheduleDay(input: {
  date: string;
  destination: string;
  window: DayWindow;
  visits: PlaceFacts[];
  lunch: PlaceFacts | null;
  dinner: PlaceFacts | null;
  spares: PlaceFacts[];
  taken: string[];
  from?: Point | null;
}): ScheduledDay {
  const { date, destination, window } = input;
  const left: ScheduledDay["left"] = [];
  const open: Array<{ place: PlaceFacts; hours: { open: number; close: number } }> = [];
  for (const place of window.visits ? input.visits : []) {
    const hours = hoursOnDate(place, destination, date);
    if (hours) open.push({ place, hours });
    else left.push({ name: place.name, why: "shut" });
  }
  for (const place of window.visits ? [] : input.visits) left.push({ name: place.name, why: "no room" });
  const lunch = window.lunch && servesOn(input.lunch, "lunch", destination, date) ? input.lunch : null;
  const dinner = window.dinner && servesOn(input.dinner, "dinner", destination, date) ? input.dinner : null;
  const anchor: Point | null = open[0]?.place ?? lunch ?? dinner ?? input.from ?? null;
  const lunchAt = lunchHours(anchor);
  const local = anchor ? dinnerHours(anchor) : { from: H(18, 30), by: H(21) };
  const dinnerAt = window.dinnerBy !== null ? { from: Math.min(local.from, window.dinnerBy - 30), by: window.dinnerBy } : local;
  // Sights end in time for dinner, and the day ends by its end.
  const lastEnd = Math.min(window.end, dinner ? dinnerAt.from - 15 : window.end);
  // An evening place ends by the dinner hour, as late as its hours let it (dusk, much of the year): Hongdae at 09:30
  // and a night view at 11:00 were the least travel. One that can't end by then goes after dinner (below).
  const eveningBy = window.dinner ? Math.min(lastEnd, dinnerAt.from - 15) : lastEnd;
  // Any other place seen outdoors ends by dusk.
  const sunset = sunsetAt(anchor, date);
  const held = (place: PlaceFacts, own: { open: number; close: number }) => {
    const hours = daylit(place, own, sunset);
    if (!place.evening) return hours;
    // Left in time to reach dinner at its hour, on a five-minute mark.
    const by = Math.floor(Math.min(hours.close, eveningBy, dinner ? dinnerAt.from - travelMinutes(place, dinner) : eveningBy) / 5) * 5;
    return { open: Math.max(hours.open, by - place.minutes), close: by };
  };

  let best: { slots: Slot[]; skipped: string[]; score: number } | null = null;
  for (const order of orders(open.slice(0, 6))) {
    const slots: Slot[] = [];
    const skipped: string[] = [];
    let t = window.start;
    let at: Point | null = input.from ?? null;
    let lunched = !lunch;
    let moved = 0;
    const eat = (place: PlaceFacts, hours: { from: number; by: number }, minutes: number, meal: "lunch" | "dinner") => {
      const go = travelMinutes(at, place);
      // Not before the place opens that day: a dinner place opening at 19:00 isn't sat at 18:30.
      const start = up5(Math.max(t + go, hours.from, hoursOnDate(place, destination, date)?.open ?? 0));
      if (start > hours.by) return false;
      moved += go;
      slots.push({ place, start, minutes, meal });
      t = start + minutes;
      at = place;
      return true;
    };
    const restOver = () => {
      if (window.rest && t > window.rest.from - 30 && t < window.rest.until) t = window.rest.until;
    };
    // When a visit can start from here: after the way there, not before it opens, not in a young child's rest.
    const startOf = (place: PlaceFacts, hours: { open: number; close: number }) => {
      const start = up5(Math.max(t + travelMinutes(at, place), hours.open));
      return window.rest && start < window.rest.until && start + place.minutes > window.rest.from ? up5(Math.max(start, window.rest.until)) : start;
    };
    for (const { place, hours: own } of order) {
      const hours = held(place, own);
      // Lunch first when the visit can't start before the lunch hour: reached then, or not open until then (an
      // evening market, else the day waits for it with no lunch).
      if (!lunched && Math.max(t + travelMinutes(at, place), hours.open) >= lunchAt.from - 15) {
        eat(lunch!, lunchAt, 75, "lunch");
        lunched = true;
        restOver();
      }
      let start = startOf(place, hours);
      // A visit that would run through lunchtime: one of four hours or more (a theme park, a day out) has lunch there;
      // a shorter one goes after lunch (a second museum from 12:05 was left out, every order alike).
      if (!lunched && start < lunchAt.from && start + place.minutes > lunchAt.by - 30) {
        if (place.minutes >= LUNCH_THERE_MINUTES) lunched = true;
        else if (eat(lunch!, lunchAt, 75, "lunch")) {
          lunched = true;
          restOver();
          start = startOf(place, hours);
        }
      }
      const end = start + place.minutes;
      const crossesLunch = !lunched && start < lunchAt.from && end > lunchAt.by - 30;
      if (end > hours.close || end > lastEnd || crossesLunch) {
        skipped.push(place.name);
        continue;
      }
      const go = travelMinutes(at, place);
      moved += go;
      slots.push({ place, start, minutes: place.minutes });
      t = end;
      at = place;
    }
    if (!lunched) eat(lunch!, lunchAt, 75, "lunch");
    if (dinner) eat(dinner, { from: Math.max(dinnerAt.from, window.start), by: Math.min(dinnerAt.by, window.end - 60) }, 90, "dinner");
    // After dinner, an evening place that couldn't end by it (Yaowarat's street food from 17:00, two hours, before an
    // 18:30 dinner): inside its own hours and the day's end, and never on a day with young children.
    if (window.dinnerBy === null && slots.some((s) => s.meal === "dinner")) {
      for (const { place, hours } of order) {
        if (!place.evening || !skipped.includes(place.name)) continue;
        const go = travelMinutes(at, place);
        const start = up5(Math.max(t + go, hours.open));
        if (start + place.minutes > Math.min(hours.close, window.end)) continue;
        moved += go;
        slots.push({ place, start, minutes: place.minutes });
        t = start + place.minutes;
        at = place;
        skipped.splice(skipped.indexOf(place.name), 1);
      }
    }
    const meals = slots.filter((s) => s.meal).length;
    const score = skipped.length * 1000 + ((lunch ? 1 : 0) + (dinner ? 1 : 0) - meals) * 600 + moved;
    if (!best || score < best.score) best = { slots, skipped, score };
    if (score === 0) break;
  }
  if (!best) {
    const slots: Slot[] = [];
    let t = window.start;
    let at: Point | null = input.from ?? null;
    for (const [place, hours, meal] of [
      [lunch, lunchAt, "lunch"],
      [dinner, dinnerAt, "dinner"],
    ] as const) {
      if (!place) continue;
      const start = up5(Math.max(t + travelMinutes(at, place), hours.from));
      if (start > hours.by || start + 60 > window.end) continue;
      const minutes = meal === "lunch" ? 75 : 90;
      slots.push({ place, start, minutes, meal });
      t = start + minutes;
      at = place;
    }
    best = { slots, skipped: [], score: 0 };
  }
  for (const name of best.skipped) left.push({ name, why: "no room" });
  for (const { place } of open.slice(6)) left.push({ name: place.name, why: "no room" });
  return { slots: fillFreeTime(best.slots, input.spares, input.taken, destination, date, window, input.from ?? null, sunset), left };
}

/**
 * Which outline day is planned on each date. A day whose places are shut on its date trades dates with another full
 * day when fewer places are shut after the trade: the Belém monuments, shut on Mondays, take another day's date and
 * that day's places take the Monday, each day keeping its area. Of equal trades the nearest date is taken. Days the
 * traveller isn't out all of (arriving, leaving, a day with no sights) keep their places. For each date index, the
 * index of the outline day planned on it.
 */
export function tradedDays(days: OutlineDay[], facts: DayFacts[], params: TripCreationParams, totalDays: number): number[] {
  const order = days.map((_, i) => i);
  const dateOf = (at: number) => addIsoDays(params.startDate, at) ?? params.startDate;
  const full = days.map((_, at) => {
    const window = dayWindow(params, at + 1, totalDays);
    return !!window && window.visits && window.lunch && window.dinner;
  });
  const shut = (day: number, at: number) =>
    days[day].places
      .map((name) => factsFor(facts[day], name))
      .filter((place): place is PlaceFacts => !!place && hoursOnDate(place, params.destination, dateOf(at)) === null).length;
  for (let at = 0; at < order.length; at++) {
    if (!full[at] || shut(order[at], at) === 0) continue;
    let best = -1;
    let bestGain = 0;
    for (let other = 0; other < order.length; other++) {
      if (other === at || !full[other]) continue;
      const gain = shut(order[at], at) + shut(order[other], other) - shut(order[at], other) - shut(order[other], at);
      if (gain > bestGain || (gain === bestGain && gain > 0 && Math.abs(other - at) < Math.abs(best - at))) {
        best = other;
        bestGain = gain;
      }
    }
    if (best >= 0) [order[at], order[best]] = [order[best], order[at]];
  }
  return order;
}

/**
 * Free stretches of two hours or more (outside a rest) take the nearest spare sight that is open then and fits: each
 * stretch between two stops, and the morning before the first one, from where the day starts. An evening spare goes
 * at the end of the stretch before dinner, and what it leaves free before it is filled the same way.
 */
function fillFreeTime(
  slots: Slot[],
  spares: PlaceFacts[],
  taken: string[],
  destination: string,
  date: string,
  window: DayWindow,
  from: Point | null,
  sunset: number | null
): Slot[] {
  const out = [...slots].sort((a, b) => a.start - b.start);
  if (!window.visits) return out;
  const usable = spares.filter((s) => !taken.some((t) => samePlace(t, s.name)));
  const used = new Set<string>();
  // The spare nearest `near` that fits from `free` (leaving `at`) until `next` starts goes in at `index`. True when
  // it was an evening spare, so the stretch now before it is looked at again.
  const fill = (index: number, free: number, at: Point | null, near: Point, next: Slot): boolean => {
    if (window.rest && free < window.rest.until && next.start > window.rest.from) free = Math.max(free, window.rest.until);
    if (next.start - free < 120) return false;
    let pick: { place: PlaceFacts; start: number; d: number } | null = null;
    for (const s of usable) {
      if (used.has(s.name)) continue;
      // An evening spare (a night view, a nightlife street) takes only the stretch before dinner, as late as it fits.
      if (s.evening && next.meal !== "dinner") continue;
      const own = hoursOnDate(s, destination, date);
      if (!own) continue;
      const hours = daylit(s, own, sunset);
      const earliest = up5(Math.max(free + travelMinutes(at, s), hours.open));
      const latest = Math.floor((Math.min(hours.close, next.start - travelMinutes(s, next.place)) - s.minutes) / 5) * 5;
      const start = s.evening ? Math.max(earliest, latest) : earliest;
      const end = start + s.minutes;
      if (end > hours.close || end + travelMinutes(s, next.place) > next.start) continue;
      const d = km(near, s);
      if (!pick || d < pick.d) pick = { place: s, start, d };
    }
    if (!pick) return false;
    out.splice(index, 0, { place: pick.place, start: pick.start, minutes: pick.place.minutes, spare: true });
    used.add(pick.place.name);
    taken.push(pick.place.name);
    return pick.place.evening;
  };
  // The morning: from the day's start, near its first stop (the day's area; the stay may be across town).
  if (out.length > 0 && fill(0, window.start, from, out[0].place, out[0])) fill(0, window.start, from, out[0].place, out[0]);
  for (let i = 0; i < out.length - 1; i++) if (fill(i + 1, out[i].start + out[i].minutes, out[i].place, out[i].place, out[i + 1])) i--;
  return out;
}

// ---- The day the page shows.

const TYPE: Record<PlaceKind, string> = {
  sight: "landmark",
  museum: "museum",
  church: "cultural",
  temple: "cultural",
  park: "park",
  garden: "nature",
  viewpoint: "landmark",
  market: "market",
  neighbourhood: "attraction",
  activity: "activity",
  tour: "activity",
  beach: "nature",
  shopping: "shopping",
  restaurant: "restaurant",
  cafe: "cafe",
};

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** What a stop costs, in the plan's words: free, or the tier the trip's budget asked for. */
function costOf(place: PlaceFacts, params: Pick<TripCreationParams, "budgetTier">): Activity["estimated_cost"] {
  if (place.price <= 0) return { amount: 0, currency: place.currency || "USD", tier: "free" };
  const tier = params.budgetTier === "budget" ? "budget" : params.budgetTier === "premium" ? "expensive" : "moderate";
  return { amount: Math.round(place.price), currency: place.currency || "USD", tier };
}

/** A day of the plan, from its schedule. */
export function itineraryDay(
  outline: OutlineDay,
  date: string,
  scheduled: ScheduledDay,
  params: Pick<TripCreationParams, "budgetTier">
): ItineraryDay {
  return {
    day_number: outline.day_number,
    date,
    theme: outline.theme,
    activities: scheduled.slots.map((slot) => ({
      time_slot: determineTimeSlot(hhmm(slot.start)),
      start_time: hhmm(slot.start),
      duration_minutes: slot.minutes,
      name: slot.place.name,
      type: slot.meal ? (slot.place.kind === "cafe" ? "cafe" : "restaurant") : TYPE[slot.place.kind],
      description: slot.place.description,
      location: outline.area,
      ...(slot.place.address ? { address: slot.place.address } : {}),
      coordinates: { lat: slot.place.lat, lng: slot.place.lng },
      estimated_cost: costOf(slot.place, params),
      tips: slot.place.tip ? [slot.place.tip] : [],
      booking_required: slot.place.booking,
    })),
  };
}
