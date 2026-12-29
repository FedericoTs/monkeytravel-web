/**
 * A day trip far from where the trip is based gets its way there and back. Neither engine wrote one: Bangkok to the
 * Maeklong railway market had the market at 09:30 and dinner back in town at 18:30, nothing between. A day whose
 * middle is 40 km or more from the trip's base, with the days around it back at the base, gets a ride card out before
 * its first stop out there and one back after its last, timed and named from the distance as the cards between a
 * route's cities are (lib/ai/transfer-legs.ts). A day with its own ride one way gets the other: a change in the
 * assistant wrote the ride there and dinner back in town, no way back between. The ride out leaves at seven at the
 * earliest; the stops it runs into move on, and so do those back in town that the ride home runs into. The base is
 * where they stay when they said, else the middle of the trip's days. Left as they are: the first and last days (they
 * may be arriving or leaving from elsewhere), two days out there in a row (the base moved), a day with its own rides
 * both ways or one between its stops out there, and a day with no ride that opens with a tour (it takes them there).
 */
import { buildTransferActivity } from "@/lib/ai/transfer-legs";
import { haversineKm, type LatLng } from "@/lib/map/geo";
import { isRealPoint } from "@/lib/trip/placeholder-point";
import { isRide } from "@/lib/trip/far-pins";
import { formatMinutesToTime } from "@/lib/datetime/format";
import type { Activity, ItineraryDay } from "@/types";

/** A day this far from the base is a trip out. */
const FAR_KM = 40;
/** The days around it are back at the base within this. */
const HOME_KM = 25;
/** The ride out leaves no earlier than seven. */
const EARLIEST = 7 * 60;
/** From a ride to the stop after it, and between stops moved on: the short walk lib/trip/day-room.ts leaves. */
const WALK_MINUTES = 10;
/** From the last stop out there to the ride home. */
const BACK_AFTER_MINUTES = 15;
/** A day the rides would push past this is left as it was. */
const LATEST_END = 23 * 60 + 30;
/** This share of a trip's other days at its base makes it a trip based in one place: its last day out is a day out. */
const BASED_SHARE = 2 / 3;
const TOUR = /\btour\b|excursion|day trip|gita|escursione|excursi[oó]n|passeio/i;

type Stop = {
  name?: string;
  type?: string;
  start_time?: string;
  duration_minutes?: number;
  coordinates?: LatLng | null;
  location?: string;
  time_slot?: string;
  transport_mode?: string;
};
type Day = { day_number?: number; date?: string; activities?: Stop[] };

