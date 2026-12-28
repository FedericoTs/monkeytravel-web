/**
 * Local Destinations Search API
 *
 * POST /api/destinations/search
 *
 * Searches the local destinations database for travel destinations.
 * Returns results in the same format as Places Autocomplete for seamless integration.
 * Eliminates Google Places API costs for popular destinations.
 *
 * Cost: $0 (local database query)
 */

import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { readJsonBody } from "@/lib/api/json-body";
import { ilikeSearchTerm } from "@/lib/api/postgrest-filter";
import { flagEmoji } from "@/lib/utils/flag-emoji";
import { closeMatches } from "@/lib/destinations/close-matches";
import { logReadError } from "@/lib/supabase/log-read-error";
import { resolvePhotonLang } from "@/lib/places/photon";
import { countryCode } from "@/lib/ai/destination-key";
import { US_STATES, townAndState } from "@/lib/places/us-states";
import { haversineKm } from "@/lib/map/geo";

// Country name to ISO code mapping
const countryToCode: Record<string, string> = {
  "Afghanistan": "AF", "Albania": "AL", "Algeria": "DZ", "Andorra": "AD", "Angola": "AO",
  "Argentina": "AR", "Armenia": "AM", "Australia": "AU", "Austria": "AT", "Azerbaijan": "AZ",
  "Bahamas": "BS", "Bahrain": "BH", "Bangladesh": "BD", "Barbados": "BB", "Belarus": "BY",
  "Belgium": "BE", "Belize": "BZ", "Benin": "BJ", "Bhutan": "BT", "Bolivia": "BO",
  "Bosnia and Herzegovina": "BA", "Botswana": "BW", "Brazil": "BR", "Brunei": "BN", "Bulgaria": "BG",
  "Cambodia": "KH", "Cameroon": "CM", "Canada": "CA", "Cape Verde": "CV", "Chile": "CL",
  "China": "CN", "Colombia": "CO", "Costa Rica": "CR", "Croatia": "HR", "Cuba": "CU",
  "Cyprus": "CY", "Czech Republic": "CZ", "Denmark": "DK", "Dominican Republic": "DO",
  "Ecuador": "EC", "Egypt": "EG", "El Salvador": "SV", "Estonia": "EE", "Ethiopia": "ET",
  "Fiji": "FJ", "Finland": "FI", "France": "FR", "French Polynesia": "PF",
  "Georgia": "GE", "Germany": "DE", "Ghana": "GH", "Greece": "GR", "Guatemala": "GT",
  "Haiti": "HT", "Honduras": "HN", "Hong Kong": "HK", "Hungary": "HU",
  "Iceland": "IS", "India": "IN", "Indonesia": "ID", "Iran": "IR", "Iraq": "IQ",
  "Ireland": "IE", "Israel": "IL", "Italy": "IT", "Jamaica": "JM", "Japan": "JP",
  "Jordan": "JO", "Kazakhstan": "KZ", "Kenya": "KE", "Kuwait": "KW", "Kyrgyzstan": "KG",
  "Laos": "LA", "Latvia": "LV", "Lebanon": "LB", "Lithuania": "LT", "Luxembourg": "LU",
  "Malaysia": "MY", "Maldives": "MV", "Malta": "MT", "Mauritius": "MU", "Mexico": "MX",
  "Moldova": "MD", "Monaco": "MC", "Mongolia": "MN", "Montenegro": "ME", "Morocco": "MA",
  "Myanmar": "MM", "Namibia": "NA", "Nepal": "NP", "Netherlands": "NL", "New Zealand": "NZ",
  "Nicaragua": "NI", "Nigeria": "NG", "North Korea": "KP", "Norway": "NO",
  "Oman": "OM", "Pakistan": "PK", "Panama": "PA", "Paraguay": "PY", "Peru": "PE",
  "Philippines": "PH", "Poland": "PL", "Portugal": "PT", "Puerto Rico": "PR", "Qatar": "QA",
  "Romania": "RO", "Russia": "RU", "Rwanda": "RW", "Saudi Arabia": "SA", "Senegal": "SN",
  "Serbia": "RS", "Seychelles": "SC", "Singapore": "SG", "Slovakia": "SK", "Slovenia": "SI",
  "South Africa": "ZA", "South Korea": "KR", "Spain": "ES", "Sri Lanka": "LK", "Sweden": "SE",
  "Switzerland": "CH", "Syria": "SY", "Taiwan": "TW", "Tajikistan": "TJ", "Tanzania": "TZ",
  "Thailand": "TH", "Tunisia": "TN", "Turkey": "TR", "Turkmenistan": "TM", "Uganda": "UG",
  "Ukraine": "UA", "United Arab Emirates": "AE", "United Kingdom": "GB", "United States": "US",
  "Uruguay": "UY", "Uzbekistan": "UZ", "Vatican City": "VA", "Venezuela": "VE", "Vietnam": "VN",
  "Yemen": "YE", "Zambia": "ZM", "Zimbabwe": "ZW",
};

function getCountryCode(country: string): string | null {
  return countryToCode[country] || null;
}

// Inverse of countryToCode: ISO-2 code -> English country name. Used to render
// the secondaryText for geo_cities rows (which store only the country code).
const codeToCountryName: Record<string, string> = Object.fromEntries(
  Object.entries(countryToCode).map(([name, code]) => [code, name])
);

