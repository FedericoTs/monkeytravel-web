/**
 * What a typed place asks the lookups for (./place-point.ts, ./city-points.ts). Travellers type "Roma", "Londres",
 * "Kyoto, Japan" or "Australia"; the curated destinations keep English names and the cities table keeps each city's
 * own, and each lookup took the biggest place spelled exactly as typed. So "Roma" was a town in Lesotho, "Cologne" a
 * village in Lombardy, "Australia" a town in Cuba, "New York" and "Parigi" nothing, and every name typed with its
 * country was never looked up at all.
 *
 * Now a trailing country keeps the place to that country, a name in NAMES asks for the place it means there (the
 * name the lookups know, in its country), and a country's own name is kept to that country, so it is never a town of
 * that name elsewhere.
 */
import { countryCode, foldText } from "./destination-key";

export interface PlaceAsk {
  /** The name to look up first: the one NAMES gives, else the place as typed. */
  name: string;
  /** The place as typed, without its country, for a lookup that keeps it under that name ("Sevilla"). */
  typed: string;
  /** ISO 3166 alpha-2 of the country the place must be in, or null for anywhere. */
  country: string | null;
}

/**
 * The places travellers name in Spanish, Italian, Portuguese or another English spelling: [the name the curated
 * destinations or the cities table know it by, its country, the names it is typed as]. A spelling that differs from
 * the place's own only by its accents ("Cádiz") is here to keep it to its country: the biggest Cadiz is in the
 * Philippines. A city's name that is also a country's ("Granada" is Grenada in Spanish) is here to keep it the city.
 * A name two places share ("Colonia") is asked for only with its country.
 */
