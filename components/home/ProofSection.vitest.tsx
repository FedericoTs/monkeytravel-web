import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { hoursOn, knownClosingFor, shutBy } from "@/lib/ai/known-closings";
import { isTransitCity } from "@/lib/trip/transit-cities";
import { estimateTravelTime } from "@/lib/utils/travel-estimation";
import { SAMPLE_DAY, STUDY, formatShare, sampleRides } from "@/components/home/proof";
import ProofSection from "@/components/home/ProofSection";

vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, className, children }: { href: string; className?: string; children: ReactNode }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const ROOT = process.cwd();
const LOCALES = ["en", "es", "it", "pt"] as const;
type Locale = (typeof LOCALES)[number];
const landing = (locale: Locale) => JSON.parse(readFileSync(join(ROOT, "messages", locale, "landing.json"), "utf8"));
const proof = (locale: Locale) => landing(locale).proof;
const translator = (locale: Locale) => createTranslator({ locale, messages: { landing: landing(locale) }, namespace: "landing" });

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Each weekday as the texts write it. */
const WEEKDAY_WORDS: Record<Locale, string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  es: ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"],
  it: ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"],
  pt: ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"],
};
/** A date with the given weekday in the week of a Sunday. */
const inWeekOf = (sunday: string, weekday: number) => new Date(Date.parse(`${sunday}T00:00:00Z`) + weekday * 86_400_000).toISOString().slice(0, 10);
const DAY = WEEKDAYS.indexOf(SAMPLE_DAY.weekday);
/** The sample's weekday in winter and in summer: hours change with the season, weekly closures don't. */
const SAMPLE_DATES = [inWeekOf("2027-01-10", DAY), inWeekOf("2027-07-11", DAY)];
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const sights = SAMPLE_DAY.stops.filter((stop) => !stop.meal);
const RIDE_WORDS = { WALKING: "walk", TRANSIT: "transit", DRIVING: "car" } as const;

