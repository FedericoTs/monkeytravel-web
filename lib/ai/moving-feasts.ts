/**
 * The next dates of the feasts that move each year, as one line for a question about a trip: a model asked to give
 * "Carnival in Rio" its dates guesses them. Carnival and Holy Week are counted from Easter (easter.ts).
 */
import { easterSunday } from "./easter";

const plus = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Lunar New Year's Day in China, as announced. Listed: the runtime's own Chinese calendar is a day off in the years
 * whose new moon falls near midnight there. A year past the list has none, and the line leaves the feast out.
 */
const LUNAR_NEW_YEAR: Record<number, string> = {
  2026: "2026-02-17", 2027: "2027-02-06", 2028: "2028-01-26", 2029: "2029-02-13", 2030: "2030-02-03",
  2031: "2031-01-23", 2032: "2032-02-11", 2033: "2033-01-31", 2034: "2034-02-19", 2035: "2035-02-08",
};

interface Feast {
  name: string;
  /** Its first and last day in a year, when known. */
  in: (year: number) => [string, string] | null;
}
const FEASTS: Feast[] = [
  // The Friday before Lent to Shrove Tuesday.
  { name: "Carnival", in: (y) => [plus(easterSunday(y, "western"), -51), plus(easterSunday(y, "western"), -47)] },
  { name: "Holy Week, ending on Easter Sunday", in: (y) => [plus(easterSunday(y, "western"), -7), easterSunday(y, "western")] },
  { name: "Orthodox Easter Sunday (Greece, Cyprus and other Orthodox countries)", in: (y) => [easterSunday(y, "orthodox"), easterSunday(y, "orthodox")] },
  { name: "Lunar New Year's Eve and Day", in: (y) => (LUNAR_NEW_YEAR[y] ? [plus(LUNAR_NEW_YEAR[y], -1), LUNAR_NEW_YEAR[y]] : null) },
];

/** "Carnival 2027-02-05 to 2027-02-09; …": each feast's next dates, one still on today counted. */
export function nextMovingFeasts(today: string): string {
  const year = Number(today.slice(0, 4));
  return FEASTS.flatMap((feast) => {
    const next = [year, year + 1].map(feast.in).find((dates) => dates !== null && dates[1] >= today);
    if (!next) return [];
    const [from, to] = next;
    return [`${feast.name} ${from === to ? from : `${from} to ${to}`}`];
  }).join("; ");
}
