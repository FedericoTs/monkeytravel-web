/**
 * A stop the plan put in for the sunset, at the sunset. The plan is told when the sun sets (lib/ai/daylight.ts), and
 * still writes "watch the sunset from here" on a stop at noon, or an hour after dark in winter. Each stop whose name or
 * description makes the sunset its point moves, inside its own day, to end a quarter hour after the sun sets at its
 * own pin: a meal in the way goes after it while that keeps it near its hour, a sight in the way takes the slot the
 * stop leaves when it fits there, and otherwise the day stays as it was. Open-air kinds only: a museum, an activity or
 * a show keeps its time, as its doors may shut first, and so does a listed place whose hours end before the sun sets
 * (lib/ai/known-closings.ts). A tip that a place is lovely at sunset is advice, not the stop's point. A fixed plan and a
 * meal never move. Pure.
 */
import { daylightFor } from "@/lib/ai/daylight";
import { insideHours, knownHoursFor } from "@/lib/ai/visit-hours";
import { isLockedActivity } from "@/lib/ai/anchors-core";
import { isMealStop } from "@/lib/trip/pace";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { formatMinutesToTime } from "@/lib/datetime/format";
import { determineTimeSlot } from "@/lib/utils/activity-id";

type Stop = {
  name?: string;
  type?: string;
  description?: string;
  start_time?: string;
  duration_minutes?: number;
  time_slot?: string;
  locked?: boolean;
  coordinates?: { lat?: number | null; lng?: number | null } | null;
};
type Day = { date?: string; city?: string; activities?: Stop[] };

/** A name that says the stop is for watching it: "Sunset Viewpoint", "Sunset Cruise"; never just "Sunset Beach". */
const NAMED_FOR_IT =
  /\bsunset\s+(?:view(?:point)?s?|point|spot|overlook|lookout|deck|terrace|cruise|sail(?:ing)?|boat|stroll|walk|hike|picnic|watching)\b|\b(?:mirador|punto) del atardecer\b|\bal (?:tramonto|atardecer)\b|\bao p[oô]r[- ]do[- ]sol\b/i;
/** A description that makes watching it the point: what to do there, not that the place is known for it. */
const DESCRIBED_FOR_IT =
  /\b(?:watch|catch|see|enjoy|view|admire|witness)(?:ing)? (?:the |a )?(?:stunning |beautiful |famous |spectacular |golden |magical |winter )?sunset|\bat sunset\b|\bfor (?:the )?sunset\b|\bsunset (?:view|viewing|stroll|walk|cruise|sail)|\bcontempla\w* (?:la |el )?(?:puesta|atardecer)|\bver (?:la puesta|el atardecer)|\bdisfrut\w* (?:de )?(?:la puesta|el atardecer)|\bal atardecer\b|\bal tramonto\b|\b(?:guarda|ammira)\w* il tramonto|\bgodersi il tramonto|\bao p[oô]r[- ]do[- ]sol|\bver o p[oô]r[- ]do[- ]sol|\bassistir (?:a|ao) (?:o )?p[oô]r[- ]do[- ]sol/i;
/** Kinds of stop out in the open, that the sunset can be watched from whatever the hour. */
const OPEN_AIR = /^(?:landmark|attraction|park|nature|beach|viewpoint|outdoor|scenic|hiking|sightseeing)$/i;
/** A tour goes when its name says it is the sunset one (a sunset cruise). */
const NAMED_TOUR = /^tour$/i;

/** The sun sets inside a stop that starts up to this long after it, or ends up to this long before it. */
const ON_TIME_MINUTES = 30;
/** A stop moved for the sunset ends this long after it. */
const AFTER_SUNSET_MINUTES = 15;
/** And starts at least this long before it. */
const BEFORE_SUNSET_MINUTES = 20;
/** From one stop's end to the next one's start. */
const BETWEEN_MINUTES = 20;
/** How far past its hour a meal may go to make room. */
const MEAL_SLACK_MINUTES = 90;
const DEFAULT_MINUTES = 60;
const EARLIEST_START = 6 * 60;
const LATEST_END = 22 * 60 + 30;
const LATEST_MEAL = 22 * 60;

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const lengthOf = (stop: Stop) => (stop.duration_minutes && stop.duration_minutes > 0 ? stop.duration_minutes : DEFAULT_MINUTES);
const round5 = (minutes: number) => Math.round(minutes / 5) * 5;
const at = <S extends Stop>(stop: S, minutes: number): S => {
  const time = formatMinutesToTime(minutes);
  return { ...stop, start_time: time, time_slot: determineTimeSlot(time) };
};
/** Whether a stop runs into the span from `from` to `to` (minutes after midnight). */
const runsInto = (stop: Stop, from: number, to: number) => {
  const start = minutesOf(stop.start_time)!;
  return start < to && start + lengthOf(stop) > from;
};

/** Whether the stop's name or description makes watching the sunset its point. */
export function isForTheSunset(stop: { name?: string; type?: string; description?: string }): boolean {
  return NAMED_FOR_IT.test(stop.name ?? "") || DESCRIBED_FOR_IT.test(stop.description ?? "");
}

/** Where a sentence ends: not at the full stop of "St." or "Mt.", which a place's name goes on after. */
const SENTENCE_END = /(?<!\b(?:St|Mt|Ste|Sta|Sto|Dr|Av|Ave)\.)(?<=[.!?])\s+/;

/**
 * A description without its sentences that make watching the sunset the point, for a stop now at an hour the sun
 * doesn't set in. The rest of what it says about the place stays as it was written.
 */
