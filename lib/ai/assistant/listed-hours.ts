/**
 * The opening hours we list (lib/ai/known-closings.ts) for the places a traveller's message names, on the trip's
 * days, for the assistant's prompt: told none, a reply planned a visit for the sunset after the place's last entry.
 * The hours step (hours-edits.ts) still checks every changed day.
 */
import { hoursOn, KNOWN_CLOSINGS, shutBy, type OpenHours } from "@/lib/ai/known-closings";
import { formatMinutesToTime } from "@/lib/datetime/format";

/** A day of the trip: its number, the place it is spent in, and its date when known. */
export type HoursDay = { day: number; place: string; date: string | null };

/** At most this many places, so a message listing a dozen sights still gets a short block. */
const MOST_PLACES = 6;

const hoursWords = (hours: OpenHours) =>
  `${formatMinutesToTime(hours.open)} to ${formatMinutesToTime(hours.close)}${
    hours.lastEntry === undefined ? "" : `, last entry ${formatMinutesToTime(hours.lastEntry)}`
  }`;

/**
 * One line per listed place the message names that has hours on a dated day of the trip, in the words the message
 * used, or nothing. Days with the same hours share them; a day it is shut says so. A place listed only for the days
 * it is shut has no line: this block is about hours.
 */
export function listedHoursLines(message: string, days: HoursDay[]): string {
  const lines: string[] = [];
  for (const entry of KNOWN_CLOSINGS) {
    if (lines.length === MOST_PLACES) break;
    const said = entry.hours ? message.match(entry.names)?.[0] : undefined;
    if (!said || entry.notNames?.test(message)) continue;
    const known = days.flatMap(({ day, place, date }) => {
      if (!date || !entry.city.test(place)) return [];
      const hours = hoursOn(entry, date);
      const words = hours ? hoursWords(hours) : shutBy(entry, date) ? "closed" : null;
      return words ? [{ day, place, words }] : [];
    });
    if (known.length === 0) continue;
    const byWords = new Map<string, number[]>();
    for (const { day, words } of known) byWords.set(words, [...(byWords.get(words) ?? []), day]);
    const groups = [...byWords];
    const when =
      groups.length === 1 && known.length === days.length
        ? `every day of the trip: ${groups[0][0]}`
        : groups.map(([words, list]) => `${list.length === 1 ? "Day" : "Days"} ${list.join(", ")}: ${words}`).join("; ");
    lines.push(`- "${said}" (${known[0].place}): ${when}.`);
  }
  if (lines.length === 0) return "";
  return `Opening hours we list for places this message names, in local time: a visit there starts by the last entry and ends by closing, and none is on a day it is closed.\n${lines.join("\n")}\n`;
}
