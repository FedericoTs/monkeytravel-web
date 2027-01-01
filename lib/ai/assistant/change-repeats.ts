/**
 * A change can put one restaurant on two of the days it rewrites: asked for lunch and dinner every day, a reply named
 * the same cervejaria on two of them. The guard for a saved place copied from a day the change leaves as it was
 * (engine.ts) never sees two rewritten days, nor a change that comes in parts. Each such visit gets another real
 * restaurant near the stop before it, at the same time, from the plan's own question (lib/ai/repeated-meals.ts), told
 * what the traveller asked, so a kosher supper stays kosher.
 *
 * Only restaurants: a church, a market, a café or the hotel's breakfast every day is how people travel. Only a visit
 * the change put on its day (one the day had stays), never one the traveller named or asked for by its time or its
 * link (asked-stop.ts), never a fixed plan, and never a twin on a day the change still has to come to (a move may take it off there). A chain's table in another city of
 * the route counts: to someone who asked for places to eat, it is the same name twice. An answer that isn't a real
 * place near that stop, or one the plan already holds, is left out: the repeat stays.
 */
import type { Activity, ItineraryDay } from "@/types";
import { isLockedActivity } from "@/lib/ai/anchors-core";
import { held } from "@/lib/ai/must-do-match";
import {
  anchorOf,
  isRestaurant,
  MAX_REPEATS,
  namedIn,
  sameRestaurant,
  withReplacements,
  type Named,
  type RepeatAnswer,
  type RepeatWanted,
} from "@/lib/ai/repeated-meals";
import { askedStop } from "./asked-stop";
import type { DayEdit } from "./edit-validation";
import { nameTokens } from "./saved-activities";
import { minutesOf } from "./travel-times";

/** A restaurant the change repeats: the day it put it on (`day`), and the day whose visit stays (`keptOn`). */
export interface ChangeRepeat extends RepeatWanted {
  day: number;
  keptOn: number;
}

/** How many of a change's repeats were found, and how many got another restaurant: kept so the rate can be read. */
export interface MealRepeats {
  found: number;
  replaced: number;
}

type PlanDay = { n: number; city?: string; date: string; stops: Activity[]; edited: boolean };

/** The trip as the change leaves it, day by day: the days it rewrites or adds, and the others as they were. */
export function daysAfter(days: ItineraryDay[], edits: DayEdit[]): PlanDay[] {
  const byDay = new Map(edits.map((e) => [e.day_number, e]));
  const known = new Set(days.map((d) => d.day_number));
  return [
    ...days.map((d): PlanDay => {
      const e = byDay.get(d.day_number);
      return { n: d.day_number, city: e?.city || d.city, date: d.date ?? "", stops: e ? e.activities : (d.activities ?? []), edited: !!e };
    }),
    ...edits.filter((e) => !known.has(e.day_number)).map((e): PlanDay => ({ n: e.day_number, city: e.city, date: "", stops: e.activities, edited: true })),
  ].sort((a, b) => a.n - b.n);
}

/** Each day's name in the question, its date when no other day has it: the answer is put back by it. */
export function labels(plan: PlanDay[]): Map<number, string> {
  const count = new Map<string, number>();
  for (const d of plan) if (d.date) count.set(d.date, (count.get(d.date) ?? 0) + 1);
  return new Map(plan.map((d) => [d.n, d.date && count.get(d.date) === 1 ? d.date : d.date ? `${d.date} (day ${d.n})` : `day ${d.n}`]));
}

const at = (stop: Activity) => {
  const minutes = minutesOf(stop.start_time);
  return Number.isNaN(minutes) ? 24 * 60 : minutes;
};

/** Their words name the restaurant: all of its own words (with none, all of its words) are among theirs. */
const namedBy = (said: string[], name: Named) => said.length > 0 && held(name.own.length > 0 ? name.own : name.words, [said]);

/**
 * Each visit the change put on a day to a restaurant another day holds, in day and time order: the visits a day had
 * stay, then the first of the change's own. `said`: what the traveller asked; `later`: the days of the
 * change still to come. Pure.
 */
export function changeRepeats(
  days: ItineraryDay[],
  edits: DayEdit[],
  opts: { destination: string; said: string; later?: number[] },
): ChangeRepeat[] {
  const said = nameTokens(opts.said);
  const asked = askedStop(days, edits, opts);
  const later = new Set(opts.later ?? []);
  const plan = daysAfter(days, edits);
  const label = labels(plan);
  type Visit = { day: number; city: string; named: Named; old: boolean; stop: Activity; stops: Activity[]; index: number };
  const visits: Visit[] = [];
  for (const d of plan) {
    if (!d.edited && later.has(d.n)) continue;
    const city = d.city || opts.destination;
    const had = d.edited ? (days.find((x) => x.day_number === d.n)?.activities ?? []) : d.stops;
    const stops = [...d.stops].sort((a, b) => at(a) - at(b));
    stops.forEach((stop, index) => {
      if (!stop?.name || !stop.start_time || !isRestaurant(stop)) return;
      const named = namedIn(stop.name, city);
      if (named.words.length === 0) return;
      const old = !d.edited || isLockedActivity(stop) || had.some((h) => !!h?.name && sameRestaurant(named, namedIn(h.name, city)));
      visits.push({ day: d.n, city, named, old, stop, stops, index });
    });
  }
  const stays: Visit[] = [];
  const wanted: ChangeRepeat[] = [];
  for (const v of [...visits.filter((x) => x.old), ...visits.filter((x) => !x.old)]) {
    const twin = v.old ? undefined : stays.find((s) => s.day !== v.day && sameRestaurant(v.named, s.named));
    const anchor = twin && !namedBy(said, v.named) && !asked(v.stop, v.day) ? anchorOf(v.stops, v.index) : undefined;
    if (!twin || !anchor?.name || !anchor.coordinates) {
      stays.push(v);
      continue;
    }
    wanted.push({
      day: v.day,
      keptOn: twin.day,
      name: v.stop.name,
      date: label.get(v.day) ?? `day ${v.day}`,
      start_time: v.stop.start_time,
      near: anchor.name,
      at: { lat: anchor.coordinates.lat, lng: anchor.coordinates.lng },
      city: v.city,
    });
  }
  return wanted.slice(0, MAX_REPEATS);
}

/**
 * The change with each answered restaurant in its repeat's place (withReplacements: a real place near that stop, not
 * one the trip holds, at the repeat's time and length), and the repeats it replaced. Pure.
 */
export function withChangeReplacements(
  days: ItineraryDay[],
  edits: DayEdit[],
  wanted: ChangeRepeat[],
  answer: RepeatAnswer,
): { edits: DayEdit[]; done: ChangeRepeat[] } {
  const plan = daysAfter(days, edits);
  const label = labels(plan);
  const out = withReplacements(
    plan.map((d) => ({ day_number: d.n, date: label.get(d.n) ?? `day ${d.n}`, city: d.city, activities: d.stops })),
    wanted,
    answer,
  );
  const byDay = new Map(out.days.map((d) => [d.day_number, d.activities]));
  return {
    edits: edits.map((e) => {
      const stops = byDay.get(e.day_number);
      return stops && stops !== e.activities ? { ...e, activities: stops as Activity[] } : e;
    }),
    done: wanted.filter((w) => out.done.includes(w)),
  };
}