export function withoutTheSunset(description: string): string {
  if (!DESCRIBED_FOR_IT.test(description)) return description;
  return description
    .split(SENTENCE_END)
    .filter((sentence) => !DESCRIBED_FOR_IT.test(sentence))
    .join(" ");
}

/** A stop this step may move: for the sunset, out in the open (or the sunset tour), and not a fixed plan. */
const movable = (stop: Stop) =>
  isForTheSunset(stop) &&
  !isLockedActivity(stop) &&
  (OPEN_AIR.test(stop.type ?? "") || (NAMED_TOUR.test(stop.type ?? "") && NAMED_FOR_IT.test(stop.name ?? "")));

/** When the sun sets at a point on a date, in minutes after its own midnight; none where it can't be told. */
function sunsetAt(date: string, point: { lat: number; lng: number }): number | null {
  return minutesOf(daylightFor(point, date, date)?.first.sunset ?? undefined);
}

/**
 * The day's stops with `stop` at `start`: the others that run into it make way, a meal by going after it, a sight by
 * taking the slot it leaves. Null when any of them can't: the day has no room for it at the sunset.
 */
function placed(stops: Stop[], stop: Stop, start: number, city: string, date: string): Stop[] | null {
  const length = lengthOf(stop);
  const from = minutesOf(stop.start_time)!;
  let rest = stops.filter((other) => other !== stop);
  for (const other of rest.filter((s) => runsInto(s, start - BETWEEN_MINUTES, start + length + BETWEEN_MINUTES))) {
    if (isMealStop(other)) {
      const hour = minutesOf(other.start_time)!;
      const after = round5(start + length + BETWEEN_MINUTES);
      if (after - hour > MEAL_SLACK_MINUTES || after > LATEST_MEAL) return null;
      rest = rest.map((s) => (s === other ? at(other, after) : s));
      continue;
    }
    // Another stop for the sunset keeps its own claim on it, as do a fixed plan, a dated event and a ride.
    if (isForTheSunset(other) || isLockedActivity(other) || other.type === "event" || other.type === "transport") return null;
    const hours = knownHoursFor(other.name, city, date);
    if (!insideHours(from, lengthOf(other), hours)) return null;
    rest = rest.map((s) => (s === other ? at(other, from) : s));
  }
  const day = [...rest, at(stop, start)].sort((a, b) => minutesOf(a.start_time)! - minutesOf(b.start_time)!);
  // Nothing may run into the stop after it, the plan's own spacing kept elsewhere.
  for (let i = 1; i < day.length; i++) {
    if (minutesOf(day[i].start_time)! < minutesOf(day[i - 1].start_time)! + lengthOf(day[i - 1])) return null;
  }
  return day;
}

export interface SunStops<D> {
  days: D[];
  /** Stops for the sunset, out in the open, with a date, a time and a pin to tell the sunset by. */
  found: number;
  /** Of those, the ones the sun already set in. */
  onTime: number;
  moved: number;
  /** Each stop moved: its day's place in `days`, its name, the sunset it moved for and when it starts now. */
  moves: { day: number; name: string; sunset: string; start: string }[];
  left: { closesFirst: number; noRoom: number };
}

/** The step's line in the plan's log, read beside the plans: none when a plan had no stop for the sunset. */
export function sunStopsLog(result: Pick<SunStops<unknown>, "found" | "onTime" | "moved" | "left">) {
  if (result.found === 0) return {};
  return {
    sun_stops: {
      found: result.found,
      on_time: result.onTime,
      moved: result.moved,
      ...(result.left.closesFirst > 0 ? { closes_first: result.left.closesFirst } : {}),
      ...(result.left.noRoom > 0 ? { no_room: result.left.noRoom } : {}),
    },
  };
}

/** Each stop the plan put in for the sunset, at the sunset of its own day and pin (see the head of this file). */
export function atTheSunset<D extends Day>(days: D[], destination: string): SunStops<D> {
  let found = 0;
  let onTime = 0;
  let moved = 0;
  const moves: SunStops<D>["moves"] = [];
  const left = { closesFirst: 0, noRoom: 0 };
  const out = days.map((day, index) => {
    const date = day.date ?? "";
    const stops = day.activities ?? [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || stops.some((s) => minutesOf(s.start_time) === null)) return day;
    const dayPin = stops.map((s) => s.coordinates).find(isRealPoint);
    const city = day.city || destination;
    let current = stops;
    for (const stop of stops.filter(movable)) {
      const point = isRealPoint(stop.coordinates) ? stop.coordinates : dayPin;
      if (!point) continue;
      const sunset = sunsetAt(date, { lat: point.lat, lng: point.lng });
      if (sunset === null) continue;
      found++;
      const start = minutesOf(stop.start_time)!;
      const length = lengthOf(stop);
      if (sunset >= start - ON_TIME_MINUTES && sunset <= start + length + ON_TIME_MINUTES) {
        onTime++;
        continue;
      }
      const target = round5(sunset - Math.max(BEFORE_SUNSET_MINUTES, length - AFTER_SUNSET_MINUTES));
      if (target < EARLIEST_START || target + length > LATEST_END) {
        left.noRoom++;
        continue;
      }
      if (!insideHours(target, length, knownHoursFor(stop.name, city, date))) {
        left.closesFirst++;
        continue;
      }
      const next = placed(current, stop, target, city, date);
      if (!next) {
        left.noRoom++;
        continue;
      }
      current = next;
      moved++;
      moves.push({ day: index, name: stop.name ?? "", sunset: formatMinutesToTime(sunset), start: formatMinutesToTime(target) });
    }
    return current === stops ? day : { ...day, activities: current };
  });
  return { days: moved > 0 ? out : days, found, onTime, moved, moves, left };
}