describe("the sample day agrees with the closing list", () => {
  it("dates its checks on its own weekday", () => {
    expect(DAY).toBeGreaterThanOrEqual(0);
    for (const sunday of ["2027-01-10", "2027-07-11"]) expect(new Date(`${sunday}T00:00:00Z`).getUTCDay()).toBe(0);
    for (const date of SAMPLE_DATES) expect(new Date(`${date}T00:00:00Z`).getUTCDay()).toBe(DAY);
  });

  it("has each sight open that weekday at its time, under the name each language gives it", () => {
    expect(sights.length).toBeGreaterThan(2);
    for (const stop of sights) {
      const entry = knownClosingFor(proof("en").day.stops[stop.key].name, SAMPLE_DAY.city);
      expect(entry, stop.key).toBeDefined();
      for (const locale of LOCALES) {
        expect(knownClosingFor(proof(locale).day.stops[stop.key].name, SAMPLE_DAY.city), `${locale} ${stop.key}`).toBe(entry);
      }
      for (const date of SAMPLE_DATES) {
        expect(shutBy(entry!, date), `${stop.key} shut on ${date}`).toBe(false);
        const hours = hoursOn(entry!, date);
        expect(hours, `${stop.key} hours on ${date}`).not.toBeNull();
        expect(minutes(stop.time), `${stop.key} before it opens on ${date}`).toBeGreaterThanOrEqual(hours!.open);
        expect(minutes(stop.time), `${stop.key} after its last entry on ${date}`).toBeLessThan(hours!.lastEntry ?? hours!.close);
      }
    }
  });

  it("measures each ride between the two stops it sits between, as a trip's page does", () => {
    const transit = isTransitCity(SAMPLE_DAY.city);
    const rides = sampleRides();
    SAMPLE_DAY.stops.slice(1).forEach((stop, i) => {
      const ride = estimateTravelTime(SAMPLE_DAY.stops[i].at, stop.at, "AUTO", { transit });
      expect(rides[i], stop.key).toEqual({ mode: ride.mode, minutes: Math.max(1, Math.round(ride.durationSeconds / 60)) });
    });
  });

  it("gives the stops in the order of the day", () => {
    const times = SAMPLE_DAY.stops.map((stop) => minutes(stop.time));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("says a sight is shut on a weekday only where the list shuts it then", () => {
    const noted = sights.filter((stop) => stop.note);
    expect(noted.length).toBeGreaterThan(0);
    for (const stop of noted) {
      const entry = knownClosingFor(proof("en").day.stops[stop.key].name, SAMPLE_DAY.city)!;
      for (const locale of LOCALES) {
        const note: string = proof(locale).day.stops[stop.key].note;
        const named = WEEKDAY_WORDS[locale].map((word, day) => (note.includes(word) ? day : -1)).filter((day) => day >= 0);
        expect(named, `${locale} ${stop.key}: ${note}`).toHaveLength(1);
        expect(shutBy(entry, inWeekOf("2027-01-10", named[0])), `${locale} ${stop.key}`).toBe(true);
      }
    }
  });

  it("moves away a sight the list shuts that weekday, and names the weekday", () => {
    const entry = knownClosingFor(proof("en").day.moved.name, SAMPLE_DAY.city);
    expect(entry).toBeDefined();
    for (const date of SAMPLE_DATES) expect(shutBy(entry!, date), date).toBe(true);
    for (const locale of LOCALES) {
      expect(knownClosingFor(proof(locale).day.moved.name, SAMPLE_DAY.city), locale).toBe(entry);
      expect(proof(locale).day.moved.note, locale).toContain(WEEKDAY_WORDS[locale][DAY]);
      expect(proof(locale).day.title, locale).toContain(WEEKDAY_WORDS[locale][DAY]);
    }
    for (const stop of sights) expect(knownClosingFor(proof("en").day.stops[stop.key].name, SAMPLE_DAY.city)).not.toBe(entry);
  });
});

describe("the study's figures", () => {
  it("are the ones its article publishes, in each language", () => {
    for (const locale of LOCALES) {
      const dir = locale === "en" ? "content/blog" : `content/blog/${locale}`;
      const lines = readFileSync(join(ROOT, dir, `${STUDY.slug}.md`), "utf8").split(/\r?\n/);
      const start = lines.findIndex((line) => line.startsWith("|"));
      const table = lines.slice(start, lines.findIndex((line, i) => i > start && !line.startsWith("|")));
      // Its rows: the first draft's closing days, the first draft's hours, after the check.
      expect(table[2].trimEnd(), locale).toMatch(new RegExp(`\\| ${formatShare(STUDY.firstDraft, locale).replace(".", "\\.")} \\|$`));
      expect(table[4].trimEnd(), locale).toMatch(new RegExp(`\\| ${formatShare(STUDY.afterCheck, locale).replace(".", "\\.")} \\|$`));
    }
  });

  it("are written as each article writes them", () => {
    expect(formatShare(2.6, "en")).toBe("2.6%");
    for (const locale of ["es", "it", "pt"]) expect(formatShare(2.6, locale)).toBe("2,6%");
    expect(formatShare(26, "en")).toBe("26%");
  });
});

describe("the section", () => {
  it.each(LOCALES)("shows the figures, the day, its rides and the study's link in %s", (locale) => {
    const t = translator(locale);
    const html = renderToStaticMarkup(<ProofSection t={t as never} locale={locale} />);
    expect(html).toContain('aria-labelledby="proof-title"');
    expect(html).toContain('id="proof-title"');
    expect(html).toContain(`>${formatShare(STUDY.firstDraft, locale)}</strong>`);
    expect(html).toContain(`>${formatShare(STUDY.afterCheck, locale)}</strong>`);
    expect(html).toContain(`href="/blog/${STUDY.slug}"`);
    for (const stop of SAMPLE_DAY.stops) expect(html).toContain(`>${stop.time}</span>`);
    for (const stop of sights.filter((s) => s.note)) expect(html).toContain(proof(locale).day.stops[stop.key].note);

    const rides = sampleRides();
    expect(rides).toHaveLength(SAMPLE_DAY.stops.length - 1);
    expect(html.match(/~\d+ min/g)).toHaveLength(rides.length);
    for (const ride of rides) expect(html).toContain(t(`proof.ride.${RIDE_WORDS[ride.mode]}`, { minutes: ride.minutes }));
  });

  it("sits under the facts, before the page's story starts", () => {
    const src = readFileSync(join(ROOT, "app/[locale]/page.tsx"), "utf8");
    const at = src.indexOf("<ProofSection t={t} locale={locale} />");
    expect(at).toBeGreaterThan(src.indexOf('<section aria-labelledby="facts-title"'));
    expect(at).toBeLessThan(src.indexOf("3. PROBLEM SECTION"));
  });
});
