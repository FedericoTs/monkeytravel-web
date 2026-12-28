import dataset from "./dataset.json";
import wikipediaPages from "./wikipedia-pages.json";

/**
 * Date of the visa data in matrix.json: the day its sources were read.
 * scripts/refresh-visa-data.mjs rewrites dataset.json whenever the data
 * changes. Pages show this date, never the render
 * date: a check that finds nothing new does not make the data newer.
 */
export const VISA_DATA_AS_OF: string = dataset.asOf;

/** VISA_DATA_AS_OF as a long date in the reader's locale, e.g. "18 February 2026". */
export function visaDataAsOfLabel(locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${VISA_DATA_AS_OF}T00:00:00Z`));
}

const WIKIPEDIA_PAGES: Record<string, string> = wikipediaPages;

/** The Wikipedia table a passport's rules are adapted from, or the list of all of them. */
export function wikipediaVisaTable(passport?: string): string {
  const page = passport ? WIKIPEDIA_PAGES[passport.toUpperCase()] : undefined;
  return `https://en.wikipedia.org/wiki/${encodeURIComponent((page ?? "Category:Visa requirements by nationality").replace(/ /g, "_"))}`;
}

/** The licence of Wikipedia's text, which the data is under too. */
export const VISA_DATA_LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";