export const NAMES: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  ["Abu Dhabi", "AE", ["Abu Dabi"]],
  ["Alexandria", "EG", ["Alejandría"]],
  ["Amman", "JO", ["Amán", "Amã"]],
  ["Amsterdam", "NL", ["Amsterdã", "Amesterdão"]],
  ["Antwerp", "BE", ["Anversa", "Amberes", "Antuérpia", "Antwerpen"]],
  ["Athens", "GR", ["Atenas", "Atene"]],
  ["Bangkok", "TH", ["Bangcoc", "Banguecoque"]],
  ["Barcelona", "ES", ["Barcellona"]],
  ["Basel", "CH", ["Basilea", "Basileia", "Bâle"]],
  ["Beijing", "CN", ["Pekín", "Pechino", "Pequim", "Peking"]],
  ["Beirut", "LB", ["Beirute"]],
  ["Belgrade", "RS", ["Belgrado"]],
  ["Berlin", "DE", ["Berlino", "Berlim"]],
  ["Bern", "CH", ["Berna"]],
  ["Bologna", "IT", ["Bolonia", "Bolonha"]],
  ["Bordeaux", "FR", ["Burdeos"]],
  ["Brugge", "BE", ["Bruges", "Brujas"]],
  ["Brussels", "BE", ["Bruselas", "Bruxelles", "Bruxelas"]],
  ["Bucharest", "RO", ["Bucarest", "Bucareste"]],
  ["Budapest", "HU", ["Budapeste"]],
  ["Cadiz", "ES", ["Cádiz", "Cadice"]],
  ["Cairo", "EG", ["El Cairo", "Il Cairo"]],
  ["Cape Town", "ZA", ["Ciudad del Cabo", "Città del Capo", "Cidade do Cabo"]],
  ["Cappadocia", "TR", ["Capadocia"]],
  ["Colonia del Sacramento", "UY", ["Colonia"]],
  ["Copenhagen", "DK", ["Copenhague", "Copenaghen"]],
  ["Cusco", "PE", ["Cuzco"]],
  ["Da Nang", "VN", ["Danang"]],
  ["Delhi", "IN", ["Nueva Delhi", "Nuova Delhi", "Nova Deli", "Nova Délhi"]],
  ["Dresden", "DE", ["Dresda", "Dresde"]],
  ["Dublin", "IE", ["Dublino"]],
  ["Edinburgh", "GB", ["Edimburgo"]],
  ["Fes", "MA", ["Fez"]],
  ["Florence", "IT", ["Firenze", "Florencia", "Florença"]],
  ["Frankfurt am Main", "DE", ["Frankfurt", "Francoforte", "Fráncfort"]],
  ["Galapagos Islands", "EC", ["Galápagos", "Islas Galápagos", "Isole Galapagos", "Ilhas Galápagos"]],
  ["Geneva", "CH", ["Ginebra", "Ginevra", "Genebra", "Genève"]],
  ["Genoa", "IT", ["Genova"]],
  ["Gent", "BE", ["Ghent", "Gand", "Gante"]],
  ["Granada", "ES", ["Granada", "Grenade"]],
  ["Hamburg", "DE", ["Amburgo", "Hamburgo"]],
  ["Havana", "CU", ["La Habana", "L'Avana", "Habana"]],
  ["Helsinki", "FI", ["Helsínquia"]],
  ["Ho Chi Minh City", "VN", ["Ho Chi Minh", "Saigon", "Ciudad Ho Chi Minh", "Città di Ho Chi Minh", "Cidade de Ho Chi Minh"]],
  ["Istanbul", "TR", ["Estambul", "Istambul"]],
  ["Jakarta", "ID", ["Yakarta", "Jacarta"]],
  ["Jerusalem", "IL", ["Jerusalén", "Gerusalemme", "Jerusalém"]],
  ["Johannesburg", "ZA", ["Johannesburgo", "Joanesburgo"]],
  ["Kathmandu", "NP", ["Katmandú"]],
  ["Kolkata", "IN", ["Calcuta", "Calcutta"]],
  ["Köln", "DE", ["Cologne", "Colonia"]],
  ["Krakow", "PL", ["Cracovia"]],
  ["Kyiv", "UA", ["Kiev"]],
  ["Kyoto", "JP", ["Kioto", "Quioto"]],
  ["Lisbon", "PT", ["Lisboa", "Lisbona"]],
  ["Ljubljana", "SI", ["Liubliana", "Lubiana"]],
  ["London", "GB", ["Londres", "Londra"]],
  ["Luxembourg", "LU", ["Luxemburgo", "Lussemburgo"]],
  ["Luzern", "CH", ["Lucerne", "Lucerna"]],
  ["Lyon", "FR", ["Lione", "Lião"]],
  ["Madrid", "ES", ["Madri"]],
  ["Manila", "PH", ["Manilha"]],
  ["Marrakech", "MA", ["Marrakesh", "Marraquexe"]],
  ["Marseille", "FR", ["Marsiglia", "Marsella", "Marselha"]],
  ["Mauritius", "MU", ["Mauricio", "Isla Mauricio", "Isola di Mauritius", "Ilhas Maurício"]],
  ["Mexico City", "MX", ["Ciudad de México", "CDMX", "Città del Messico", "Cidade do México"]],
  ["Milan", "IT", ["Milano", "Milán", "Milão"]],
  ["Moscow", "RU", ["Moscú", "Mosca", "Moscou", "Moscovo"]],
  ["Mumbai", "IN", ["Bombay"]],
  ["Munich", "DE", ["Múnich", "Monaco di Baviera", "Munique", "München"]],
  ["Muscat", "OM", ["Mascate"]],
  ["Mykonos", "GR", ["Míconos"]],
  ["Naples", "IT", ["Napoli", "Nápoles"]],
  ["New Orleans", "US", ["Nueva Orleans", "Nova Orleans"]],
  ["New York City", "US", ["New York", "Nueva York", "Nova York", "Nova Iorque", "NYC"]],
  ["Nice", "FR", ["Nizza", "Niza"]],
  ["Nuremberg", "DE", ["Norimberga", "Núremberg", "Nuremberga", "Nürnberg"]],
  ["Padua", "IT", ["Padova", "Pádua"]],
  ["Panama City", "PA", ["Ciudad de Panamá", "Città di Panama", "Cidade do Panamá"]],
  ["Paris", "FR", ["Parigi"]],
  ["Philadelphia", "US", ["Filadelfia"]],
  ["Phnom Penh", "KH", ["Nom Pen", "Pnom Pen"]],
  ["Porto", "PT", ["Oporto"]],
  ["Prague", "CZ", ["Praga", "Prag"]],
  ["Quebec City", "CA", ["Ciudad de Quebec", "Città del Québec", "Cidade de Quebec"]],
  ["Reykjavik", "IS", ["Reikiavik", "Reiquiavique"]],
  ["Ródos", "GR", ["Rhodes", "Rodas", "Rodi", "Rodes"]],
  ["Rome", "IT", ["Roma"]],
  ["Saint Petersburg", "RU", ["San Pietroburgo", "San Petersburgo", "São Petersburgo"]],
  ["Salzburg", "AT", ["Salisburgo", "Salzburgo"]],
  ["San Francisco", "US", ["São Francisco"]],
  ["Seoul", "KR", ["Seúl"]],
  ["Seville", "ES", ["Sevilla", "Siviglia", "Sevilha"]],
  ["Seychelles", "SC", ["Seicheles"]],
  ["Shanghai", "CN", ["Xangai"]],
  ["Singapore", "SG", ["Singapur", "Singapura"]],
  ["Split", "HR", ["Spalato"]],
  ["Stockholm", "SE", ["Estocolmo", "Stoccolma"]],
  ["Strasbourg", "FR", ["Strasburgo", "Estrasburgo"]],
  ["Sydney", "AU", ["Sídney"]],
  ["Taipei", "TW", ["Taipé"]],
  ["Tallinn", "EE", ["Tallin"]],
  ["Tangier", "MA", ["Tánger", "Tangeri"]],
  ["Tbilisi", "GE", ["Tiflis"]],
  ["The Hague", "NL", ["L'Aia", "La Haya", "Haia", "Den Haag"]],
  ["Thessaloniki", "GR", ["Salonicco", "Tesalónica", "Tessalônica", "Salónica"]],
  ["Tokyo", "JP", ["Tokio", "Tóquio"]],
  ["Tunis", "TN", ["Tunisi", "Túnis"]],
  ["Turin", "IT", ["Torino", "Turín", "Turim"]],
  ["Valletta", "MT", ["La Valeta", "La Valletta", "Valeta"]],
  ["Varanasi", "IN", ["Benarés"]],
  ["Venice", "IT", ["Venezia", "Venecia", "Veneza"]],
  ["Victoria Falls", "ZW", ["Cataratas Victoria", "Cascate Vittoria", "Cataratas Vitória"]],
  ["Vienna", "AT", ["Viena", "Wien"]],
  ["Vilnius", "LT", ["Vilna"]],
  ["Warsaw", "PL", ["Varsovia", "Varsavia"]],
  ["Washington DC", "US", ["Washington D.C."]],
  ["Xian", "CN", ["Xi'an"]],
  ["Yogyakarta", "ID", ["Jogjakarta", "Jogja"]],
  ["Zaragoza", "ES", ["Saragozza", "Saragoça"]],
  ["Zurich", "CH", ["Zurigo", "Zurique"]],
];

