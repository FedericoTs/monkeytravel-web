import { addIsoDaysOrThrow } from "@/lib/dates/iso-date";
import { MAX_TRIP_DAYS } from "@/lib/trips/request-limits";

/**
 * Long weekends from a year's public holidays: the runs of days off that a few days of leave buy around them
 * ("ponti", "puentes", bridges), and the best use of a given number of leave days. Pure: holidays in, runs out.
 */

/** A public holiday as the long-weekend pages list it. */
export interface Holiday {
  /** YYYY-MM-DD. */
  date: string;
  /** In the country's own language. */
  name: string;
  /** Everyone in the country, or only these regions (a Spanish community, a UK nation, a city). */
  scope: "national" | readonly string[];
  /** A day many but not all get off (Brazil's pontos facultativos, Portugal's Carnaval): counted only when asked. */
  optional?: boolean;
  /** The weekend holiday this weekday stands in for (UK substitute days, US observed days). */
  substituteFor?: string;
  /** A town's own day (Portugal's feriado municipal) on a page whose places also have a region's days. */
  local?: boolean;
}

/** A run of days off around at least one holiday that falls on a working day. */
export interface Bridge {
  /** First and last day off, YYYY-MM-DD. */
  start: string;
  end: string;
  /** Calendar days from start to end, both counted. */
  daysOff: number;
  /** The working days inside the run: the leave it takes. */
  leave: string[];
  /** The holidays inside the run that fall on a working day. */
  holidays: Holiday[];
}

/** The shortest run kept: a long weekend is three days or more. */
export const MIN_BRIDGE_DAYS = 3;
/** The longest run kept: the longest trip the planner plans, so every run opens it on its own days. */
export const MAX_BRIDGE_DAYS = MAX_TRIP_DAYS;
/** The most leave one run may take. */
export const MAX_BRIDGE_LEAVE = 5;

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const isWeekend = (iso: string) => weekday(iso) === 0 || weekday(iso) === 6;

/** The holidays a region gets: the whole country's and its own, with the optional days only when asked. */
export function holidaysFor(all: readonly Holiday[], region: string | null, withOptional = false): Holiday[] {
  return all.filter(
    (h) => (withOptional || !h.optional) && (h.scope === "national" || (region !== null && h.scope.includes(region))),
  );
}

/**
 * Every run of days off in `year` that holds a holiday on a working day, can't grow without more leave, starts in
 * `year`, lasts MIN_BRIDGE_DAYS to MAX_BRIDGE_DAYS and takes at most MAX_BRIDGE_LEAVE. Around each holiday, only the longest
 * run for each amount of leave is kept, and only when it is longer than every run there that takes less. Sorted by
 * start, then length.
 */
export function bridgesIn(year: number, holidays: readonly Holiday[]): Bridge[] {
  const byDate = new Map<string, Holiday[]>();
  for (const h of holidays) byDate.set(h.date, [...(byDate.get(h.date) ?? []), h]);
  const off = (iso: string) => isWeekend(iso) || byDate.has(iso);
  const yearStart = `${year}-01-01`;
  const anchors = [...byDate.keys()].filter((d) => d.startsWith(`${year}-`) && !isWeekend(d)).sort();

  const found = new Map<string, Bridge>();
  for (const anchor of anchors) {
    const longest = new Map<number, Bridge>();
    for (let back = 0; back < MAX_BRIDGE_DAYS; back++) {
      const start = addIsoDaysOrThrow(anchor, -back);
      if (start < yearStart) break;
      if (off(addIsoDaysOrThrow(start, -1))) continue;
      for (let length = Math.max(back + 1, MIN_BRIDGE_DAYS); length <= MAX_BRIDGE_DAYS; length++) {
        const end = addIsoDaysOrThrow(start, length - 1);
        if (off(addIsoDaysOrThrow(end, 1))) continue;
        const days = Array.from({ length }, (_, i) => addIsoDaysOrThrow(start, i));
        const leave = days.filter((d) => !off(d));
        if (leave.length > MAX_BRIDGE_LEAVE) break;
        const kept = longest.get(leave.length);
        if (kept && kept.daysOff >= length) continue;
        longest.set(leave.length, {
          start,
          end,
          daysOff: length,
          leave,
          holidays: days.filter((d) => !isWeekend(d)).flatMap((d) => byDate.get(d) ?? []),
        });
      }
    }
    let best = 0;
    for (const leaveCount of [...longest.keys()].sort((a, b) => a - b)) {
      const run = longest.get(leaveCount)!;
      if (run.daysOff <= best) continue;
      best = run.daysOff;
      found.set(`${run.start}..${run.end}`, run);
    }
  }
  return [...found.values()].sort((a, b) => a.start.localeCompare(b.start) || a.daysOff - b.daysOff);
}

