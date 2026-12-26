"use client";

import { useMemo, useRef, useState } from "react";
import { Link } from "@/lib/i18n/routing";
import { bridgeGroups, bridgesIn, holidaysFor, planLeave, readyMade, type Bridge, type Holiday } from "@/lib/long-weekends/bridges";
import { COPY } from "@/lib/long-weekends/copy";
import { formatDays, formatLongDay, formatRange } from "@/lib/long-weekends/format";
import { LONG_WEEKEND_PAGES, longWeekendsUrl, type LongWeekendSlug } from "@/lib/long-weekends/pages";
import { canShareNatively, openWhatsApp } from "@/lib/share/channels";

/** The leave the page opens on: one working week. */
export const DEFAULT_LEAVE = 5;
export const MAX_LEAVE = 10;

const MONTH_SLUGS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The planner on a run's days. `from` names these pages in the planner's prefill event. */
export function plannerHref(run: Pick<Bridge, "start" | "end">): string {
  return `/trips/new?start=${run.start}&end=${run.end}&from=bridge`;
}

/** The month guide for where to go in a run's month. */
export function monthGuideHref(iso: string): string {
  return `/blog/where-to-go-in-${MONTH_SLUGS[Number(iso.slice(5, 7)) - 1]}`;
}

const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

function track(event: string, props: Record<string, unknown>) {
  (window as unknown as { posthog?: { capture: (e: string, p: Record<string, unknown>) => void } }).posthog?.capture(event, props);
}

/**
 * A country's long weekends for a year: how many days of leave the reader has, the best way to spend them, then every
 * stretch around a holiday with what each amount of leave buys there, and the holidays themselves. Every run opens the
 * planner on its own days.
 */
/** The picker's places under their group headings, the groups in the order they first come. */
function placeGroups<T extends { group?: string }>(regions: readonly T[]): { group: string | null; places: T[] }[] {
  const groups: { group: string | null; places: T[] }[] = [];
  for (const r of regions) {
    const group = r.group ?? null;
    const found = groups.find((g) => g.group === group);
    if (found) found.places.push(r);
    else groups.push({ group, places: [r] });
  }
  return groups;
}

