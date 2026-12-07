import type { LinkDates } from "@/lib/wizard/link-dates";

/**
 * The days an event's guide plans for. Its readers came for a date, so its links open the planner on the event's
 * own days instead of three weeks from now: `all` for the guide's bottom bar, before a place is picked, and
 * `ranked` for the link under each "N. Place — why" section, by its number, which every language's copy shares.
 *
 * Each window is a trip to see what the guide describes there, checked against the organiser's or the government's
 * published dates, or a fixed rule (carnival before Ash Wednesday, a feast on its day), and inside what the guide
 * itself says. A place whose date isn't out yet, or a section about two places on different days, has no window:
 * its link plans the place alone, as on any other list. A guide that tells most readers to avoid its dates, or is
 * about two separate events, has none either.
 */
interface EventDates {
  all?: LinkDates;
  ranked?: Record<number, LinkDates>;
}

const days = (start: string, end: string): LinkDates => ({ start, end });

const EVENT_DATES: Record<string, EventDates> = {
  "epiphany-around-the-world": {
    // The 4th's royal proclamation in Alcoy, the 5th's parades, the feast on the 6th.
    all: days("2027-01-04", "2027-01-06"),
    ranked: {
      1: days("2027-01-04", "2027-01-06"), // Alcoy: the Bando Real on the 4th, the parade on the 5th
      2: days("2027-01-04", "2027-01-06"), // Madrid, Barcelona and Seville: the parades on the evening of the 5th
      3: days("2027-01-05", "2027-01-06"), // Urbania: the organiser's 5 and 6 January
      4: days("2027-01-05", "2027-01-06"), // Venice: the Befane race on the 6th
      5: days("2027-01-05", "2027-01-06"), // Warsaw: the procession on the 6th
      6: days("2027-01-04", "2027-01-06"), // Bavaria and Austria: the Sternsinger until the 6th
      7: days("2027-01-05", "2027-01-06"), // Juana Díaz: the 5th and the 6th
      8: days("2027-01-05", "2027-01-06"), // Tarpon Springs: the cross dive on the 6th
      9: days("2027-01-05", "2027-01-06"), // Piraeus and Thessaloniki: Theophany on the 6th
      10: days("2027-01-05", "2027-01-06"), // Kalofer: the horo on the 6th
      11: days("2027-01-18", "2027-01-19"), // Ohrid: Vodici on the Julian 19th
      12: days("2027-01-17", "2027-01-19"), // Addis Ababa: Ketera on the 18th, Timkat on the 19th
      13: days("2027-01-05", "2027-01-06"), // Goa: the Three Kings feast on the 6th
    },
  },
  "lunar-new-year-where-to-celebrate": {
    // New Year's Eve (Friday 5 February) to the third day.
    all: days("2027-02-05", "2027-02-08"),
    ranked: {
      1: days("2027-02-05", "2027-02-08"), // Hong Kong: the holidays and the third day's race
      2: days("2027-02-05", "2027-02-08"), // Singapore: the holidays of the 6th to the 8th
      3: days("2027-02-19", "2027-02-21"), // Taipei and Miaoli: the Lantern Festival, the 15th day (20 February)
      4: days("2027-02-05", "2027-02-08"), // Penang: the holidays of the 6th and 7th
      // 5, Bangkok: Yaowarat's 2027 dates aren't out.
      6: days("2027-02-05", "2027-02-08"), // Hội An: Tết on the 6th
      7: days("2027-02-06", "2027-02-09"), // Seoul: Seollal on the 7th, the holidays of the 6th to the 9th
      8: days("2027-02-05", "2027-02-09"), // Beijing: the first days of the holiday of the 5th to the 13th
      9: days("2027-02-06", "2027-02-07"), // London: Chinatown on Sunday the 7th
      // 10, Paris: the 13th arrondissement's date isn't out.
      11: days("2027-02-05", "2027-02-07"), // New York: the firecrackers on New Year's Day
      12: days("2027-02-19", "2027-02-21"), // San Francisco: the night parade on Saturday the 20th
      13: days("2027-02-06", "2027-02-08"), // Sydney: the opening days of the festival of the 6th to the 20th
    },
  },
  "carnival-around-the-world": {
    // The carnival weekend to Carnival Tuesday (9 February), when most of these peak.
    all: days("2027-02-06", "2027-02-09"),
    ranked: {
      1: days("2027-02-06", "2027-02-09"), // Rio de Janeiro: the Special Group on the 7th, 8th and 9th
      2: days("2027-02-04", "2027-02-09"), // Salvador and Recife/Olinda: Salvador from the 4th, the Galo on the 6th
      3: days("2027-02-06", "2027-02-09"), // Trinidad and Tobago: Dimanche Gras, J'Ouvert and the two days of mas
      4: days("2027-02-06", "2027-02-09"), // Barranquilla: the 6th to the 9th
      5: days("2027-02-05", "2027-02-08"), // Oruro: the Entrada on carnival Saturday
      6: days("2027-02-05", "2027-02-09"), // New Orleans: Endymion, Bacchus, Orpheus, then Zulu and Rex
      7: days("2027-02-05", "2027-02-09"), // Venice: the last weekend and Martedì Grasso
      8: days("2027-02-07", "2027-02-09"), // Viareggio: the parades of the 7th and 9th
      9: days("2027-02-06", "2027-02-10"), // Ivrea: the battle of the 7th to the 9th, the polenta on the 10th
      10: days("2027-02-13", "2027-02-17"), // Nice: the opening corso on the 13th, the flower battle on the 17th
      // 11, Santa Cruz de Tenerife and Cádiz: two carnivals two weeks apart.
      12: days("2027-02-04", "2027-02-09"), // Cologne: Weiberfastnacht on the 4th to the Tuesday
      13: days("2027-02-07", "2027-02-09"), // Binche: the 7th to the 9th
      14: days("2027-02-14", "2027-02-17"), // Basel: the Morgestraich at 4:00 on Monday the 15th
    },
  },
  // Carnival weekend to Carnival Tuesday; only Santa Cruz de Tenerife, on 19 to 28 February, is later.
  "carnival-in-spain": { all: days("2027-02-05", "2027-02-09") },
  // Valentine's Day is Sunday the 14th: the guide's long weekend, Friday to Monday.
  "valentines-day-getaways": { all: days("2027-02-12", "2027-02-15") },
  // Holika Dahan on Sunday the 21st, Holi on the 22nd, India's central holiday on the 23rd.
  "where-to-celebrate-holi": { all: days("2027-03-21", "2027-03-23") },
  // Holy Thursday to Easter Sunday (28 March).
  "where-to-go-at-easter": { all: days("2027-03-25", "2027-03-28") },
  // Songkran: 13 to 15 April.
  "songkran-thailand": { all: days("2027-04-13", "2027-04-15") },
};

/** Every guide with a window, for the checks. */
export const EVENT_GUIDES: readonly string[] = Object.keys(EVENT_DATES);

/**
 * The windows of a guide still ahead on `today` ("YYYY-MM-DD"): a window that has begun is dropped, and the link
 * plans as it would without one.
 */
export function eventDates(slug: string, today: string): { all: LinkDates | null; ranked: Map<number, LinkDates> } {
  const entry: EventDates = EVENT_DATES[slug] ?? {};
  const ahead = (window: LinkDates | undefined) => (window && window.start >= today ? window : null);
  const ranked = new Map<number, LinkDates>();
  for (const [rank, window] of Object.entries(entry.ranked ?? {})) {
    if (ahead(window)) ranked.set(Number(rank), window);
  }
  return { all: ahead(entry.all), ranked };
}
