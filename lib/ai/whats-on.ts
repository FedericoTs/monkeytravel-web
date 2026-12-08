/**
 * What is on where and when a trip is, as lines for the plan prompt: what a
 * traveller would be sorry to miss and a plan doesn't think of unasked. Told
 * only the season, a December plan for Prague or Munich could leave out the
 * Christmas markets.
 */
import "server-only";
import tzlookup from "tz-lookup";
import { haversineKm } from "@/lib/map/geo";

type Point = { lat: number; lng: number };
/** [month, day], 1-based. */
type MonthDay = readonly [number, number];

interface Happening {
  /** First day, inclusive. */
  from: MonthDay;
  /** Last day, inclusive; earlier in the year than `from` when it runs into the next one. */
  to: MonthDay;
  where: (p: Point) => boolean;
  line: string;
  /** Only in these years: a line that names one year's dates. */
  years?: readonly number[];
}

/** Within `km` of a place. */
const near = (lat: number, lng: number, km: number) => (p: Point) => haversineKm(p, { lat, lng }) <= km;

/** A month-day moved by whole days (a year without 29 February: these windows are in spring). */
function shift([month, day]: MonthDay, days: number): MonthDay {
  const d = new Date(Date.UTC(2027, month - 1, day + days));
  return [d.getUTCMonth() + 1, d.getUTCDate()];
}

/**
 * A city's cherry blossom, on from two weeks before the average first flowers
 * (recent springs have run early) to ten days after full bloom, with the
 * averages our blossom guide checked (Korea Meteorological Administration).
 * Only Korea: plans for Japan and Washington DC in the season already visit
 * their blossom, while Seoul's could leave it out.
 */
function blossom(where: (p: Point) => boolean, first: MonthDay, full: MonthDay, line: string, years?: readonly number[]): Happening {
  return { from: shift(first, -14), to: shift(full, 10), where, line, ...(years ? { years } : {}) };
}

const BLOSSOM: readonly Happening[] = [
  blossom(
    near(37.5665, 126.978, 40),
    [4, 8],
    [4, 10],
    "Cherry blossom season in Seoul: in an average year the trees first flower on 8 April and are in full bloom on 10 April (Korea Meteorological Administration), but recent springs ran earlier (29 March in 2026, 4 April in 2025). Plan one blossom stop, such as Yeouido's Yunjung-ro or Seokchon Lake, on a day nearest full bloom, and don't promise blossom before the first flowers.",
    [2027]
  ),
  blossom(
    near(35.1796, 129.0756, 45),
    [3, 28],
    [3, 31],
    "Cherry blossom season on Korea's south coast: Busan's trees first flower on 28 March in an average year (Korea Meteorological Administration), and the Jinhae Gunhangje festival in nearby Changwon fills the last days of March and the first of April (27 March to 5 April in 2026; 2027's dates not yet announced). Plan one blossom stop on a day near those dates, and don't promise blossom before the first flowers.",
    [2027]
  ),
  blossom(
    near(35.8562, 129.2247, 30),
    [3, 29],
    [4, 1],
    "Cherry blossom season in Gyeongju: nearby Daegu's trees first flower on 29 March in an average year (Korea Meteorological Administration), and in 2026 the Daereungwon stone-wall road was closed to traffic and lit in the evening for its festival from 3 to 5 April. Plan one blossom stop on a day near those dates, and don't promise blossom before the first flowers.",
    [2027]
  ),
];

/** European zones where Christmas markets aren't the custom. */
const NOT_THE_CUSTOM = new Set([
  "Europe/Istanbul",
  "Europe/Moscow",
  "Europe/Kaliningrad",
  "Europe/Samara",
  "Europe/Volgograd",
  "Europe/Kirov",
  "Europe/Astrakhan",
  "Europe/Saratov",
  "Europe/Ulyanovsk",
  "Europe/Simferopol",
  "Europe/Minsk",
]);

function zoneOf(p: Point): string | null {
  try {
    return tzlookup(p.lat, p.lng);
  } catch {
    return null;
  }
}

/**
 * Europe, where Christmas markets are the custom, by the place's time zone: it
 * puts Tunis and Tangier in Africa and Izmir in Turkey, where a box of
 * coordinates around Europe takes them in.
 */
function inEurope(p: Point): boolean {
  const zone = zoneOf(p);
  return zone !== null && zone.startsWith("Europe/") && !NOT_THE_CUSTOM.has(zone);
}

