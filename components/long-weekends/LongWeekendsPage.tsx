import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Link } from "@/lib/i18n/routing";
import { holidaysFor } from "@/lib/long-weekends/bridges";
import { COPY, type PageCopy } from "@/lib/long-weekends/copy";
import { formatDate } from "@/lib/long-weekends/format";
import {
  LONG_WEEKEND_PAGES,
  longWeekendsPath,
  longWeekendsUrl,
  otherCountries,
  type LongWeekendSlug,
} from "@/lib/long-weekends/pages";
import { SITE_URL } from "@/lib/seo/canonical";
import { ogImages } from "@/lib/seo/og-image";
import { generateBreadcrumbSchema, jsonLdScriptProps } from "@/lib/seo/structured-data";
import LongWeekendsExplorer from "./LongWeekendsExplorer";

/**
 * A long-weekend page's metadata. The page is written in one language, so whatever language the address carries
 * (a visitor's browser can send them to /it/long-weekends-2027), the canonical is the page's own address and no
 * other language is offered as the same page.
 */
export function longWeekendsMetadata(slug: LongWeekendSlug): Metadata {
  const copy = COPY[slug];
  const url = longWeekendsUrl(slug);
  return {
    title: { absolute: copy.title },
    description: copy.description,
    alternates: { canonical: url },
    openGraph: {
      siteName: "MonkeyTravel",
      title: copy.title,
      description: copy.description,
      url,
      type: "website",
      locale: copy.lang.replace("-", "_"),
      images: ogImages(copy.title),
    },
  };
}

const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

/**
 * The holidays the page opens on, for its first line: how many the year has, each counted once even when a substitute
 * or observed day stands in for it, and how many give a weekday off, on the day itself or on the one standing in.
 */
export function introCounts(slug: LongWeekendSlug): { holidays: number; onWorkdays: number } {
  const { calendar } = LONG_WEEKEND_PAGES[slug];
  const days = holidaysFor(calendar.holidays, calendar.defaultRegion);
  const standIns = new Map<string, string[]>();
  for (const h of days) if (h.substituteFor) standIns.set(h.substituteFor, [...(standIns.get(h.substituteFor) ?? []), h.date]);
  const dates = [...new Set(days.filter((h) => !h.substituteFor && h.date.startsWith(`${calendar.year}-`)).map((h) => h.date))];
  const dayOff = (d: string) => !isWeekend(d) || (standIns.get(d) ?? []).some((s) => !isWeekend(s));
  return { holidays: dates.length, onWorkdays: dates.filter(dayOff).length };
}

/**
 * The other countries' pages in the page's own words, "México, Argentina y Colombia", each name a link to its page's
 * own address, so a reader who landed on a neighbour's page finds theirs.
 */
function otherCountryLinks(copy: PageCopy, slugs: LongWeekendSlug[]): ReactNode[] {
  const names = slugs.map((other) => COPY[other].place);
  const sentence = copy.list(names);
  const parts: ReactNode[] = [];
  let at = 0;
  slugs.forEach((other, i) => {
    const found = sentence.indexOf(names[i], at);
    parts.push(sentence.slice(at, found));
    parts.push(
      <a key={other} href={longWeekendsPath(other)} className="underline underline-offset-4">
        {names[i]}
      </a>,
    );
    at = found + names[i].length;
  });
  parts.push(sentence.slice(at));
  return parts;
}

export default async function LongWeekendsPage({ slug, locale }: { slug: LongWeekendSlug; locale: string }) {
  setRequestLocale(locale);
  const tBreadcrumbs = await getTranslations("common.breadcrumbs");
  const tA11y = await getTranslations("common.a11y");
  const copy = COPY[slug];
  const { calendar } = LONG_WEEKEND_PAGES[slug];
  const { holidays, onWorkdays } = introCounts(slug);
  const others = otherCountries(slug);

  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: tBreadcrumbs("home"), url: SITE_URL },
    { name: copy.breadcrumb, url: longWeekendsUrl(slug) },
  ]);

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <script {...jsonLdScriptProps(breadcrumbSchema)} />
      <Navbar />
      <main className="flex-1 max-w-3xl mx-auto px-4 below-navbar pb-8 sm:pb-12 w-full">
        <nav className="text-sm text-slate-500 mb-4" aria-label={tA11y("breadcrumb")}>
          <Link href="/" className="hover:text-slate-700">
            {tBreadcrumbs("home")}
          </Link>
          <span className="mx-2">/</span>
          <span className="text-slate-900">{copy.breadcrumb}</span>
        </nav>

        <div lang={copy.lang}>
          <h1 className="text-4xl sm:text-5xl font-semibold text-[var(--foreground)] tracking-tight">{copy.h1}</h1>
          <p className="mt-4 mb-8 text-lg text-[var(--foreground-muted)]">{copy.intro(holidays, onWorkdays)}</p>
          {copy.note && <p className="-mt-4 mb-8 text-sm text-[var(--foreground-muted)]">{copy.note}</p>}
        </div>

        <LongWeekendsExplorer slug={slug} />

        {others.length > 0 && (
          <p lang={copy.lang} className="mt-12 text-[var(--foreground)]">
            {copy.otherPlaces}: {otherCountryLinks(copy, others)}.
          </p>
        )}

        <p lang={copy.lang} className="mt-12 text-sm text-[var(--foreground-muted)]">
          {copy.source}:{" "}
          {calendar.sources.map((source, i) => (
            <span key={source.url}>
              {i > 0 && ", "}
              <a href={source.url} rel="noopener" className="underline underline-offset-4">
                {source.name}
              </a>
            </span>
          ))}
          . {copy.updated} {formatDate(calendar.checked, copy.dates)}.
        </p>
      </main>
      <Footer />
    </div>
  );
}