type Place = { name: string; country: string };

let byTyped: Map<string, Place[]> | undefined;

/** The places NAMES says a typed name means, by its folded spelling. */
function placesTypedAs(typed: string): Place[] {
  if (!byTyped) {
    byTyped = new Map();
    for (const [name, country, typedAs] of NAMES) {
      for (const spelling of typedAs) {
        const key = foldText(spelling);
        byTyped.set(key, [...(byTyped.get(key) ?? []), { name, country }]);
      }
    }
  }
  return byTyped.get(foldText(typed)) ?? [];
}

/**
 * What to look up for a typed place, or null when it can't be told: a part after the comma that names no country
 * ("Paris, Texas"), more than a place and its country, or a name two places share with no country to choose
 * between them ("Colonia" is Cologne in Spanish and Italian, and a town in Uruguay).
 */
export function placeAsk(typed: string): PlaceAsk | null {
  const parts = typed.split(",").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return null;
  const [place, last] = parts;
  const country = last === undefined ? null : countryCode(last);
  if (last !== undefined && !country) return null;
  const meant = placesTypedAs(place);
  if (country) return { name: meant.find((p) => p.country === country)?.name ?? place, typed: place, country };
  if (meant.length > 1) return null;
  if (meant.length === 1) return { name: meant[0].name, typed: place, country: meant[0].country };
  return { name: place, typed: place, country: countryCode(place) };
}