/**
 * A city's carnival in 2027, on the days its organisers publish or carnival's
 * calendar sets, as our carnival guide checked them at the source
 * (content/blog/carnival-around-the-world.md). Carnival moves every year and
 * the season's holidays leave moving feasts out, so a plan for Rio on carnival
 * weekend was told nothing about it.
 */
function carnival(where: (p: Point) => boolean, from: MonthDay, to: MonthDay, city: string, days: string): Happening {
  return {
    from,
    to,
    where,
    years: [2027],
    line: `It is carnival in ${city}: ${days}. Put the celebration on the plan as stops of type 'event' on their own days and at the times they happen (a parade, a street party, an evening show), each called what this line calls it, in time order among that day's stops: on a night with an evening parade, dinner comes before it, and its tips say to book ahead, as dinner is busy those nights. Keep the other stops of those days close by, since the streets around a parade close and fill.`,
  };
}

const CARNIVALS: readonly Happening[] = [
  carnival(
    near(-22.9068, -43.1729, 40),
    [2, 5],
    [2, 9],
    "Rio de Janeiro",
    "at the Sambadrome the Série Ouro samba schools parade on the nights of Friday 5 and Saturday 6 February 2027 and the twelve schools of the Special Group, four a night, on Sunday 7, Monday 8 and Tuesday 9 (tickets ahead; the Champions' Parade is not one of these nights but the Saturday after, the 13th), while the free street blocos fill the city by day"
  ),
  carnival(
    near(-22.9068, -43.1729, 40),
    [2, 13],
    [2, 13],
    "Rio de Janeiro",
    "the top six samba schools return to the Sambadrome for the Champions' Parade on the night of Saturday 13 February 2027 (tickets ahead)"
  ),
  carnival(
    near(-12.9777, -38.5016, 40),
    [2, 4],
    [2, 10],
    "Salvador",
    "from Thursday 4 to Tuesday 9 February 2027 the crowds follow trios elétricos (sound trucks) along the free Barra–Ondina and Campo Grande circuits and through Pelourinho, and the closing Arrastão is on Ash Wednesday, the 10th"
  ),
  carnival(
    near(-8.0476, -34.877, 30),
    [2, 6],
    [2, 9],
    "Recife and Olinda",
    "the Galo da Madrugada sets off from the Forte das Cinco Pontas in Recife at 09:00 on Saturday 6 February 2027, and in Olinda frevo, maracatu, blocos and giant puppets climb the hills of the historic centre to Tuesday 9"
  ),
  carnival(
    near(10.6549, -61.5019, 30),
    [2, 7],
    [2, 9],
    "Port of Spain",
    "at the times they ran in 2026, the Dimanche Gras show is at the Queen's Park Savannah at 19:00 on Sunday 7 February 2027, J'Ouvert fills the streets with paint and mud from 04:00 on Monday 8, and the bands parade from central Port of Spain to the Savannah from 11:00 on Monday 8 and 08:00 on Tuesday 9"
  ),
  carnival(
    near(10.9685, -74.7813, 25),
    [2, 4],
    [2, 9],
    "Barranquilla",
    "Baila la Calle turns Carrera 50 into an open-air dance floor from Thursday 4 to Sunday 7 February 2027, the Batalla de Flores opens carnival on Saturday 6, the Gran Parada de Tradición follows on Sunday 7 and the Gran Parada de Comparsas on Monday 8, and it ends on Tuesday 9"
  ),
  carnival(
    near(-17.9647, -67.106, 20),
    [2, 6],
    [2, 7],
    "Oruro",
    "its Entrada, some 20 hours of dancers on a 4 km route, is expected on Saturday 6 and Sunday 7 February 2027, carnival's usual days, but the programme isn't out, so its stop's tips say to confirm the day"
  ),
  carnival(
    near(29.9511, -90.0715, 30),
    [2, 4],
    [2, 9],
    "New Orleans",
    "the big parades are Muses on Thursday 4 February 2027, Endymion on Saturday 6, Bacchus on Sunday 7, Orpheus on Monday 8, and Zulu and Rex on Mardi Gras itself, Tuesday 9, with routes and start times set nearer the day"
  ),
  carnival(
    near(45.4408, 12.3155, 25),
    [1, 23],
    [2, 9],
    "Venice",
    "from Saturday 23 January to Martedì Grasso, Tuesday 9 February 2027, fullest at the weekends and on the last days, Friday 5 to Tuesday 9 February, when masks and costumes fill Piazza San Marco and the squares; we don't have the 2027 programme, so plan time among the masks rather than a named show or ball"
  ),
  carnival(
    near(43.8657, 10.2513, 15),
    [1, 30],
    [2, 20],
    "Viareggio",
    "the giant papier-mâché floats parade along the seafront on Saturday 30 January, Thursday 4 February (Giovedì Grasso), Sunday 7, Tuesday 9 (Martedì Grasso), Sunday 14 and Saturday 20 February 2027 (tickets for the route), and on weekend nights its neighbourhoods hold street parties"
  ),
  carnival(
    near(45.4667, 7.8761, 15),
    [2, 4],
    [2, 10],
    "Ivrea",
    "the General takes power at 14:00 on Thursday 4 February 2027, the Battle of the Oranges is fought in five squares of the old town on Sunday 7, Monday 8 and Tuesday 9, and it ends with polenta and cod in Piazza Lamarmora at 11:00 on Ash Wednesday, the 10th; entry to the town is paid on the Sunday, and the red cap sold in town keeps you from being a target"
  ),
  carnival(
    near(43.7102, 7.262, 15),
    [2, 13],
    [2, 27],
    "Nice",
    "the illuminated evening parades (corsos) are on Saturday 13 February 2027 and at 20:30 on Tuesday 16, Saturday 20, Tuesday 23 and Saturday 27, when the carnival king is burned on the Promenade des Anglais at 22:45; the flower battles are at 14:30 on Wednesday 17, Saturday 20, Wednesday 24 and Saturday 27 (seats in the stands need tickets)"
  ),
  carnival(
    near(28.4636, -16.2518, 45),
    [2, 17],
    [2, 28],
    "Santa Cruz de Tenerife",
    "the Queen election gala is at 21:30 on Wednesday 17 February 2027 (tickets sell out fast), the opening cabalgata at 19:30 on Friday 19, Carnaval de Día on Sunday 21 and Saturday 27, the Coso Apoteósico parade at 16:00 on Tuesday 23, and the closing fireworks at 20:00 on Sunday 28; the parades and street parties are free"
  ),
  carnival(
    near(36.5271, -6.2886, 15),
    [2, 4],
    [2, 14],
    "Cádiz",
    "from Thursday 4 to Sunday 14 February 2027, with the final of its contest of satirical song groups on Friday 5 at the Gran Teatro Falla (tickets), after which the streets fill with homemade costumes and singing"
  ),
  carnival(
    near(50.9375, 6.9603, 20),
    [2, 4],
    [2, 9],
    "Cologne",
    "the street carnival opens at 11:11 on Weiberfastnacht, Thursday 4 February 2027, the Rosenmontag parade sets off from Chlodwigplatz at about 10:00 on Monday 8 and takes some three and a half hours to cross the centre, and the carnival ends on Tuesday 9"
  ),
  carnival(
    near(50.4114, 4.1655, 15),
    [2, 7],
    [2, 9],
    "Binche",
    "it runs from Sunday 7 to Mardi Gras, Tuesday 9 February 2027, when the Gilles gather on the Grand-Place from 08:30, the great parade leaves at 15:00, an evening parade by Bengal light follows at about 20:00 and fireworks close the night at about 21:30"
  ),
  carnival(
    near(47.5596, 7.5886, 15),
    [2, 14],
    [2, 17],
    "Basel",
    "the Fasnacht's 72 hours open with the Morgestraich at 04:00 on Monday 15 February 2027, when the old town's lights go out and the cliques march in with lanterns, piccolos and drums, and end at 04:00 on Thursday 18; the cortège crosses the centre on the Monday and Wednesday afternoons, the Guggen brass bands play on the Tuesday evening, and spectators wear the Fasnacht badge, not a costume"
  ),
];