// Accent fold built from char CODEPOINTS (String.fromCharCode) at module load,
// NOT from literal accented source chars or `.normalize()`/`\p{Diacritic}`.
// Every one of those non-ASCII / Unicode-property forms silently failed to match
// at runtime in this route's Turbopack/Vercel build (accented queries like
// "Málaga" returned 0 → fell through to Photon). Pure-ASCII hex source can't be
// mangled by the bundler. The RPC also unaccents server-side as a backstop.
const ACCENT_FOLD: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  const groups: Array<[number[], string]> = [
    [[0xe1, 0xe0, 0xe2, 0xe3, 0xe4, 0xe5, 0x101], "a"],
    [[0xe9, 0xe8, 0xea, 0xeb, 0x113], "e"],
    [[0xed, 0xec, 0xee, 0xef, 0x12b], "i"],
    [[0xf3, 0xf2, 0xf4, 0xf5, 0xf6, 0xf8], "o"],
    [[0xfa, 0xf9, 0xfb, 0xfc, 0x16b], "u"],
    [[0xf1], "n"],
    [[0xe7], "c"],
    [[0xfd, 0xff], "y"],
  ];
  for (const [codes, r] of groups) {
    for (const c of codes) m[String.fromCharCode(c)] = r;
  }
  return m;
})();

