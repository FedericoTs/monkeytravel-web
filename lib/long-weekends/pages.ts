import { SITE_URL } from "@/lib/seo/canonical";
import type { Holiday } from "./bridges";
import { CALENDARS_2027 } from "./calendars-2027";
import { COPY } from "./copy";

/** A country's holidays for one year, as its long-weekend page reads them. */
export interface Calendar {
  year: number;
  holidays: Holiday[];
  /**
   * Places with holidays of their own (a Spanish community, a UK nation, a city), in the page's language. Places with
   * a group are listed under its heading in the picker, the groups in the order they first come.
   */
  regions: ReadonlyArray<{ code: string; name: string; group?: string }>;
  /** A place must be chosen, as in the UK, where no list is everyone's. Otherwise "national only" is offered first. */
  regionRequired: boolean;
  /** The place the page opens on; null for the national days alone. */
  defaultRegion: string | null;
  /** Whether the page opens counting the days many but not all get off. */
  optionalOn: boolean;
  /** Where the dates come from. */
  sources: ReadonlyArray<{ name: string; url: string }>;
  /** Where each place's own days come from, by place code, on a page whose places each have a source of their own. */
  regionSources?: Readonly<Record<string, { name: string; url: string }>>;
  /** When the dates were last checked against the source, YYYY-MM-DD. */
  checked: string;
}

export type LongWeekendSlug = keyof typeof COPY;

/** Each page: the one language it is written in and the calendar it reads. */
export const LONG_WEEKEND_PAGES: Record<LongWeekendSlug, { locale: "en" | "es" | "it" | "pt"; calendar: Calendar }> = {
  "ponti-2027": { locale: "it", calendar: CALENDARS_2027.IT },
  "puentes-2027": { locale: "es", calendar: CALENDARS_2027.ES },
  "puentes-2027-mexico": { locale: "es", calendar: CALENDARS_2027.MX },
  "feriados-2027-argentina": { locale: "es", calendar: CALENDARS_2027.AR },
  "festivos-2027-colombia": { locale: "es", calendar: CALENDARS_2027.CO },
  "feriados-2027-peru": { locale: "es", calendar: CALENDARS_2027.PE },
  "pontes-2027": { locale: "pt", calendar: CALENDARS_2027.PT },
  "feriados-prolongados-2027": { locale: "pt", calendar: CALENDARS_2027.BR },
  "long-weekends-2027": { locale: "en", calendar: CALENDARS_2027.US },
  "bank-holidays-2027": { locale: "en", calendar: CALENDARS_2027.GB },
  "long-weekends-2027-india": { locale: "en", calendar: CALENDARS_2027.IN },
  "long-weekends-2027-canada": { locale: "en", calendar: CALENDARS_2027.CA },
  "long-weekends-2027-australia": { locale: "en", calendar: CALENDARS_2027.AU },
  "long-weekends-2027-singapore": { locale: "en", calendar: CALENDARS_2027.SG },
  "long-weekends-2027-malaysia": { locale: "en", calendar: CALENDARS_2027.MY },
  "feriados-2027-chile": { locale: "es", calendar: CALENDARS_2027.CL },
};

export const LONG_WEEKEND_SLUGS = Object.keys(LONG_WEEKEND_PAGES) as LongWeekendSlug[];

/** The page's one address: in its own language, whatever language the visitor's address carries. */
export function longWeekendsUrl(slug: LongWeekendSlug): string {
  return `${SITE_URL}${longWeekendsPath(slug)}`;
}

/** The page's address on this site: "/es/puentes-2027", "/long-weekends-2027". */
export function longWeekendsPath(slug: LongWeekendSlug): string {
  const { locale } = LONG_WEEKEND_PAGES[slug];
  return `${locale === "en" ? "" : `/${locale}`}/${slug}`;
}

/** The other countries' pages written in the same language, in the order they're listed here. */
export function otherCountries(slug: LongWeekendSlug): LongWeekendSlug[] {
  const { locale } = LONG_WEEKEND_PAGES[slug];
  return LONG_WEEKEND_SLUGS.filter((other) => other !== slug && LONG_WEEKEND_PAGES[other].locale === locale);
}