/**
 * Vietnam, which its time zone alone doesn't find. The zone data puts the
 * north (Hanoi, Ha Long, Sa Pa: north of the 17th parallel) in Asia/Bangkok,
 * where Thailand ends before 102°E north of 19.5°N and before 105°E north of
 * 17°N, and puts Phú Quốc, south of Cambodia's coast, in Asia/Phnom_Penh. Drawn
 * coarsely along the borders, it also puts a few towns next to them in Laos or
 * Cambodia: those are named.
 */
const VIETNAMESE_BORDER_TOWNS = [
  near(21.3856, 103.0169, 12), // Điện Biên Phủ
  near(16.6216, 106.7307, 8), // Khe Sanh
  near(11.31, 106.0983, 12), // Tây Ninh
  near(10.3833, 104.4875, 6), // Hà Tiên
];

function inVietnam(p: Point, zone: string): boolean {
  if (zone === "Asia/Ho_Chi_Minh") return true;
  if (zone === "Asia/Bangkok" && ((p.lat >= 19.5 && p.lng >= 102) || (p.lat >= 17 && p.lng >= 105))) return true;
  if (zone === "Asia/Phnom_Penh" && p.lat < 10.47 && p.lng > 103.7 && p.lng < 104.1) return true;
  return VIETNAMESE_BORDER_TOWNS.some((town) => town(p));
}