export default function LongWeekendsExplorer({ slug }: { slug: LongWeekendSlug }) {
  const { calendar } = LONG_WEEKEND_PAGES[slug];
  const copy = COPY[slug];
  const w = copy.dates;
  const [region, setRegion] = useState<string | null>(calendar.defaultRegion);
  const [withOptional, setWithOptional] = useState(calendar.optionalOn);
  const [leave, setLeave] = useState(DEFAULT_LEAVE);
  const [copied, setCopied] = useState(false);
  const used = useRef(false);

  const holidays = useMemo(() => holidaysFor(calendar.holidays, region, withOptional), [calendar.holidays, region, withOptional]);
  const bridges = useMemo(() => bridgesIn(calendar.year, holidays), [calendar.year, holidays]);
  const plan = useMemo(() => planLeave(bridges, leave), [bridges, leave]);
  const groups = useMemo(() => bridgeGroups(bridges), [bridges]);
  const free = useMemo(() => readyMade(bridges), [bridges]);
  const hasOptional = calendar.holidays.some((h) => h.optional);
  const regionName = (code: string) => calendar.regions.find((r) => r.code === code)?.name ?? code;
  // Where the chosen place's own days come from, on a page that names one for each place.
  const placeSource = region !== null ? calendar.regionSources?.[region] : undefined;

  // Every holiday of the year that applies where the reader is, weekends and optional days included, for the list.
  const yearHolidays = calendar.holidays.filter(
    (h) => h.date.startsWith(`${calendar.year}-`) && (h.scope === "national" || (region !== null && h.scope.includes(region))),
  );

  const names = (hs: readonly Holiday[]) => copy.list([...new Set(hs.map((h) => h.name))]);
  const firstUse = () => {
    if (used.current) return;
    used.current = true;
    track("tools_long_weekends_used", { page: slug });
  };
  const summary = plan.bridges.length > 0 ? copy.planResult(copy.leave(plan.leave), copy.daysOff(plan.daysOff)) : copy.h1;

  async function share() {
    const url = longWeekendsUrl(slug);
    const text = copy.shareText(summary);
    if (canShareNatively()) {
      track("tools_long_weekends_share", { page: slug, how: "share" });
      try {
        await navigator.share({ title: copy.h1, text, url });
      } catch {
        // Closed the sheet: nothing to do.
      }
      return;
    }
    if (openWhatsApp(`${text} ${url}`)) {
      track("tools_long_weekends_share", { page: slug, how: "whatsapp" });
      return;
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      track("tools_long_weekends_share", { page: slug, how: "copy" });
      setCopied(true);
    } catch {
      // No clipboard either: the address bar still holds the link.
    }
  }

  const planLink = (run: Bridge, label: string) => (
    <Link
      href={plannerHref(run)}
      aria-label={copy.planTripFor(formatRange(run.start, run.end, w))}
      className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--accent)] px-4 font-semibold text-[var(--foreground)] hover:bg-[var(--accent-light)]"
    >
      {label}
    </Link>
  );

  return (
    <div lang={copy.lang} className="space-y-12">
      <section aria-labelledby="lw-plan" className="rounded-2xl border border-slate-200 bg-[var(--background-warm)] p-5 sm:p-7">
        {(calendar.regions.length > 0 || hasOptional) && (
          <div className="mb-5 flex flex-wrap items-end gap-4">
            {calendar.regions.length > 0 && (
              <label className="flex flex-col gap-1 text-sm font-semibold text-[var(--foreground)]">
                {copy.regionLabel}
                <select
                  value={region ?? ""}
                  onChange={(e) => {
                    firstUse();
                    setRegion(e.target.value === "" ? null : e.target.value);
                  }}
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 text-base font-normal"
                >
                  {!calendar.regionRequired && <option value="">{copy.noRegion}</option>}
                  {placeGroups(calendar.regions).map(({ group, places }) =>
                    group === null ? (
                      places.map((r) => (
                        <option key={r.code} value={r.code}>
                          {r.name}
                        </option>
                      ))
                    ) : (
                      <optgroup key={group} label={group}>
                        {places.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    ),
                  )}
                </select>
              </label>
            )}
            {hasOptional && (
              <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={withOptional}
                  onChange={(e) => {
                    firstUse();
                    setWithOptional(e.target.checked);
                  }}
                  className="h-5 w-5"
                />
                {copy.optionalLabel}
              </label>
            )}
          </div>
        )}
        {placeSource && region !== null && copy.regionSource && (
          <p className="-mt-3 mb-5 text-sm">
            <a
              href={placeSource.url}
              rel="noopener"
              className="inline-flex items-center text-[var(--foreground-muted)] underline underline-offset-4 pointer-coarse:min-h-[44px]"
            >
              {copy.regionSource(regionName(region))}
            </a>
          </p>
        )}

        <p id="lw-leave-question" className="text-base font-semibold text-[var(--foreground)]">
          {copy.leaveQuestion}
        </p>
        <div role="group" aria-labelledby="lw-leave-question" className="mt-3 flex items-center gap-3">
          <button
            type="button"
            aria-label={copy.fewer}
            disabled={leave <= 1}
            onClick={() => {
              firstUse();
              setLeave((n) => Math.max(1, n - 1));
            }}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-300 bg-white text-xl disabled:opacity-40"
          >
            −
          </button>
          <output aria-live="polite" className="min-w-[10ch] text-center text-lg font-semibold tabular-nums text-[var(--foreground)]">
            {copy.leave(leave)}
          </output>
          <button
            type="button"
            aria-label={copy.more}
            disabled={leave >= MAX_LEAVE}
            onClick={() => {
              firstUse();
              setLeave((n) => Math.min(MAX_LEAVE, n + 1));
            }}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-slate-300 bg-white text-xl disabled:opacity-40"
          >
            +
          </button>
        </div>

        <h2 id="lw-plan" className="mt-6 text-2xl font-semibold text-[var(--foreground)] sm:text-3xl">
          {plan.bridges.length > 0 ? summary : copy.planNone}
        </h2>
        {plan.bridges.length > 0 && (
          <ol className="mt-4 space-y-3">
            {plan.bridges.map((run) => (
              <li key={`${run.start}..${run.end}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4">
                <div>
                  <p className="font-semibold text-[var(--foreground)]">
                    {formatRange(run.start, run.end, w)}: {copy.daysOff(run.daysOff)}
                  </p>
                  <p className="text-sm text-[var(--foreground-muted)]">{names(run.holidays)}</p>
                  <p className="text-sm text-[var(--foreground)]">{copy.take(formatDays(run.leave, w, copy.list))}</p>
                </div>
                {planLink(run, copy.planTrip)}
              </li>
            ))}
          </ol>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={share}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-4 font-semibold text-[var(--foreground)]"
          >
            {copy.share}
          </button>
          {copied && (
            <span role="status" className="text-sm text-[var(--foreground-muted)]">
              {copy.copied}
            </span>
          )}
        </div>
      </section>

      {free.length > 0 && (
        <section aria-labelledby="lw-free">
          <h2 id="lw-free" className="text-2xl font-semibold text-[var(--foreground)]">
            {copy.readyMadeTitle}
          </h2>
          <ul className="mt-4 divide-y divide-slate-200">
            {free.map((run) => (
              <li key={`${run.start}..${run.end}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="font-semibold text-[var(--foreground)]">
                    {formatRange(run.start, run.end, w)}: {copy.daysOff(run.daysOff)}
                  </p>
                  <p className="text-sm text-[var(--foreground-muted)]">{names(run.holidays)}</p>
                </div>
                <Link
                  href={plannerHref(run)}
                  aria-label={copy.planTripFor(formatRange(run.start, run.end, w))}
                  className="inline-flex min-h-[44px] items-center font-semibold text-[var(--foreground)] underline underline-offset-4"
                >
                  {copy.planTrip}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="lw-all">
        <h2 id="lw-all" className="text-2xl font-semibold text-[var(--foreground)]">
          {copy.stretchesTitle}
        </h2>
        <p className="mt-2 text-[var(--foreground-muted)]">{copy.stretchesIntro}</p>
        <div className="mt-6 space-y-8">
          {groups.map((group) => {
            const first = group.holidays[0]?.date ?? group.options[0].start;
            return (
              <article key={`${group.options[0].start}..${group.options[0].end}`} className="rounded-2xl border border-slate-200 p-4 sm:p-6">
                <h3 className="text-xl font-semibold text-[var(--foreground)]">{names(group.holidays)}</h3>
                <p className="mt-1 text-sm text-[var(--foreground-muted)]">
                  {copy.list(group.holidays.map((h) => formatLongDay(h.date, w)))}
                </p>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-[var(--foreground-muted)]">
                        <th scope="col" className="py-2 pr-4 font-semibold">{copy.columns.leave}</th>
                        <th scope="col" className="py-2 pr-4 font-semibold">{copy.columns.daysOff}</th>
                        <th scope="col" className="py-2 font-semibold">{copy.columns.dates}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.options.map((run) => (
                        <tr key={`${run.start}..${run.end}`} className="border-b border-slate-100 align-top">
                          <td className="py-2 pr-4 tabular-nums text-[var(--foreground)]">
                            {run.leave.length === 0 ? copy.noLeave : run.leave.length}
                          </td>
                          <td className="py-2 pr-4 font-semibold tabular-nums text-[var(--foreground)]">{run.daysOff}</td>
                          <td className="py-1">
                            <Link
                              href={plannerHref(run)}
                              aria-label={copy.planTripFor(formatRange(run.start, run.end, w))}
                              className="inline-flex min-h-[44px] items-center font-semibold text-[var(--foreground)] underline underline-offset-4"
                            >
                              {formatRange(run.start, run.end, w)}
                            </Link>
                            {run.leave.length > 0 && (
                              <span className="block pb-2 text-[var(--foreground-muted)]">
                                {copy.take(formatDays(run.leave, w, copy.list))}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Link
                  href={monthGuideHref(first)}
                  className="mt-3 inline-flex min-h-[44px] items-center text-sm font-semibold text-[var(--foreground)] underline underline-offset-4"
                >
                  {copy.monthGuide(w.monthsLong[Number(first.slice(5, 7)) - 1])}
                </Link>
              </article>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="lw-holidays">
        <h2 id="lw-holidays" className="text-2xl font-semibold text-[var(--foreground)]">
          {copy.holidaysTitle}
        </h2>
        <ul className="mt-4 divide-y divide-slate-200">
          {yearHolidays.map((h) => {
            const notes = [
              isWeekend(h.date) ? copy.onWeekend : null,
              h.scope !== "national" && region !== null ? (h.local && copy.local ? copy.local : copy.regional(regionName(region))) : null,
              h.optional ? copy.optionalNote : null,
            ].filter((n): n is string => n !== null);
            return (
              <li key={`${h.date} ${h.name}`} className="flex flex-wrap justify-between gap-x-4 py-3">
                <span className="font-semibold text-[var(--foreground)]">{h.name}</span>
                <span className="text-[var(--foreground)]">
                  {formatLongDay(h.date, w)}
                  {notes.length > 0 && <span className="text-[var(--foreground-muted)]"> ({notes.join(", ")})</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
