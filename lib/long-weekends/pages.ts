import { SITE_URL } from "@/lib/seo/canonical";
import type { Holiday } from "./bridges";
import { CALENDARS_2027 } from "./calendars-2027";
import { COPY } from "./copy";

/** A country's holidays for one year, as its long-weekend page reads them. */
export interface Calendar {
  year: number;
  holidays: Holiday[];
  /** Places with holidays of their own (a Spanish community, a UK nation, a city), in the page's language. */
  regions: ReadonlyArray<{ code: string; name: string }>;
  /** A place must be chosen, as in the UK, where no list is everyone's. Otherwise "national only" is offered first. */
  regionRequired: boolean;
  /** The place the page opens on; null for the national days alone. */
  defaultRegion: string | null;
  /** Whether the page opens counting the days many but not all get off. */
  optionalOn: boolean;
  /** Where the dates come from. */
  sources: ReadonlyArray<{ name: string; url: string }>;
  /** When the dates were last checked against the source, YYYY-MM-DD. */
  checked: string;
}

export type LongWeekendSlug = keyof typeof COPY;

/** Each page: the one language it is written in and the calendar it reads. */
export const LONG_WEEKEND_PAGES: Record<LongWeekendSlug, { locale: "en" | "es" | "it" | "pt"; calendar: Calendar }> = {
  "ponti-2027": { locale: "it", calendar: CALENDARS_2027.IT },
  "puentes-2027": { locale: "es", calendar: CALENDARS_2027.ES },
  "pontes-2027": { locale: "pt", calendar: CALENDARS_2027.PT },
  "feriados-prolongados-2027": { locale: "pt", calendar: CALENDARS_2027.BR },
  "long-weekends-2027": { locale: "en", calendar: CALENDARS_2027.US },
  "bank-holidays-2027": { locale: "en", calendar: CALENDARS_2027.GB },
};

export const LONG_WEEKEND_SLUGS = Object.keys(LONG_WEEKEND_PAGES) as LongWeekendSlug[];

/** The page's one address: in its own language, whatever language the visitor's address carries. */
export function longWeekendsUrl(slug: LongWeekendSlug): string {
  const { locale } = LONG_WEEKEND_PAGES[slug];
  return `${SITE_URL}${locale === "en" ? "" : `/${locale}`}/${slug}`;
}