/** Where Lunar New Year shuts much of the place for days: China, Hong Kong, Macau, Taiwan, Singapore, Malaysia, Vietnam. */
const LUNAR_NEW_YEAR_ZONES = new Set([
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Macau",
  "Asia/Taipei",
  "Asia/Singapore",
  "Asia/Kuala_Lumpur",
  "Asia/Kuching",
]);

function celebratesLunarNewYear(p: Point): boolean {
  const zone = zoneOf(p);
  return zone !== null && (LUNAR_NEW_YEAR_ZONES.has(zone) || inVietnam(p, zone));
}

/**
 * Lunar New Year 2027, from the day before its eve to the fourth day, on the
 * dates our Lunar New Year guide checked at the source
 * (content/blog/lunar-new-year-where-to-celebrate.md). Korea keeps it a day
 * later (SEOLLAL). Told only the season, a plan had neither the celebration nor
 * the days the place shuts.
 */
const LUNAR_NEW_YEAR: Happening = {
  from: [2, 4],
  to: [2, 9],
  years: [2027],
  where: celebratesLunarNewYear,
  line:
    "Lunar New Year: the eve is Friday 5 February 2027 and New Year's Day is Saturday 6 February (Tết in Vietnam, the Spring Festival in China). Put the celebration on the plan as stops of type 'event' at their times. The eve is a family evening: plan dinner, then the New Year flower market or a temple's midnight crowd where the city has them. Temple fairs, lion dances, parades and fireworks are from New Year's Day, where the city has them. From the eve to about the third day many family-run restaurants, shops and some museums close while temples and the main sights fill with families: give the meals of those days to places that stay open (hotel restaurants, malls, big chains), with a tip to check the day before. Trains, buses and flights between cities sell out over the whole holiday week (in China, Taiwan and Vietnam it starts before the eve), so plan no ride between cities on those days unless the trip already has one.",
};

const SEOLLAL: Happening = {
  from: [2, 5],
  to: [2, 9],
  years: [2027],
  where: (p) => zoneOf(p) === "Asia/Seoul",
  line:
    "Seollal, the Korean Lunar New Year, is Sunday 7 February 2027, and 6 to 9 February are public holidays: many restaurants and shops close on the 7th and some on the days around it, some museums close on Seollal itself, and trains and buses between cities sell out. The main palaces and sights mostly stay open, some with traditional games and performances: put one on the plan, give the meals of the 7th to places that stay open (hotel restaurants, malls, chains) with a tip to check ahead, and plan no ride between cities on those days.",
};

/** A city's own Lunar New Year events with set 2027 dates, from the same guide, including cities far from Asia. */
const LUNAR_NEW_YEAR_EVENTS: readonly Happening[] = [
  {
    from: [2, 5],
    to: [2, 8],
    years: [2027],
    where: (p) => zoneOf(p) === "Asia/Hong_Kong",
    line: "In Hong Kong, the Lunar New Year race day is a day meeting at Sha Tin on Monday 8 February 2027. In 2026 the night parade left the Cultural Centre in Tsim Sha Tsui at 20:00 on the first night, fireworks lit up Victoria Harbour from 20:00 on the second, and the New Year fairs, Victoria Park's among them, ran until 07:00 on New Year's Day. The 2027 parade and fireworks dates aren't announced: a stop for either on 2026's night has a tip to check the date.",
  },
  {
    from: [2, 19],
    to: [2, 20],
    years: [2027],
    where: (p) => zoneOf(p) === "Asia/Singapore",
    line: "Chingay, Singapore's Lunar New Year street parade, is on 19 and 20 February 2027, with seats by ticket: put it on the plan as a stop of type 'event' on one of those evenings.",
  },
  {
    from: [2, 6],
    to: [2, 7],
    years: [2027],
    where: near(51.5115, -0.131, 25),
    line: "Lunar New Year in London: Chinatown's celebration is on Sunday 7 February 2027. In 2026 its parade set off at 10:00 from near Trafalgar Square into Chinatown and a stage in the square ran from 12:00 to 18:00 with dragon and lion dances and food stalls, and lion dances toured Chinatown on the Saturday. Put it on the plan as a stop of type 'event' on the Sunday, with a tip to arrive early, as the square fills fast, and book a Chinatown table ahead.",
  },
  {
    from: [2, 6],
    to: [2, 6],
    years: [2027],
    where: near(40.7158, -73.997, 30),
    line: "Lunar New Year in New York: Chinatown's Firecracker Ceremony and Cultural Festival is on Saturday 6 February 2027, New Year's Day, from 11:00 to 15:30 at Sara D. Roosevelt Park at Grand Street. Put it on the plan as a stop of type 'event', with a tip to arrive early for the 11:00 firecrackers.",
  },
  {
    from: [2, 21],
    to: [2, 21],
    years: [2027],
    where: near(40.7158, -73.997, 30),
    line: "Lunar New Year in New York: Chinatown's Lunar New Year Parade and Festival is on Sunday 21 February 2027 at 13:00. Put it on the plan as a stop of type 'event'.",
  },
  {
    from: [2, 20],
    to: [2, 20],
    years: [2027],
    where: near(37.7941, -122.4078, 30),
    line: "Lunar New Year in San Francisco: the illuminated night parade steps off at 17:15 on Saturday 20 February 2027 from Second and Market Streets, loops around Union Square and ends at Kearny Street and Columbus Avenue, about two and a half hours later. Put it on the plan as a stop of type 'event' in time order with that day's dinner; standing behind the barricades is free, and streets start closing around 15:00, so the way in is public transport.",
  },
  {
    from: [2, 6],
    to: [2, 20],
    years: [2027],
    where: near(-33.8688, 151.2093, 30),
    line: "Lunar New Year in Sydney: the City of Sydney's Lunar Festival runs from 6 to 20 February 2027 around Darling Harbour, Darling Square and the Chinese Garden of Friendship, where 2026's had lanterns, tea ceremonies and, on its last weekend, dragon boat racing on Cockle Bay. The 2027 programme isn't out, so plan an evening there rather than a named show.",
  },
];

