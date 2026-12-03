import type { GettingAround, ItineraryDay } from "@/types";
import { placeOfDay } from "@/lib/trips/destination";

/**
 * Where a day's legs between stops go by public transport instead of by car: the trip page drew every hop over a
 * walk as a drive with a car, and a traveller with no car read the plan as "private transfers" from stop to stop.
 * Cities on this list are ones a visitor gets around by metro, tram, city rail or city buses; anywhere else a hop of
 * a few kilometres is a taxi or a drive, and stays one. A trip by road (every hop between its cities a drive) keeps
 * its drives everywhere.
 */

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[.'’]/g, "").replace(/\s+/g, " ").trim();

const CITIES = [
  // Europe
  "paris", "london", "rome", "roma", "barcelona", "madrid", "berlin", "amsterdam", "lisbon", "lisboa", "prague", "praha",
  "vienna", "wien", "budapest", "istanbul", "munich", "munchen", "muenchen", "milan", "milano", "naples", "napoli",
  "venice", "venezia", "florence", "firenze", "turin", "torino", "genoa", "genova", "bologna", "zurich", "geneva",
  "geneve", "basel", "bern", "brussels", "bruxelles", "brussel", "antwerp", "rotterdam", "the hague", "copenhagen",
  "kobenhavn", "stockholm", "oslo", "helsinki", "dublin", "edinburgh", "glasgow", "manchester", "athens", "athina",
  "warsaw", "warszawa", "krakow", "porto", "seville", "sevilla", "valencia", "bilbao", "lyon", "marseille", "nice",
  "bordeaux", "toulouse", "strasbourg", "hamburg", "frankfurt", "cologne", "koln", "dusseldorf", "stuttgart",
  "nuremberg", "nurnberg", "dresden", "leipzig", "salzburg", "riga", "tallinn", "vilnius", "sofia", "bucharest",
  "moscow", "saint petersburg", "st petersburg",
  // Asia and the Middle East
  "tokyo", "kyoto", "osaka", "yokohama", "nagoya", "kobe", "fukuoka", "sapporo", "hiroshima", "seoul", "busan",
  "taipei", "hong kong", "singapore", "bangkok", "kuala lumpur", "jakarta", "shanghai", "beijing", "guangzhou",
  "shenzhen", "chengdu", "hangzhou", "xian", "delhi", "new delhi", "mumbai", "bengaluru", "bangalore", "kolkata",
  "chennai", "dubai", "doha", "tel aviv", "jerusalem", "tbilisi", "baku",
  // The Americas, Oceania, Africa
  "new york", "new york city", "nyc", "manhattan", "brooklyn", "chicago", "washington", "washington dc",
  "washington, dc", "boston", "san francisco", "philadelphia", "toronto", "montreal", "vancouver", "mexico city",
  "ciudad de mexico", "buenos aires", "santiago", "sao paulo", "rio de janeiro", "medellin", "bogota", "panama city",
  "sydney", "melbourne", "cairo",
];
const TRANSIT_CITIES = new Set(CITIES.map(fold));

/** The listed cities in the United States, where most towns of the listed names (Naples, Rome, Paris) are car places. */
const US_CITIES = new Set(
  ["new york", "new york city", "nyc", "manhattan", "brooklyn", "chicago", "washington", "washington dc", "boston", "san francisco", "philadelphia"].map(fold)
);
const UNITED_STATES = new Set(["united states", "united states of america", "usa", "us", "estados unidos", "stati uniti", "eua"].map(fold));

/** Whether a place ("Paris, France", "Munich", "São Paulo, Brazil") is a city a visitor gets around by public transport. */
export function isTransitCity(place: string | null | undefined): boolean {
  const name = fold(String(place ?? ""));
  if (!name) return false;
  if (TRANSIT_CITIES.has(name)) return true;
  // "Paris, France": the city before the first comma ("Washington, DC" is listed whole).
  const [city, ...rest] = name.split(",").map((part) => part.trim());
  if (!TRANSIT_CITIES.has(city)) return false;
  // "Naples, Florida, United States" is another Naples.
  return !rest.some((part) => UNITED_STATES.has(part)) || US_CITIES.has(city);
}

/** A trip through several cities whose every hop between them is by road: the trip moves by car. */
export function movesByRoad(days: ItineraryDay[]): boolean {
  if (!days.some((d) => d.city?.trim())) return false;
  const rides = days.flatMap((d) => d.activities ?? []).filter((a) => a.transport_mode);
  return rides.length > 0 && rides.every((a) => a.transport_mode === "ground");
}

/**
 * The days whose legs between stops of more than a walk go by public transport: days in a city on the list, of a
 * trip that doesn't move by road. A day of a trip through several cities is in its own city; a one-city trip's days
 * are in the trip's destination. The owner's choice on the trip page (`choice`) wins: every day by public transport,
 * or none.
 */
export function transitDaysOf(days: ItineraryDay[] | undefined, tripDestination: string, choice?: GettingAround | null): number[] {
  if (!days?.length || choice === "car") return [];
  if (choice === "transit") return days.map((d) => d.day_number);
  if (movesByRoad(days)) return [];
  return days.filter((d) => isTransitCity(placeOfDay(d, tripDestination))).map((d) => d.day_number);
}

/**
 * How the page draws the legs across the whole trip, for the switch that changes it: by public transport every day,
 * as drives every day, or null when it differs by day (a trip through cities visitors get around differently).
 */
export function wayShown(days: ItineraryDay[] | undefined, transitDays: number[]): GettingAround | null {
  if (!days?.length) return null;
  if (!transitDays.length) return "car";
  return days.every((d) => transitDays.includes(d.day_number)) ? "transit" : null;
}