/** Runs that take no leave: a long weekend as the calendar gives it. */
export function readyMade(bridges: readonly Bridge[]): Bridge[] {
  return bridges.filter((b) => b.leave.length === 0);
}

/** One stretch of the year with holidays close together, and what each amount of leave buys there. */
export interface BridgeGroup {
  /** The holidays on working days that the stretch's runs hold, by date. */
  holidays: Holiday[];
  /** One run for each amount of leave, from the least: each takes more leave than the one before and gives more days off. */
  options: Bridge[];
}

/**
 * The runs gathered into stretches where they share a day ("1-6 January", "the June 2 bridge"), in date order. In each,
 * the longest run for each amount of leave, the earliest on a tie, kept only when longer than every run that takes less.
 */
export function bridgeGroups(bridges: readonly Bridge[]): BridgeGroup[] {
  const sorted = [...bridges].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const stretches: Bridge[][] = [];
  let end = "";
  for (const b of sorted) {
    if (stretches.length > 0 && b.start <= end) stretches[stretches.length - 1].push(b);
    else stretches.push([b]);
    if (b.end > end) end = b.end;
  }
  return stretches.map((runs) => {
    const longest = new Map<number, Bridge>();
    for (const run of runs) {
      const kept = longest.get(run.leave.length);
      if (!kept || run.daysOff > kept.daysOff) longest.set(run.leave.length, run);
    }
    const options: Bridge[] = [];
    for (const leaveCount of [...longest.keys()].sort((a, b) => a - b)) {
      const run = longest.get(leaveCount)!;
      if (options.length === 0 || run.daysOff > options[options.length - 1].daysOff) options.push(run);
    }
    const holidays = new Map<string, Holiday>();
    for (const run of runs) for (const h of run.holidays) holidays.set(`${h.date} ${h.name}`, h);
    return { holidays: [...holidays.values()].sort((a, b) => a.date.localeCompare(b.date)), options };
  });
}

/** The runs to take with this much leave, and what they add up to. */
export interface LeavePlan {
  bridges: Bridge[];
  daysOff: number;
  leave: number;
}

/**
 * The runs that give the most days off in all for at most `leaveDays` days of leave, never two that overlap. On a
 * tie, the plan that takes less leave. Runs that take no leave are left out: they come anyway.
 */
export function planLeave(bridges: readonly Bridge[], leaveDays: number): LeavePlan {
  const runs = bridges.filter((b) => b.leave.length > 0).sort((a, b) => a.end.localeCompare(b.end));
  const budget = Math.max(0, Math.floor(leaveDays));
  // The last run that ends before run i starts.
  const before = runs.map((run, i) => {
    for (let j = i - 1; j >= 0; j--) if (runs[j].end < run.start) return j;
    return -1;
  });
  // best[i + 1][n]: the most days off from the first i + 1 runs with n days of leave; a day of leave costs a hundredth
  // of a day off, so a tie goes to the plan that takes less.
  const score = (b: Bridge) => b.daysOff * 100 - b.leave.length;
  const best: number[][] = [Array(budget + 1).fill(0)];
  runs.forEach((run, i) => {
    const row = [...best[i]];
    for (let n = run.leave.length; n <= budget; n++) {
      const take = best[before[i] + 1][n - run.leave.length] + score(run);
      if (take > row[n]) row[n] = take;
    }
    best.push(row);
  });
  const chosen: Bridge[] = [];
  let n = budget;
  for (let i = runs.length - 1; i >= 0; ) {
    const run = runs[i];
    if (best[i + 1][n] !== best[i][n] && n >= run.leave.length) {
      chosen.unshift(run);
      n -= run.leave.length;
      i = before[i];
    } else {
      i--;
    }
  }
  return {
    bridges: chosen,
    daysOff: chosen.reduce((sum, b) => sum + b.daysOff, 0),
    leave: chosen.reduce((sum, b) => sum + b.leave.length, 0),
  };
}
