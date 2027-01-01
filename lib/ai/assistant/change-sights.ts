/**
 * A change can put one sight on two of the days it rewrites: asked for something else on every day, the zoo came on the
 * second day and again on the last. The later visit gets another real place near the stop before it, from the plan's
 * own question (lib/ai/repeated-sights.ts), told what they asked. The restaurants have theirs (change-repeats.ts).
 *
 * Only a visit the change put on its day: one the day had stays, as do a place they named or asked for by its time or
 * its link (asked-stop.ts), and a fixed plan. A place the change puts on three days or more is a habit they asked for (a run in the park every morning), and stays too. Pure:
 * the engine asks.
 */
import { held } from "@/lib/ai/must-do-match";
import { repeatedSights, samePlace, withSightReplacements, type SightAnswer, type SightRepeat } from "@/lib/ai/repeated-sights";
import type { Activity, ItineraryDay } from "@/types";
import { askedStop } from "./asked-stop";
import { daysAfter, labels } from "./change-repeats";
import type { DayEdit } from "./edit-validation";
import { nameTokens } from "./saved-activities";

/** A sight the change repeats: the day it is on again (`day`), and the day whose visit stays (`keptOn`). */
export interface ChangeSight extends SightRepeat {
  day: number;
  keptOn: number;
}

/** From this many days on, a place is there on purpose. */
const HABIT_DAYS = 3;

/** The trip as the change leaves it, each day named apart for the question; a day still to come holds nothing yet. */
function planOf(days: ItineraryDay[], edits: DayEdit[], later: number[] = []) {
  const plan = daysAfter(days, edits);
  const label = labels(plan);
  return plan.map((d) => ({
    day_number: d.n,
    date: label.get(d.n) ?? `day ${d.n}`,
    city: d.city,
    activities: !d.edited && later.includes(d.n) ? [] : d.stops,
  }));
}

/** The later visits to a sight the change put on two days. `later`: the days of the change still to come. */
export function changeSights(days: ItineraryDay[], edits: DayEdit[], opts: { destination: string; said: string; later?: number[] }): ChangeSight[] {
  const said = nameTokens(opts.said);
  const asked = askedStop(days, edits, opts);
  const plan = planOf(days, edits, opts.later);
  const had = new Map(days.map((d) => [d.day_number, (d.activities ?? []).map((a) => nameTokens(a.name ?? ""))]));
  // The visits that stay whatever the change repeats: a day's own, and a place they named or asked for.
  const stays = new Set<{ name?: string }>();
  for (const day of plan) {
    for (const stop of day.activities) {
      const words = nameTokens(stop.name ?? "");
      const own = (had.get(day.day_number) ?? []).some((name) => samePlace(name, words));
      if (own || asked(stop, day.day_number) || (words.length > 0 && said.length > 0 && held(words, [said]))) stays.add(stop);
    }
  }
  const holding = (words: string[]) => plan.filter((d) => d.activities.some((a) => samePlace(nameTokens(a.name ?? ""), words)));
  return repeatedSights(plan, opts.destination, (stop) => stays.has(stop)).flatMap((repeat): ChangeSight[] => {
    const words = nameTokens(repeat.name);
    const on = plan.find((d) => d.date === repeat.date);
    const stop = on?.activities.find((a) => a.name === repeat.name && a.start_time === repeat.start_time);
    const all = holding(words);
    const kept = all.find((d) => d !== on);
    return !on || !stop || stays.has(stop) || !kept || all.length >= HABIT_DAYS ? [] : [{ ...repeat, day: on.day_number, keptOn: kept.day_number }];
  });
}

/**
 * The change with each answered place in its repeat's stead, the reply with that place where it named the sight for
 * both days, and the repeats replaced. Named once, the reply speaks of the visit that stays.
 */
export function withOtherSights(
  days: ItineraryDay[],
  { edits, reply }: { edits: DayEdit[]; reply: string },
  wanted: ChangeSight[],
  answer: SightAnswer,
): { edits: DayEdit[]; reply: string; done: ChangeSight[] } {
  const out = withSightReplacements(planOf(days, edits), wanted, answer);
  const byDay = new Map(out.days.map((d) => [d.day_number, d.activities]));
  const done = wanted.filter((w) => out.done.includes(w));
  return {
    edits: edits.map((e) => ({ ...e, activities: (byDay.get(e.day_number) as Activity[] | undefined) ?? e.activities })),
    reply: done.reduce((text, { name, day, keptOn, start_time }) => {
      const first = text.indexOf(name);
      const last = text.lastIndexOf(name);
      const place = byDay.get(day)?.find((a) => a.start_time === start_time)?.name;
      if (first === last || !place) return text;
      const at = keptOn < day ? last : first;
      return `${text.slice(0, at)}${place}${text.slice(at + name.length)}`;
    }, reply),
    done,
  };
}
