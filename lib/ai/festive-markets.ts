/**
 * Christmas markets and winter fairs open every day of their season, and their weekends are their busiest days.
 * Asked about closing days or about the season, the model has said otherwise (a market "shut on Sundays", a fair
 * "closed for the season" in mid-December), and the closing step then moved or swapped the market a traveller came
 * for. In the weeks nearly every market is open, its answers about a market are left out. Before and after those
 * weeks (a market not open yet, or closed for the year) the answers stand.
 */
import type { Closings, ShutDates } from "@/lib/ai/closing-days";

const FESTIVE_MARKET = new RegExp(
  [
    "christmas\\s+(?:markets?|fairs?|village)",
    "x-?mas\\s+markets?",
    "winter\\s+wonderland",
    "christkind(?:l|les)\\p{L}*",
    "weihnachtsm[aä]rkt\\p{L}*",
    "advents?m[aä]rkt\\p{L}*",
    "mercatin[oi]\\s+(?:di\\s+natale|natali[zc]i\\p{L}*)",
    "mercad(?:o|os|illos?)\\s+(?:de\\s+navidad|navideñ\\p{L}*|de\\s+natal)",
    "feira\\s+de\\s+natal",
    "feria\\s+de\\s+navidad",
    "march[ée]s?\\s+de\\s+no[eë]l",
    "vianočn\\p{L}*\\s+trh\\p{L}*",
    "vánočn\\p{L}*\\s+trh\\p{L}*",
    "karácsonyi\\s+vásár\\p{L}*",
    "kerstmarkt\\p{L}*",
    "julemarked\\p{L}*",
    "julmarknad\\p{L}*",
    "jarmark\\p{L}*\\s+bo[żz]onarodzeniow\\p{L}*",
  ]
    .map((words) => `(?<![\\p{L}])${words}(?![\\p{L}])`)
    .join("|"),
  "iu"
);

/** Is this stop a Christmas market or winter fair? */
export function isFestiveMarket(name: string): boolean {
  return FESTIVE_MARKET.test(name);
}

// From the Friday before the first Sunday of Advent at the latest, to the last days before Christmas: nearly every
// market is open daily then. Earlier and later days are left to the answers.
const SEASON_FROM = "11-27";
const SEASON_TO = "12-22";

/** Is the date (YYYY-MM-DD) in the weeks nearly every Christmas market is open? */
export function inFestiveSeason(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const day = date.slice(5);
  return day >= SEASON_FROM && day <= SEASON_TO;
}

/**
 * The closing question's answer without a Christmas market's weekly closing days, nor its shut dates in season. Its
 * shut dates outside the season (24 or 25 December, New Year) stay.
 */
export function festiveMarketsOpen<A extends { closings: Closings; shutDates: ShutDates }>(answer: A): A {
  const markets = [...answer.closings.keys(), ...answer.shutDates.keys()].filter(isFestiveMarket);
  if (markets.length === 0) return answer;
  const closings: Closings = new Map([...answer.closings].filter(([place]) => !isFestiveMarket(place)));
  const shutDates: ShutDates = new Map();
  for (const [place, dates] of answer.shutDates) {
    const kept = isFestiveMarket(place) ? dates.filter((date) => !inFestiveSeason(date)) : dates;
    if (kept.length > 0) shutDates.set(place, kept);
  }
  return { ...answer, closings, shutDates };
}

/** Is a market said to be shut for the season one the trip can visit, since a day of the trip is in its season? */
export function openForTheSeason(place: string, dates: string[]): boolean {
  return isFestiveMarket(place) && dates.some(inFestiveSeason);
}
