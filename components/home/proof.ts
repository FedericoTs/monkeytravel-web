import type { Coordinates } from "@/lib/utils/geo";
import { estimateTravelTime } from "@/lib/utils/travel-estimation";
import { isTransitCity } from "@/lib/trip/transit-cities";

/**
 * The closed-days study's figures that the home page quotes. The study's articles publish them
 * (content/blog/[locale/]ai-trip-plans-closed-days-study.md); a test holds the two the same.
 */
export const STUDY = {
  slug: "ai-trip-plans-closed-days-study",
  /** Share of plans, in per cent, whose first draft put a listed sight on a day it is closed. */
  firstDraft: 26,
  /** Share of plans, in per cent, where a sight may still be on a closed day after the check. */
  afterCheck: 2.6,
} as const;

/** A share the way the study's article in that language writes it: "2.6%" in English, "2,6%" in the others. */
export function formatShare(share: number, locale: string): string {
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(share)}%`;
}

export type SampleStopKey = "sainteChapelle" | "notreDame" | "lunch" | "orsay" | "tuileries";

export type SampleStop = {
  /** Its words: landing.proof.day.stops.<key>. */
  key: SampleStopKey;
  time: string;
  at: Coordinates;
  /** A meal, not a sight: the closing list has nothing to say about it. */
  meal?: true;
  /** Has a line under its name (landing.proof.day.stops.<key>.note). */
  note?: true;
};

/**
 * A day a plan could hold. By the closing list (lib/ai/known-closings.ts), each sight is open on this weekday at its
 * time, and the moved one is shut on it; a test checks both.
 */
export const SAMPLE_DAY: { city: string; weekday: string; stops: readonly SampleStop[]; moved: "louvre" } = {
  city: "Paris",
  weekday: "Tuesday",
  stops: [
    { key: "sainteChapelle", time: "09:00", at: { lat: 48.8554, lng: 2.345 } },
    { key: "notreDame", time: "10:15", at: { lat: 48.853, lng: 2.3499 } },
    { key: "lunch", time: "12:30", at: { lat: 48.8539, lng: 2.3339 }, meal: true },
    { key: "orsay", time: "14:00", at: { lat: 48.86, lng: 2.3266 }, note: true },
    { key: "tuileries", time: "17:00", at: { lat: 48.8635, lng: 2.3275 } },
  ],
  moved: "louvre",
};

export type Ride = { mode: "WALKING" | "TRANSIT" | "DRIVING"; minutes: number };

/** The ride to each stop after the first, as a trip's own page estimates it. */
export function sampleRides(stops: readonly SampleStop[] = SAMPLE_DAY.stops, city: string = SAMPLE_DAY.city): Ride[] {
  const transit = isTransitCity(city);
  return stops.slice(1).map((stop, i) => {
    const ride = estimateTravelTime(stops[i].at, stop.at, "AUTO", { transit });
    return { mode: ride.mode, minutes: Math.max(1, Math.round(ride.durationSeconds / 60)) };
  });
}