/**
 * New Year's Eve, wherever the trip is. Told the date is a holiday, a plan still ends it at dinner and leaves out the
 * midnight the city is known for. As an "event" stop it keeps its date and its time when later steps move the days
 * (lib/ai/closing-days.ts) or check opening hours (lib/ai/visit-hours.ts), and it isn't a repeat of a visit to the
 * same place (lib/ai/repeated-sights.ts).
 */
const NEW_YEARS_EVE: Happening = {
  from: [12, 31],
  to: [12, 31],
  where: () => true,
  line:
    "31 December is New Year's Eve: where the place celebrates it (a countdown, fireworks, a square or waterfront that fills), end that day there from about 23:00 to 00:30, as a stop of type 'event' named for the night and the place it is at, after dinner; dinner that night is busy and often a set menu, so its tips say to book ahead. If the trip goes on, 1 January starts late, from about 11:00.",
};

const HAPPENINGS: readonly Happening[] = [
  {
    from: [11, 21],
    to: [12, 23],
    where: inEurope,
    line:
      "Christmas markets are open (most of Europe's from late November to 23 or 24 December): spend one evening at the city's best-known market, a second market on another day at most, late in the afternoon or in the evening, when the lights are on.",
  },
  {
    from: [12, 24],
    to: [1, 6],
    where: inEurope,
    line: "Most Christmas markets close on 23 or 24 December and a few stay open into early January: include one only where you know it is open on that day.",
  },
  NEW_YEARS_EVE,
  ...BLOSSOM,
  ...CARNIVALS,
  LUNAR_NEW_YEAR,
  SEOLLAL,
  ...LUNAR_NEW_YEAR_EVENTS,
];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isoOf = (year: number, [month, day]: MonthDay) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** The lines for what is on at `point` between the two dates (YYYY-MM-DD, both counted). None when either is unknown. */
export function whatsOn(point: Point | null, startDate: unknown, endDate: unknown): string[] {
  if (!point || typeof startDate !== "string" || typeof endDate !== "string") return [];
  if (!ISO_DAY.test(startDate) || !ISO_DAY.test(endDate) || endDate < startDate) return [];
  const firstYear = Number(startDate.slice(0, 4));
  const lastYear = Number(endDate.slice(0, 4));
  return HAPPENINGS.filter((h) => {
    if (!h.where(point)) return false;
    const wraps = h.to[0] < h.from[0] || (h.to[0] === h.from[0] && h.to[1] < h.from[1]);
    // From the year before, for a window that began then and runs into the trip's.
    for (let year = firstYear - 1; year <= lastYear; year++) {
      if (h.years && !h.years.includes(year)) continue;
      if (isoOf(year, h.from) <= endDate && isoOf(wraps ? year + 1 : year, h.to) >= startDate) return true;
    }
    return false;
  }).map((h) => h.line);
}