// Lower-case, fold accents (á→a) so the query matches the accent-stripped
// geo_cities.search_text, and strip LIKE wildcards so user input can't inject
// `%`/`_` into the RPC's LIKE pattern.
function normalizeForGeo(input: string): string {
  let out = "";
  for (const ch of input.toLowerCase()) out += ACCENT_FOLD[ch] ?? ch;
  return out
    .replace(/[%_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Common destination aliases and abbreviations
 * These help users find destinations using common shorthand
 */
const DESTINATION_ALIASES: Record<string, string[]> = {
  // US Cities
  "nyc": ["New York City", "New York"],
  "ny": ["New York City", "New York"],
  "la": ["Los Angeles"],
  "sf": ["San Francisco"],
  "vegas": ["Las Vegas"],
  "lv": ["Las Vegas"],
  "dc": ["Washington"],
  "chi": ["Chicago"],
  "nola": ["New Orleans"],
  "atl": ["Atlanta"],
  "philly": ["Philadelphia"],
  "sd": ["San Diego"],

  // International
  "uk": ["London", "United Kingdom"],
  "uae": ["Dubai", "United Arab Emirates"],
  "hk": ["Hong Kong"],
  "sg": ["Singapore"],
  "bkk": ["Bangkok"],
  "cdmx": ["Mexico City"],
  "bcn": ["Barcelona"],
  "ams": ["Amsterdam"],
  "rio": ["Rio de Janeiro"],
  "ba": ["Buenos Aires"],
  "ist": ["Istanbul"],

  // Country shortcuts
  "usa": ["United States", "New York City", "Los Angeles"],
  "japan": ["Tokyo", "Kyoto", "Osaka"],
  "france": ["Paris", "Nice", "Lyon"],
  "italy": ["Rome", "Florence", "Venice", "Milan"],
  "spain": ["Barcelona", "Madrid", "Seville"],
  "thailand": ["Bangkok", "Phuket", "Chiang Mai"],
  "australia": ["Sydney", "Melbourne", "Brisbane"],
  "mexico": ["Mexico City", "Cancun", "Tulum"],

  // Italian endonyms (cities + countries) — Italian users typing
  // "Roma" expect Rome, not Bucharest (whose country "Romania" matched
  // `%roma%` by accident). Same logic for IT-localized country names.
  "roma": ["Rome"],
  "firenze": ["Florence"],
  "venezia": ["Venice"],
  "milano": ["Milan"],
  "napoli": ["Naples"],
  "torino": ["Turin"],
  "genova": ["Genoa"],
  "palermo": ["Palermo"],
  "bologna": ["Bologna"],
  "verona": ["Verona"],
  "atene": ["Athens"],
  "lisbona": ["Lisbon"],
  "londra": ["London"],
  "parigi": ["Paris"],
  "berlino": ["Berlin"],
  "monaco di baviera": ["Munich"],
  "vienna": ["Vienna"],
  "varsavia": ["Warsaw"],
  "praga": ["Prague"],
  "stoccolma": ["Stockholm"],
  "copenaghen": ["Copenhagen"],
  "mosca": ["Moscow"],
  "san pietroburgo": ["Saint Petersburg"],
  "pechino": ["Beijing"],
  "shangai": ["Shanghai"],
  "il cairo": ["Cairo"],
  "marrakech": ["Marrakech"],
  "città del messico": ["Mexico City"],
  "san paolo": ["Sao Paulo"],

  // Spanish endonyms — same logic for /es users.
  "roma es": ["Rome"], // disambiguate from IT (Spanish also uses "Roma" but maps to Rome too)
  "londres": ["London"],
  "parís": ["Paris"],
  "paris es": ["Paris"],
  "berlín": ["Berlin"],
  "viena": ["Vienna"],
  "praga es": ["Prague"],
  "moscú": ["Moscow"],
  "pekín": ["Beijing"],
  "el cairo": ["Cairo"],
  "ciudad de méxico": ["Mexico City"],
  "san pablo": ["Sao Paulo"],
  "florencia": ["Florence"],
  "venecia": ["Venice"],
  "milán": ["Milan"],
  "nápoles": ["Naples"],
  "turín": ["Turin"],
  "génova": ["Genoa"],
  "atenas": ["Athens"],
  "lisboa": ["Lisbon"],
  "varsovia": ["Warsaw"],
  "estocolmo": ["Stockholm"],

  // Names typed in the planner that the city table doesn't know, or knows as a town first.
  "nueva york": ["New York City"],
  "nova york": ["New York City"],
  "nova iorque": ["New York City"],
  "nuova york": ["New York City"],
  "ginebra": ["Geneva"],

  // Countries as people write them that the region names don't include.
  "holanda": ["Netherlands"],
  "olanda": ["Netherlands"],
  "eeuu": ["United States"],
  "ee.uu.": ["United States"],
  "ee. uu.": ["United States"],
  "eua": ["United States"],

  // Nations of the United Kingdom: their own places, not the kingdom's (London first).
  "scotland": ["Edinburgh", "Glasgow"],
  "escocia": ["Edinburgh", "Glasgow"],
  "scozia": ["Edinburgh", "Glasgow"],
  "escócia": ["Edinburgh", "Glasgow"],
  "wales": ["Cardiff"],
  "gales": ["Cardiff"],
  "galles": ["Cardiff"],
  "país de gales": ["Cardiff"],
  "northern ireland": ["Belfast"],
  "irlanda del norte": ["Belfast"],
  "irlanda del nord": ["Belfast"],
  "irlanda do norte": ["Belfast"],

  // Countries with no curated place: the places a trip there is planned for, each looked up in that country by its own
  // name. Armenia names Yerevan alone, so Armenia in Colombia, a destination itself, comes right after it.
  "albania": ["Tirana", "Sarandë", "Berat"],
  "algeria": ["Algiers", "Oran", "Constantine"],
  "andorra": ["Andorra la Vella"],
  "angola": ["Luanda"],
  "armenia": ["Yerevan"],
  "azerbaijan": ["Baku", "Ganja"],
  "bahamas": ["Nassau", "Freeport"],
  "bahrain": ["Manama"],
  "bangladesh": ["Dhaka", "Chattogram", "Sylhet"],
  "barbados": ["Bridgetown"],
  "belarus": ["Minsk", "Brest", "Hrodna"],
  "belize": ["Belize City", "San Ignacio"],
  "benin": ["Cotonou", "Porto-Novo", "Ouidah"],
  "bhutan": ["Thimphu", "Paro", "Punākha"],
  "bosnia and herzegovina": ["Sarajevo", "Mostar", "Banja Luka"],
  "bosnia": ["Sarajevo", "Mostar", "Banja Luka"],
  "botswana": ["Maun", "Kasane", "Gaborone"],
  "brunei": ["Bandar Seri Begawan"],
  "cameroon": ["Douala", "Yaoundé"],
  "cape verde": ["Praia", "Mindelo"],
  "cyprus": ["Paphos", "Limassol", "Larnaca"],
  "dominican republic": ["Punta Cana", "Santo Domingo", "Puerto Plata"],
  "el salvador": ["San Salvador", "Santa Ana"],
  "ethiopia": ["Addis Ababa", "Lalibela", "Gonder"],
  "ghana": ["Accra", "Kumasi", "Cape Coast"],
  "guatemala": ["Antigua Guatemala", "Guatemala City", "Flores"],
  "haiti": ["Port-au-Prince", "Cap-Haïtien"],
  "honduras": ["San Pedro Sula", "Tegucigalpa", "La Ceiba"],
  "iran": ["Tehran", "Isfahan", "Shiraz"],
  "iraq": ["Baghdad", "Erbil"],
  "jamaica": ["Montego Bay", "Negril", "Ocho Rios", "Kingston"],
  "kazakhstan": ["Almaty", "Astana"],
  "kuwait": ["Kuwait City"],
  "kyrgyzstan": ["Bishkek", "Karakol", "Osh"],
  "lebanon": ["Beirut", "Byblos", "Tripoli"],
  "maldives": ["Male"],
  "malta": ["Valletta", "Sliema"],
  "moldova": ["Chisinau"],
  "mongolia": ["Ulan Bator"],
  "montenegro": ["Kotor", "Budva", "Podgorica"],
  "myanmar": ["Yangon", "Mandalay"],
  "namibia": ["Windhoek", "Swakopmund", "Walvis Bay"],
  "nicaragua": ["Granada", "León", "Managua"],
  "nigeria": ["Lagos", "Abuja"],
  "north korea": ["Pyongyang"],
  "pakistan": ["Lahore", "Islamabad", "Karachi"],
  "paraguay": ["Asunción", "Encarnación"],
  "russia": ["Moscow", "Saint Petersburg", "Kazan"],
  "rwanda": ["Kigali", "Musanze", "Gisenyi"],
  "saudi arabia": ["Riyadh", "Jeddah"],
  "senegal": ["Dakar", "Saint-Louis"],
  "slovakia": ["Bratislava", "Košice"],
  "syria": ["Damascus", "Aleppo"],
  "tajikistan": ["Dushanbe"],
  "tunisia": ["Tunis", "Sousse", "Hammamet"],
  "turkmenistan": ["Ashgabat"],
  "uganda": ["Kampala", "Entebbe", "Jinja"],
  "ukraine": ["Kyiv", "Lviv", "Odesa"],
  "uzbekistan": ["Samarkand", "Bukhara", "Tashkent"],
  "venezuela": ["Caracas", "Mérida"],
  "yemen": ["Sanaa", "Aden"],
  "zambia": ["Livingstone", "Lusaka"],
};

// The alias list read the way the city table reads names, so "pekin" finds "pekín" and "napoles" "nápoles". Names that
// fold to the same letters name the same place ("genova", "génova").
const ALIASES_BY_FOLDED_NAME: Record<string, string[]> = Object.fromEntries(
  Object.entries(DESTINATION_ALIASES).map(([name, places]) => [normalizeForGeo(name), places])
);

/**
 * What a name typed names: an alias's places, or for a country's name in one of the site's languages ("Alemania",
 * "Giappone") what its English name names, the places the alias list gives it or the country itself. None otherwise.
 */
function namedPlaces(input: string): string[] {
  const own = ALIASES_BY_FOLDED_NAME[normalizeForGeo(input)];
  if (own) return own;
  const country = codeToCountryName[countryCode(input) ?? ""];
  if (!country) return [];
  return ALIASES_BY_FOLDED_NAME[normalizeForGeo(country)] ?? [country];
}

/** The places a name typed names, in its order and as the city table reads them; none when it names none. */
function aliasedPlaces(input: string): string[] {
  return namedPlaces(input).map(normalizeForGeo);
}

/** Whether a name is a place an alias names: that name, or that name and more ("Washington DC", "Washington, D.C."). */
function isNamed(name: string, place: string): boolean {
  const folded = normalizeForGeo(name);
  return folded === place || (folded.startsWith(place) && /^[\s,.(-]/.test(folded.slice(place.length)));
}

// Country names an alias can give ("uk" names the United Kingdom): no place to look up by name.
const COUNTRY_NAMES = new Set(Object.keys(countryToCode).map(normalizeForGeo));

/**
 * Expand search term with aliases
 */
function expandSearchWithAliases(input: string): string[] {
  const normalized = input.toLowerCase().trim();
  const aliases = namedPlaces(normalized);

  if (aliases.length > 0) {
    // Return ONLY the resolved city names — NOT the raw alias term.
    // Keeping the raw term caused false country matches: "roma" (→ Rome)
    // also matched country.ilike.%roma% → "Romania", so Bucharest surfaced
    // as a suggestion for Italian users typing their own capital. The curated
    // alias IS the intent, so search the mapped cities alone.
    return aliases.map(a => a.toLowerCase());
  }

  return [normalized];
}

export interface LocalDestinationPrediction {
  placeId: string; // "local_" + destination id
  mainText: string;
  secondaryText: string;
  fullText: string;
  countryCode: string | null;
  flag: string;
  types: string[];
  coordinates?: {
    latitude: number;
    longitude: number;
  };
  source: "local"; // Always "local" for this endpoint
}

type CuratedPlace = { id: string; name: string; country: string; latitude: number | null; longitude: number | null };

type GeoCity = {
  id: number;
  name: string;
  ascii_name?: string | null;
  country_code: string;
  /** The state's code for a place in the United States; search_geo_cities doesn't give it (statesOf reads it). */
  admin1?: string | null;
  latitude: number | null;
  longitude: number | null;
  population?: number | null;
};

/**
 * The smallest city from the city table that goes first for having the very name typed. Towns named like a country
 * or a region people type ("Mexico", "Holland", "Cornwall") are smaller than this.
 */
const EXACT_NAME_MIN_POPULATION = 50_000;

const placeKey = (p: { mainText: string; secondaryText?: string }) =>
  `${p.mainText.toLowerCase()}|${(p.secondaryText || "").toLowerCase()}`;

function toPrediction(dest: CuratedPlace): LocalDestinationPrediction {
  const countryCode = getCountryCode(dest.country);
  return {
    placeId: `local_${dest.id}`,
    mainText: dest.name,
    secondaryText: dest.country,
    fullText: `${dest.name}, ${dest.country}`,
    countryCode,
    flag: flagEmoji(countryCode),
    types: ["(cities)"],
    coordinates:
      dest.latitude && dest.longitude
        ? {
            latitude: dest.latitude,
            longitude: dest.longitude,
          }
        : undefined,
    source: "local" as const,
  };
}

/**
 * A city table place as a suggestion. One in the United States names its state ("Jackson, Wyoming, United States"):
 * Jackson is a town in eight states, and the plan is made from this text. The capital's name already says its district.
 */
function geoPrediction(g: GeoCity, state?: string | null): LocalDestinationPrediction {
  const countryName = codeToCountryName[g.country_code] || g.country_code;
  // Only a place in the United States is given a state (statesOf, townsInState).
  const stateName = state && state !== "DC" ? US_STATES[state] : undefined;
  const where = stateName ? `${stateName}, ${countryName}` : countryName;
  return {
    placeId: `geo_${g.id}`,
    mainText: g.name,
    secondaryText: where,
    fullText: `${g.name}, ${where}`,
    countryCode: g.country_code,
    flag: flagEmoji(g.country_code),
    types: ["(cities)"],
    coordinates:
      g.latitude != null && g.longitude != null
        ? { latitude: g.latitude, longitude: g.longitude }
        : undefined,
    source: "local" as const,
  };
}

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * The state of each place in the United States among `rows`, by id, in one read: search_geo_cities doesn't give it.
 * Empty when there is none, or it can't be read: the places are then shown without it, as before.
 */
async function statesOf(supabase: Supabase, rows: GeoCity[]): Promise<Map<number, string>> {
  const ids = rows.filter((g) => g.country_code === "US").map((g) => g.id);
  if (ids.length === 0) return new Map();
  try {
    const { data } = logReadError("destinations search: states", await supabase.from("geo_cities").select("id, admin1").in("id", ids));
    return new Map(((data ?? []) as Array<{ id: number; admin1: string | null }>).flatMap((r) => (r.admin1 ? [[r.id, r.admin1] as const] : [])));
  } catch (e) {
    console.warn("[Destinations Search] states read failed:", e instanceof Error ? e.message : e);
    return new Map();
  }
}

/** A name's letters alone: "Washington, D.C." and "Washington DC" are one name. */
const plainName = (name: string) => normalizeForGeo(name).replace(/[^a-z]/g, "");

/** How far apart two points of one name can be and still be one place: a city and its own suburb's point. */
const SAME_PLACE_KM = 50;

/** One place under two names: in one country, within SAME_PLACE_KM. Without a point for both, nothing says so. */
function isOnePlace(a: LocalDestinationPrediction, b: LocalDestinationPrediction): boolean {
  if (a.countryCode !== b.countryCode || !a.coordinates || !b.coordinates) return false;
  const point = (p: { latitude: number; longitude: number }) => ({ lat: p.latitude, lng: p.longitude });
  return haversineKm(point(a.coordinates), point(b.coordinates)) <= SAME_PLACE_KM;
}

/**
 * The curated place a city table place is, when it is one: a curated place of its letters in its country, within
 * SAME_PLACE_KM of it, or anywhere when either has no point. A curated city is shown as itself, with its own text,
 * when the city table finds it with its state.
 */
function curatedTwin(place: LocalDestinationPrediction, curated: LocalDestinationPrediction[]): LocalDestinationPrediction | undefined {
  const name = plainName(place.mainText);
  return curated.find(
    (c) =>
      c.placeId.startsWith("local_") &&
      c.countryCode === place.countryCode &&
      plainName(c.mainText) === name &&
      (!c.coordinates || !place.coordinates ||
        haversineKm({ lat: c.coordinates.latitude, lng: c.coordinates.longitude }, { lat: place.coordinates.latitude, lng: place.coordinates.longitude }) <= SAME_PLACE_KM)
  );
}

/** A suggestion's country, after its state when it names one. */
const countryOf = (p: LocalDestinationPrediction) => p.secondaryText.split(",").pop()?.trim() ?? "";

/**
 * A town with its state typed after it ("jackson wy", "Portland, ME", "portland maine"): the city table's towns of that
 * name in that state, the one named just that first, then one starting with it, then the rest, biggest first in each.
 * A curated city among them is shown as itself. Empty when there is none, or it can't be read.
 */
async function townsInState(supabase: Supabase, asked: { town: string; state: string }, limit: number): Promise<LocalDestinationPrediction[]> {
  const town = normalizeForGeo(asked.town);
  try {
    const [towns, curated] = await Promise.all([
      supabase
        .from("geo_cities")
        .select("id, name, ascii_name, country_code, admin1, latitude, longitude, population")
        .eq("country_code", "US")
        .eq("admin1", asked.state)
        .like("search_text", `%${town}%`)
        .order("population", { ascending: false })
        .limit(limit),
      supabase
        .from("destinations")
        .select("id, name, country, latitude, longitude")
        .eq("country", "United States")
        .ilike("name", `%${town}%`)
        .limit(limit),
    ]);
    const rank = (g: GeoCity) => {
      const own = [g.name, g.ascii_name ?? ""].map(normalizeForGeo);
      return own.includes(town) ? 0 : own.some((n) => n.startsWith(town)) ? 1 : 2;
    };
    const rows = (logReadError("destinations search: towns in a state", towns).data ?? []) as GeoCity[];
    const curatedPlaces = ((logReadError("destinations search: curated towns", curated).data ?? []) as CuratedPlace[]).map(toPrediction);
    const found: LocalDestinationPrediction[] = [];
    for (const g of [...rows].sort((a, b) => rank(a) - rank(b))) {
      const place = geoPrediction(g, g.admin1);
      const shown = curatedTwin(place, curatedPlaces) ?? place;
      if (!found.some((p) => p.placeId === shown.placeId)) found.push(shown);
    }
    return found;
  } catch (e) {
    console.warn("[Destinations Search] towns in a state failed:", e instanceof Error ? e.message : e);
    return [];
  }
}

/**
 * The biggest city the city table has by a place's own name ("Washington, D.C."), or null. Given a country, the one in
 * that country named just that ("Santo Domingo", not "Santo Domingo Este" there): a bigger namesake elsewhere can come
 * first (Kingston in Jamaica is fifth), so more rows are read.
 */
async function cityNamed(
  supabase: Supabase,
  place: string,
  country: string | null
): Promise<LocalDestinationPrediction | null> {
  try {
    const { data, error } = await supabase.rpc("search_geo_cities", { q: place, lim: country ? 12 : 3 });
    if (error || !Array.isArray(data)) return null;
    const rows = (data as GeoCity[]).filter((g) => !country || g.country_code === country);
    const city = (country && rows.find((g) => normalizeForGeo(g.name) === place)) || rows.find((g) => isNamed(g.name, place));
    return city ? geoPrediction(city, (await statesOf(supabase, [city])).get(city.id)) : null;
  } catch (e) {
    console.warn("[Destinations Search] geo_cities lookup failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const { body, invalidBody } = await readJsonBody(request);
    if (invalidBody) return invalidBody;
    const { input, limit = 8, locale } = body;

    if (!input || input.length < 2) {
      return apiSuccess({ predictions: [], source: "local" });
    }

    const supabase = await createClient();
    const searchTerm = input.toLowerCase().trim();

    // Expand search term with aliases (e.g., "nyc" -> ["nyc", "new york city", "new york"])
    const searchTerms = expandSearchWithAliases(searchTerm);

    // Build OR conditions for all search terms
    const orConditions = searchTerms.map(term => {
      const escapedTerm = ilikeSearchTerm(term);
      return `name.ilike.%${escapedTerm}%,country.ilike.%${escapedTerm}%,city.ilike.%${escapedTerm}%`;
    }).join(",");

    // Use trigram similarity for fuzzy matching
    // This query searches name and country with similarity scoring
    const { data: destinations, error } = await supabase
      .from("destinations")
      .select("id, name, country, city, latitude, longitude, tags, rating")
      .or(orConditions)
      .order("rating", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[Destinations Search] Local destinations search error:", error);
      return errors.internal("Failed to search destinations", "Destinations Search");
    }

    // The places an alias names ("florencia" is Florence), as the city table reads them.
    const aliased = aliasedPlaces(searchTerm);
    // The country typed, if one was ("Chipre" is Cyprus): the places named for it are its own, so "Nicaragua" is Granada
    // there, not the curated Granada in Spain.
    const countryTyped = countryCode(searchTerm);
    const inCountryTyped = (code: string | null) => !countryTyped || code === countryTyped;
    // An alias names what was meant: a curated place found only because its name holds the letters of one it names
    // ("France" names Nice, and Venice holds "nice") is left out.
    const curatedRows = aliased.length
      ? (destinations || []).filter((d) =>
          aliased.some((place) => (isNamed(d.name, place) && inCountryTyped(getCountryCode(d.country))) || normalizeForGeo(d.country) === place)
        )
      : destinations || [];

    // Transform to PlacePrediction format
    const predictions: LocalDestinationPrediction[] = curatedRows.map(toPrediction);

    // Sort by relevance: exact name matches first, then starts-with, then contains
    predictions.sort((a, b) => {
      const aName = a.mainText.toLowerCase();
      const bName = b.mainText.toLowerCase();

      // Exact match
      if (aName === searchTerm && bName !== searchTerm) return -1;
      if (bName === searchTerm && aName !== searchTerm) return 1;

      // Starts with
      const aStarts = aName.startsWith(searchTerm);
      const bStarts = bName.startsWith(searchTerm);
      if (aStarts && !bStarts) return -1;
      if (bStarts && !aStarts) return 1;

      // Country match bonus
      const aCountry = a.secondaryText.toLowerCase();
      const bCountry = b.secondaryText.toLowerCase();
      const aCountryMatch = aCountry.includes(searchTerm);
      const bCountryMatch = bCountry.includes(searchTerm);
      if (aCountryMatch && !bCountryMatch) return 1;
      if (bCountryMatch && !aCountryMatch) return -1;

      return 0;
    });

    // What was typed, as the city table reads it, and whether it has its own place: a curated one whose name starts
    // with it, or (below) a city of some size whose own name does.
    const typedName = normalizeForGeo(searchTerm);
    let placeTyped = predictions.some((p) => normalizeForGeo(p.mainText).startsWith(typedName));
    // City table places found only by another of their names, never by their own.
    const byOtherName = new Set<string>();
    // Each city table place's population, for the place typed by its name below.
    const cityPopulation = new Map<string, number>();
    // GEO_CITIES LAYER — broaden with the population-ranked GeoNames table
    // (~69k cities, task #372). This supersedes Photon as the primary long-tail
    // + native-name + accented-name source: deterministic, population-ranked
    // (Málaga ES 592k outranks Málaga CO), sub-10ms, no third-party dependency.
    // Additive + deduped against the curated `destinations` hits above, so if it
    // returns nothing the flow still falls through to Photon — zero regression.
    if (predictions.length < limit) {
      const nq = normalizeForGeo(searchTerm);
      if (nq.length >= 2) {
        try {
          const { data: geo, error: geoErr } = await supabase.rpc(
            "search_geo_cities",
            { q: nq, lim: limit }
          );
          if (geoErr) {
            console.warn("[Destinations Search] geo_cities RPC error:", geoErr.message);
          } else if (Array.isArray(geo)) {
            const seen = new Set(predictions.map(placeKey));
            const states = await statesOf(supabase, geo as GeoCity[]);
            for (const g of geo as GeoCity[]) {
              if (predictions.length >= limit) break;
              const place = geoPrediction(g, states.get(g.id));
              const key = placeKey(place);
              // A place with its state no longer has a curated city's text: it is that city when it is where it is.
              if (seen.has(key) || curatedTwin(place, predictions)) continue;
              seen.add(key);
              cityPopulation.set(place.placeId, g.population ?? 0);
              const own = [g.name, g.ascii_name ?? ""].map(normalizeForGeo);
              if (!own.some((n) => n.includes(nq))) byOtherName.add(place.placeId);
              else if ((g.population ?? 0) >= EXACT_NAME_MIN_POPULATION && own.some((n) => n.startsWith(nq))) placeTyped = true;
              predictions.push(place);
            }
          }
        } catch (e) {
          console.warn(
            "[Destinations Search] geo_cities query failed:",
            e instanceof Error ? e.message : e
          );
        }
      }
    }

    // A place the city table found only by another of its names is left out when what was typed has its own place:
    // "Tokyo" offered Koror in Palau (once "Little Tokyo"), "Rome" Lomé, "Venice" Dayton, "New York" Buffalo and
    // Albany. A former or local name still finds its city when nothing goes by it ("Saigon", "Praha").
    if (placeTyped && byOtherName.size > 0) {
      predictions.splice(0, predictions.length, ...predictions.filter((p) => !byOtherName.has(p.placeId)));
    }

    // A place named exactly what was typed goes first: "Nice" is Nice, not Venice, which only contains the letters,
    // and "Bath" is Bath, not the bigger Bathinda. Enter takes the first row, so it must be the place typed. A city
    // from the city table has to be a city of some size to go first, so a country typed as the destination ("Mexico")
    // keeps its curated places ahead of a town of that name. The rest keep their order.
    const namedAsTyped = (p: LocalDestinationPrediction) =>
      normalizeForGeo(p.mainText) === typedName &&
      (!p.placeId.startsWith("geo_") || (cityPopulation.get(p.placeId) ?? 0) >= EXACT_NAME_MIN_POPULATION);
    const asTyped = predictions.filter(namedAsTyped);
    if (asTyped.length > 0) {
      predictions.splice(0, predictions.length, ...asTyped, ...predictions.filter((p) => !namedAsTyped(p)));
    }

    // A misspelling of a curated place ("KUALUMPUR", "Tailand"), when nothing
    // curated matched and nothing has the very name typed. It goes first: the
    // list is short, and it's what people mean more often than a small town with
    // similar letters.
    const nothingCurated = !destinations?.length;
    const namedExactly = predictions.some((p) => normalizeForGeo(p.mainText) === normalizeForGeo(searchTerm));
    if (aliased.length === 0 && nothingCurated && !namedExactly && searchTerm.length >= 5) {
      const { data: curated } = logReadError(
        "destinations search: curated list",
        await supabase
          .from("destinations")
          .select("id, name, country, latitude, longitude")
          .order("rating", { ascending: false })
      );
      const close = closeMatches(searchTerm, (curated ?? []) as CuratedPlace[], normalizeForGeo).map(toPrediction);
      const kept = new Set(close.map(placeKey));
      const others = predictions.filter((p) => !kept.has(placeKey(p)) && !curatedTwin(p, close));
      predictions.splice(0, predictions.length, ...close, ...others);
      predictions.length = Math.min(predictions.length, limit);
    }

    // A place an alias names goes first, in the alias's order: "Florencia" is Florence before Florencia in Colombia, and
    // "Genova" Genoa before Génova there. One that neither search found is looked up by its own name: "Mosca" found
    // towns that start with it before Moscow, and nothing curated is called Nice or Lyon.
    if (aliased.length > 0) {
      const namedHere = (p: LocalDestinationPrediction, place: string) => isNamed(p.mainText, place) && inCountryTyped(p.countryCode);
      const missing = aliased.filter((place) => !COUNTRY_NAMES.has(place) && !predictions.some((p) => namedHere(p, place)));
      const seen = new Set(predictions.map(placeKey));
      for (const found of await Promise.all(missing.map((place) => cityNamed(supabase, place, countryTyped)))) {
        if (found && !seen.has(placeKey(found))) {
          seen.add(placeKey(found));
          predictions.push(found);
        }
      }
      // The places it names by their names, then the rest of a country it names: "usa" is New York City and Los Angeles,
      // then the United States' other places; "Grecia" Greece's places, then Greece in New York.
      const first = new Set([
        ...aliased.filter((place) => !COUNTRY_NAMES.has(place)).flatMap((place) => predictions.filter((p) => namedHere(p, place))),
        ...aliased.filter((place) => COUNTRY_NAMES.has(place)).flatMap((place) => predictions.filter((p) => normalizeForGeo(countryOf(p)) === place)),
      ]);
      // What it names was found, so a place found only by another of its names is left out, as beside a place typed by
      // its own name: "Malta" would list towns in Scotland after Valletta.
      const rest = predictions.filter((p) => !first.has(p) && !(first.size > 0 && byOtherName.has(p.placeId)));
      predictions.splice(0, predictions.length, ...first, ...rest);
      if (predictions.length > limit) predictions.length = limit;
    }

    // A town with its state typed after it ("jackson wy", "Portland, ME", "portland maine") finds nothing above, as the
    // whole text is no place's name: the town is looked up in that state. Only then, so what is found today stays.
    if (predictions.length === 0) {
      const asked = townAndState(input);
      const inState = asked ? await townsInState(supabase, asked, limit) : [];
      if (inState.length > 0) return apiSuccess({ predictions: inState, source: "local", hasMore: false });
    }

    // Every place found goes by another name than the one typed ("Vietri" found Việt Trì alone, by its letters): the
    // open map is asked too, for towns whose own name starts with it (Vietri sul Mare). They come after what was found,
    // which may be the place meant ("Saigon" is Ho Chi Minh City).
    const allByOtherName = predictions.length > 0 && predictions.every((p) => byOtherName.has(p.placeId));
    if (allByOtherName && aliased.length === 0 && typedName.length >= 4 && predictions.length < limit) {
      const lang = resolvePhotonLang(locale, request.headers.get("accept-language"));
      // What was found is an answer already: a slow or failing map adds nothing.
      const more = await fetchPhotonSuggestions(searchTerm, limit, lang).catch(() => []);
      const named = more.filter((p) => normalizeForGeo(p.mainText).startsWith(typedName) && !predictions.some((q) => isOnePlace(p, q)));
      predictions.push(...named.slice(0, limit - predictions.length));
    }

    // FALLBACK PATH — when both the curated DB and geo_cities have nothing,
    // hit Photon (OSM-backed, free, no-auth, fast) so users typing
    // less popular cities, towns, or villages still get real
    // suggestions instead of the "no results" panel. Without this,
    // the 190-city local table caps autocomplete coverage and the
    // wizard's #1 input feels broken for anything off the beaten
    // path. Photon is Komoot's public geocoder; we limit ourselves to
    // city/town/village/island place-types and an 800ms hard timeout
    // so a slow upstream never blocks the autocomplete render.
    if (predictions.length === 0 && searchTerm.length >= 3) {
      try {
        const photonLang = resolvePhotonLang(
          locale,
          request.headers.get("accept-language")
        );
        const photon = await fetchPhotonSuggestions(searchTerm, limit, photonLang);
        if (photon.length > 0) {
          return apiSuccess({
            predictions: photon,
            source: "photon",
            hasMore: false,
          });
        }
      } catch (err) {
        // Non-fatal — fall through to empty result + the wizard's
        // "Continue with <typed>" manual-prediction CTA still works.
        console.warn(
          "[Destinations Search] Photon fallback failed:",
          err instanceof Error ? err.message : err
        );
      }
    }

    return apiSuccess({
      predictions,
      source: "local",
      hasMore: (destinations?.length || 0) >= limit,
    });
  } catch (error) {
    console.error("[Destinations Search] Local destinations search error:", error);
    return errors.internal("Internal server error", "Destinations Search");
  }
}

// ----- Photon (OSM) fallback ------------------------------------------------
//
// Why Photon and not Google Places Autocomplete:
//   1. Zero cost. Google session-based autocomplete is ~$2.83/1K sessions,
//      and we just spent the night cutting Google Places spend.
//   2. No API key, no per-host rate limit documented. Komoot uses it
//      themselves at scale.
//   3. OSM coverage is excellent for cities/towns; we don't need Google's
//      POI tail because the wizard only takes city-level destinations.
//   4. Sub-300ms response globally from photon.komoot.io.
//
// Plan B (future): seed a server-side cities5000 table from GeoNames CC-BY
// and put it BEFORE this Photon call. Removes the third-party dependency
// and makes the long-tail lookup deterministic + sub-10ms. See task #372.

interface PhotonFeature {
  geometry?: { type?: string; coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    country?: string;
    countrycode?: string;
    state?: string;
  };
}
interface PhotonResponse {
  features?: PhotonFeature[];
}

const PHOTON_TIMEOUT_MS = 800;
const PHOTON_PLACE_TYPES = new Set(["city", "town", "village", "island"]);

async function fetchPhotonSuggestions(
  query: string,
  limit: number,
  lang: string
): Promise<LocalDestinationPrediction[]> {
  // Photon API: https://github.com/komoot/photon
  //   GET /api/?q=<query>&limit=<n>&lang=<default|de|en|fr>
  //
  // We DON'T pre-filter by osm_tag in the request because Photon's
  // tag filter is too restrictive (drops some valid city hits). Filter
  // client-side on the response instead.
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(Math.max(limit, 8)));
  url.searchParams.set("lang", lang);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PHOTON_TIMEOUT_MS);
  let json: PhotonResponse;
  try {
    const res = await fetch(url.toString(), {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    json = (await res.json()) as PhotonResponse;
  } finally {
    clearTimeout(timer);
  }

  const features = json.features ?? [];
  const predictions: LocalDestinationPrediction[] = [];
  const seen = new Set<string>();

  for (const feat of features) {
    const p = feat.properties ?? {};
    if (!p.name || !p.country) continue;
    // Restrict to settlement-type results. Drops countries, mountains,
    // POIs, and the long tail of non-destination matches.
    if (p.osm_key !== "place" || !p.osm_value || !PHOTON_PLACE_TYPES.has(p.osm_value)) {
      continue;
    }

    const cc = (p.countrycode ?? "").toUpperCase() || null;
    // A place in the United States names its state, as the city table's do (geoPrediction).
    const where = cc === "US" && p.state ? `${p.state}, ${p.country}` : p.country;

    // Dedup by (name, where) — Photon can return the same city
    // multiple times (admin region vs. populated place node).
    const dedupKey = `${p.name.toLowerCase()}|${where.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const coords = feat.geometry?.coordinates;
    const longitude = Array.isArray(coords) ? coords[0] : undefined;
    const latitude = Array.isArray(coords) ? coords[1] : undefined;

    predictions.push({
      placeId: `photon_${p.osm_type ?? "X"}${p.osm_id ?? Math.random().toString(36).slice(2)}`,
      mainText: p.name,
      secondaryText: where,
      fullText: `${p.name}, ${where}`,
      countryCode: cc,
      flag: flagEmoji(cc),
      types: ["(cities)"],
      coordinates:
        typeof latitude === "number" && typeof longitude === "number"
          ? { latitude, longitude }
          : undefined,
      // Keep source: 'local' so the existing client union type doesn't
      // need to grow tonight. The server-side response field below
      // says 'photon' for telemetry / debugging.
      source: "local",
    });

    if (predictions.length >= limit) break;
  }

  return predictions;
}