const minutesOf = (time?: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(time ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const endOf = (stop: Stop) => (minutesOf(stop.start_time) ?? 0) + (stop.duration_minutes || 60);
const slotOf = (at: number) => (at < 12 * 60 ? "morning" : at < 17 * 60 ? "afternoon" : "evening");
const byTime = (stops: Stop[]) => [...stops].sort((a, b) => (minutesOf(a.start_time) ?? 24 * 60) - (minutesOf(b.start_time) ?? 24 * 60));
const pinned = (stop: Stop): stop is Stop & { coordinates: LatLng } => isRealPoint(stop.coordinates) && !isRide(stop as never);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const middleOf = (stops: Stop[]): LatLng | null => {
  const points = stops.filter(pinned).map((s) => s.coordinates);
  return points.length ? { lat: median(points.map((p) => p.lat)), lng: median(points.map((p) => p.lng)) } : null;
};
/** A stop moved on by `minutes`, its time of day with it; one without a time stays as it is. */
const later = (stop: Stop, minutes: number): Stop => {
  const at = minutesOf(stop.start_time);
  if (at === null || minutes <= 0) return stop;
  return { ...stop, start_time: formatMinutesToTime(at + minutes), time_slot: slotOf(at + minutes) as Activity["time_slot"] };
};
/** "Bangkok, Thailand" is Bangkok. */
const cityOf = (destination: string) => destination.split(",")[0].trim() || destination.trim();
/** Where a trip out goes, as the cards name it: the first stop's area when it gives one other than the base's, else its name. */
export function areaOf(stop: Stop, base: string): string {
  const area = typeof stop.location === "string" ? stop.location.trim() : "";
  return area && area.length <= 40 && area.toLowerCase() !== base.toLowerCase() ? area : (stop.name ?? "").trim();
}

export interface DayTripOptions {
  destination: string;
  /** Where they stay, when they said: the base. */
  stay?: LatLng | null;
  language?: string;
  currency?: string;
  /** They leave on the last day at a time they gave: that day may be the way home, so it stays as it is. */
  leaving?: boolean;
  /** The days (by number) it may change and count, all still telling the base; every day when not given. */
  only?: number[];
}

/**
 * The days with a ride out and back on each day trip. `found`: day trips missing a ride there or back; `added`: those
 * that got it. Pure.
 */
export function withDayTripRides<D extends Day>(days: D[], opts: DayTripOptions): { days: D[]; found: number; added: number } {
  const mids = days.map((d) => middleOf(d.activities ?? []));
  const known = mids.filter((m): m is LatLng => !!m);
  if (known.length < 3) return { days, found: 0, added: 0 };
  const base: LatLng = opts.stay && isRealPoint(opts.stay) ? opts.stay : { lat: median(known.map((m) => m.lat)), lng: median(known.map((m) => m.lng)) };
  const home = (j: number) => j < 0 || j >= days.length || !mids[j] || haversineKm(base, mids[j]!) < HOME_KM;
  const baseName = cityOf(opts.destination);
  const currency = opts.currency ?? "USD";
  let found = 0;
  let added = 0;

  // The last day out there is a day out on a trip based in one place that gives no time of leaving (the outline puts
  // the days further out last: Tokyo's Hakone, Mexico City's Teotihuacan); on a trip spread through a region it is
  // where the trip ends, and with a time of leaving it may be the way home.
  const lastDay = days.length - 1;
  const based = mids.filter((m, j) => j !== lastDay && !!m && haversineKm(base, m) < HOME_KM).length >= BASED_SHARE * lastDay;
  const only = opts.only ? new Set(opts.only) : null;
  const out = days.map((day, i) => {
    const mid = mids[i];
    if (only && !only.has(day.day_number ?? i + 1)) return day;
    if (i === 0 || (i === lastDay && (opts.leaving || !based)) || !mid || haversineKm(base, mid) < FAR_KM || !home(i - 1) || !home(i + 1)) return day;
    const stops = byTime(day.activities ?? []);
    const far = stops.filter((s) => pinned(s) && haversineKm(base, s.coordinates) >= FAR_KM && minutesOf(s.start_time) !== null);
    const first = far.length > 0 ? stops.indexOf(far[0]) : -1;
    const last = far.length > 0 ? stops.indexOf(far[far.length - 1]) : -1;
    // The day's own rides: one before its first stop out there takes them there, one after its last brings them
    // back. A day with both, or with a ride between its stops out there, is left as it is.
    const rides = stops.flatMap((s, k) => (isRide(s as never) ? [k] : []));
    const hasThere = rides.some((k) => k < first);
    const hasBack = rides.some((k) => k > last);
    if (rides.length > 0 && (far.length === 0 || (hasThere && hasBack) || rides.some((k) => k > first && k < last))) return day;
    found++;
    if (far.length === 0 || (!hasThere && TOUR.test(`${far[0].type ?? ""} ${far[0].name ?? ""}`))) return day;
    const area = areaOf(far[0], baseName);
    const there = [{ day_number: 0, date: "", activities: far }] as unknown as ItineraryDay[];
    const here = [{ day_number: 0, date: "", activities: [{ name: baseName, coordinates: base }] }] as unknown as ItineraryDay[];
    const rideOut = hasThere ? null : buildTransferActivity({ fromCity: baseName, toCity: area, fromDays: here, toDays: there, currency, language: opts.language });
    const rideBack = hasBack ? null : buildTransferActivity({ fromCity: area, toCity: baseName, fromDays: there, toDays: here, currency, language: opts.language });

    // Out: in a short walk before the first stop out there, leaving at seven at the earliest and after what comes first.
    let timed = stops;
    let leave = 0;
    if (rideOut) {
      const start = minutesOf(far[0].start_time)!;
      const before = stops.slice(0, first).filter((s) => minutesOf(s.start_time) !== null);
      const free = Math.max(EARLIEST, before.length ? endOf(before[before.length - 1]) + WALK_MINUTES : EARLIEST);
      leave = Math.max(free, Math.floor((start - rideOut.duration_minutes - WALK_MINUTES) / 5) * 5);
      const outShift = leave + rideOut.duration_minutes + WALK_MINUTES - start;
      timed = stops.map((s, k) => (k >= first ? later(s, outShift) : s));
    }

    // Back: a quarter of an hour after the last stop out there, what follows in town moved on past it.
    let back = 0;
    if (rideBack) {
      back = Math.ceil((endOf(timed[last]) + BACK_AFTER_MINUTES) / 5) * 5;
      const home_ = back + rideBack.duration_minutes;
      const next = timed[last + 1];
      const nextAt = next ? minutesOf(next.start_time) : null;
      const backShift = nextAt === null ? 0 : home_ + WALK_MINUTES - nextAt;
      timed = timed.map((s, k) => (k > last ? later(s, backShift) : s));
      if (home_ > LATEST_END) return day;
    }
    if (timed.some((s) => minutesOf(s.start_time) !== null && endOf(s) > LATEST_END)) return day;

    added++;
    const ride = (card: Activity | null, at: number) =>
      card ? [{ ...card, start_time: formatMinutesToTime(at), time_slot: slotOf(at) as Activity["time_slot"] }] : [];
    const activities = [...timed.slice(0, first), ...ride(rideOut, leave), ...timed.slice(first, last + 1), ...ride(rideBack, back), ...timed.slice(last + 1)];
    return { ...day, activities } as D;
  });
  return { days: out, found, added };
}
