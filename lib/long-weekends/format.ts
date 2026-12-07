/**
 * Dates as the long-weekend pages write them, from each language's own day and month names. Not Intl: the page is
 * drawn on the server and again in the browser, and the two can name a month differently ("set" or "set."), which
 * breaks the page's hydration.
 */

export interface DateWords {
  /**
   * Day names for a lone day, Sunday first: short ("Wed") where a short one can't be read as a month, else in full
   * (Italian's and Spanish's "mar" is Tuesday and March both).
   */
  weekdays: readonly string[];
  /** Full day names, Sunday first: "lunedì". */
  weekdaysLong: readonly string[];
  /** Short month names, January first: "giu". */
  months: readonly string[];
  /** Full month names, January first, as a sentence uses them: "giugno". */
  monthsLong: readonly string[];
  /** Day before month ("2 giu") or month before day ("Jun 2"). */
  order: "dm" | "md";
  /** A day in full: "mercoledì 2 giugno", "Wednesday, June 2". */
  long: (weekday: string, day: number, month: string) => string;
  /** A date with its year, no weekday: "7 dicembre 2026", "December 7, 2026". */
  withYear: (day: number, month: string, year: number) => string;
}

const parts = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
};

/** A day, short, with its weekday: "mercoledì 2 giu", "Wed Jun 2". */
export function formatDay(iso: string, w: DateWords): string {
  const d = parts(iso);
  const date = w.order === "dm" ? `${d.day} ${w.months[d.month - 1]}` : `${w.months[d.month - 1]} ${d.day}`;
  return `${w.weekdays[d.weekday]} ${date}`;
}

/** A day in full: "mercoledì 2 giugno". */
export function formatLongDay(iso: string, w: DateWords): string {
  const d = parts(iso);
  return w.long(w.weekdaysLong[d.weekday], d.day, w.monthsLong[d.month - 1]);
}

/** A date with its year: "7 dicembre 2026", for when the page's dates were checked. */
export function formatDate(iso: string, w: DateWords): string {
  const d = parts(iso);
  return w.withYear(d.day, w.monthsLong[d.month - 1], d.year);
}

/**
 * First to last day: "2–6 giu", "29 mag – 6 giu", "Jun 2–6", "May 29 – Jun 6". The year shows only when the run
 * ends in the next one: "25 dic – 3 gen 2028".
 */
export function formatRange(start: string, end: string, w: DateWords): string {
  const a = parts(start);
  const b = parts(end);
  const nextYear = b.year !== a.year ? ` ${b.year}` : "";
  if (a.month === b.month && !nextYear) {
    return w.order === "dm" ? `${a.day}–${b.day} ${w.months[a.month - 1]}` : `${w.months[a.month - 1]} ${a.day}–${b.day}`;
  }
  const day = (p: typeof a) => (w.order === "dm" ? `${p.day} ${w.months[p.month - 1]}` : `${w.months[p.month - 1]} ${p.day}`);
  return `${day(a)} – ${day(b)}${nextYear}`;
}

/**
 * Some days, in order, with each run of following days as one range: "lun 4 gen" alone, "4–5 gen" for two together,
 * joined in the page's own way ("4–5 gen e 7–8 gen").
 */
export function formatDays(days: readonly string[], w: DateWords, join: (items: string[]) => string): string {
  const runs: string[][] = [];
  for (const day of [...days].sort()) {
    const last = runs.at(-1);
    const prev = last?.at(-1);
    if (last && prev && Date.parse(`${day}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`) === 86_400_000) last.push(day);
    else runs.push([day]);
  }
  return join(runs.map((run) => (run.length === 1 ? formatDay(run[0], w) : formatRange(run[0], run[run.length - 1], w))));
}
