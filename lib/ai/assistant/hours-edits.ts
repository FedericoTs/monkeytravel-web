/**
 * A changed day's visits to places of known hours kept inside them, as the plan's own are (lib/ai/visit-hours.ts
 * keepInsideHours): asked for "the Colosseum at sunset" on a December day, a reply put the visit at 17:30, an hour
 * after the Colosseum shut. A visit waits for its opening, swaps times with another sight of its day, or is cut to end
 * at closing; one its day can't fit stays where it is, and is named, as the change has no other day to take it to.
 * This runs after the sunset step (sunset-edits.ts) and dates the days as it does: a day with no date, or one they
 * travel on, stays as it came. A stop for the sunset that keeps its place's hours keeps its slot, where that step put
 * or found it. Each change says what it did and, for a stop meant for the sunset at a place that shuts before the sun
 * sets, when it sets: inside its place's hours that stop can't hold the sunset, so it no longer says it does. Pure.
 */
import { daylightFor } from "@/lib/ai/daylight";
import { isForTheSunset, withoutTheSunset } from "@/lib/ai/sun-stops";
import { insideHours, keepInsideHours, knownHoursFor, type HoursFor, type InsideHours } from "@/lib/ai/visit-hours";
import { formatMinutesToTime } from "@/lib/datetime/format";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import type { ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { datedEdits } from "./sunset-edits";

type Stop = DayEdit["activities"][number];

/** What keeping a visit inside its place's hours did to it. */
export type HoursChange = {
  /** The day's number in the trip. */
  day: number;
  name: string;
  /** It waited for the opening, swapped times with `with`, was cut to end at closing, or couldn't be fitted. */
  done: "opens" | "swapped" | "shortened" | "left";
  /** When it starts now; for one left, when the plan still has it. */
  start: string;
  open: string;
  close: string;
  /** The place's last entry, when the visit was planned after it: what kept it out while the place was still open. */
  last?: string;
  /** The sight it swapped times with. */
  with?: string;
  /** For a stop meant for the sunset at a place that shuts before the sun sets: when it sets. */
  sunset?: string;
};

export type HoursOnEdits<E> = Omit<InsideHours<E>, "days" | "stuck"> & { days: E[]; changes: HoursChange[] };

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** A visit's length as keepInsideHours reads it. */
const lengthOf = (stop: Stop) => stop.duration_minutes || 90;

/** The step's line in the change's log, as the plan's own hours step logs it: none when it checked no visit. */
export function visitHoursLog(v: Pick<HoursOnEdits<unknown>, "checked" | "outside" | "moved" | "shortened" | "left">) {
  if (v.checked === 0) return {};
  return {
    visit_hours: {
      checked: v.checked,
      outside: v.outside,
      moved: v.moved,
      shortened: v.shortened,
      ...(v.left.length > 0 ? { left: v.left.slice(0, 5) } : {}),
    },
  };
}

/** When the sun sets on the date at the stop's pin, or at the day's first: none where it can't be told. */
function sunsetOf(stop: Stop, stops: Stop[], date: string): number | null {
  const point = isRealPoint(stop.coordinates) ? stop.coordinates : stops.map((s) => s.coordinates).find(isRealPoint);
  return point ? minutesOf(daylightFor({ lat: point.lat, lng: point.lng }, date, date)?.first.sunset ?? undefined) : null;
}

export function hoursOnEdits<E extends Pick<DayEdit, "day_number" | "activities" | "city">>(
  edits: E[],
  plan: { days: ItineraryDay[]; startDate?: string; destination: string },
  travelDays: number[] = [],
  hoursFor: HoursFor = knownHoursFor,
): HoursOnEdits<E> {
  const dated = datedEdits(edits, plan, travelDays);
  // A stop for the sunset inside its place's hours is held as a fixed plan is, neither moved nor traded: its slot is the
  // sunset step's to give, and that step's note names it.
  const held = dated.map((day) => {
    const date = day.date;
    if (!date) return day;
    const place = day.city || plan.destination;
    const holds = (stop: Stop) => {
      const from = minutesOf(stop.start_time);
      return isForTheSunset(stop) && from !== null && insideHours(from, lengthOf(stop), hoursFor(stop.name, place, date));
    };
    return day.activities.some(holds) ? { ...day, activities: day.activities.map((s) => (holds(s) ? { ...s, locked: true } : s)) } : day;
  });
  const { days: kept, stuck, ...counts } = keepInsideHours(held, plan.destination, hoursFor);
  const changes: HoursChange[] = [];
  dated.forEach((before, i) => {
    const date = before.date;
    if (!date) return;
    const after = kept[i].activities;
    const nowOf = (stop: Stop) => after.find((s) => s.name === stop.name) ?? stop;
    const place = before.city || plan.destination;
    for (const stop of before.activities) {
      const hours = hoursFor(stop.name, place, date);
      const from = minutesOf(stop.start_time);
      if (!hours || from === null || insideHours(from, lengthOf(stop), hours)) continue;
      const now = nowOf(stop);
      // The sight it traded slots with has the slot it left.
      const other =
        now.start_time !== stop.start_time
          ? before.activities.find((o) => o !== stop && o.start_time === now.start_time && nowOf(o).start_time === stop.start_time)
          : undefined;
      const done: HoursChange["done"] | null = stuck.some((s) => s.name === stop.name && s.date === date)
        ? "left"
        : other
          ? "swapped"
          : now.start_time !== stop.start_time
            ? "opens"
            : now.duration_minutes !== stop.duration_minutes
              ? "shortened"
              : null;
      if (!done) continue;
      const sets = isForTheSunset(stop) ? sunsetOf(stop, before.activities, date) : null;
      changes.push({
        day: before.day_number,
        name: stop.name,
        done,
        start: now.start_time,
        open: formatMinutesToTime(hours.open),
        close: formatMinutesToTime(hours.close),
        ...(hours.lastEntry !== undefined && from > hours.lastEntry ? { last: formatMinutesToTime(hours.lastEntry) } : {}),
        ...(other ? { with: other.name } : {}),
        ...(sets !== null && sets >= hours.close ? { sunset: formatMinutesToTime(sets) } : {}),
      });
    }
  });
  return {
    ...counts,
    days: edits.map((e, i) => {
      if (kept[i] === held[i]) return e;
      // A stop held for the sunset comes back as it came, with no hold of its own.
      const asCame = new Map(held[i].activities.map((s, k): [Stop, Stop] => [s, e.activities[k]]));
      // A stop meant for the sunset at a place that shuts before the sun sets, now inside its hours, misses the sunset.
      const missesIt = new Set(
        changes.filter((c) => c.day === e.day_number && c.sunset && c.done !== "left").map((c) => c.name),
      );
      return {
        ...e,
        activities: kept[i].activities.map((s) => {
          const stop = asCame.get(s) ?? s;
          return missesIt.has(stop.name) ? { ...stop, description: withoutTheSunset(stop.description) } : stop;
        }),
      };
    }),
    changes,
  };
}
