/**
 * A time told with a date of the trip: "opera at 20 on 16th and 19 at 17th", "teatro il 17 alle 19". On a trip from
 * the 16th to the 19th the model could read "19 at 17th" as the 19th at 17:00. "17th" is always the date, so it is
 * read here, and the model gets the reading beside the message (edit-prompt.ts) and is held to its day (engine.ts).
 */
import type { ItineraryDay } from "@/types";
import { addIsoDays } from "@/lib/dates/iso-date";

export interface DatedTime {
  /** The words, as the traveller wrote them. */
  said: string;
  day: number;
  /** "19:00", or the hour as said when nothing tells morning from evening ("7"). */
  time: string;
}

const CLOCK = String.raw`(?<hour>\d{1,2})(?:[:.h](?<minutes>\d{2}))?\s*(?<half>[ap]\.?m\b\.?)?`;
// "5th" of a street, a floor or a century is no date.
const ORDINAL = String.raw`(?<date>\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:ave|avenue|street|st|floor|district|arr|century)\b)`;
const EDGE = String.raw`(?<![\p{L}\p{N}.:/€$£-])`;
const PAIRS = [
  // "20 on 16th", "7pm on the 17th", "19 at 17th"
  String.raw`${EDGE}${CLOCK}\s+(?:on|at)\s+(?:the\s+)?${ORDINAL}`,
  // "16th at 20", "the 17th from 7pm"
  String.raw`${EDGE}${ORDINAL}\s+(?:at|from|@)\s+${CLOCK}(?![\p{L}\p{N}])`,
  // "il 16 alle 20", "el 17 a las 19", "dia 18 às 21h"
  String.raw`${EDGE}(?:il|el|l['’]|giorno|d[ií]a|no\s+dia)\s*(?<date>\d{1,2})\s+(?:alle(?:\s+ore)?|a\s+las?|[àa]s)\s+${CLOCK}(?![\p{L}\p{N}])`,
].map((pair) => new RegExp(pair, "giu"));

const twoDigits = (n: number) => String(n).padStart(2, "0");

/** "19", "7 pm" and "7.30" as a time of the day; the hour alone when it could be morning or evening. */
function clock(hour: number, minutes: string | undefined, half: string | undefined): string | null {
  if (hour > 24 || Number(minutes ?? 0) > 59) return null;
  if (half) return hour >= 1 && hour <= 12 ? `${twoDigits((hour % 12) + (/^p/i.test(half) ? 12 : 0))}:${minutes ?? "00"}` : null;
  if (hour < 12) return minutes ? `${hour}:${minutes}` : String(hour);
  return `${twoDigits(hour % 24)}:${minutes ?? "00"}`;
}

/** Every time in the message told with a date that is one day of the trip, in the message's order. */
export function datedTimes(message: string, days: ItineraryDay[], startDate?: string): DatedTime[] {
  const dates = days.map((day, i) => Number((day.date || (startDate && addIsoDays(startDate, i)) || "").slice(8, 10)));
  const found: Array<DatedTime & { at: number }> = [];
  for (const pair of PAIRS) {
    for (const match of message.matchAll(pair)) {
      const { hour, minutes, half, date } = match.groups!;
      const time = clock(Number(hour), minutes, half);
      const on = days.filter((_, i) => dates[i] === Number(date));
      if (time !== null && on.length === 1) found.push({ said: match[0].trim(), day: on[0].day_number, time, at: match.index });
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ said, day, time }) => ({ said, day, time }));
}

/** The reading, for the model, on its own line under the message. */
export function datedTimesLine(times: DatedTime[]): string {
  if (times.length === 0) return "";
  return `\n(In it, ${times.map((t) => `"${t.said}" is ${t.time.includes(":") ? t.time : `${t.time} o'clock`} on Day ${t.day}`).join(", ")}.)`;
}
