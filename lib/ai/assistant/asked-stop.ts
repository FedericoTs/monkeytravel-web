/**
 * The stop a message asks for by more than its name. "Füge das am 2. Tag ab 17:30 ein" with a tour's link never holds
 * the English name the plan gives the tour, so the steps that give a repeat another place (change-sights.ts,
 * change-repeats.ts) took the tour they had just asked for. What a change puts at the time they gave, or from their
 * link, is theirs and stays. Pure.
 */
import type { Activity, ItineraryDay } from "@/types";
import { daysMentioned } from "./day-target";
import type { DayEdit } from "./edit-validation";
import { clockTimesIn } from "./message-asks";
import { nameTokens, ownWords, sameWord } from "./saved-activities";

const LINK = /(?:https?:\/\/|www\.)\S+/giu;

/** A link as words: its own, with the accents a browser writes in code. */
function wordsOf(link: string): string[] {
  let text = link;
  try {
    text = decodeURIComponent(link);
  } catch {
    // Cut short while pasting: as written.
  }
  return nameTokens(text.replace(/[^\p{L}\p{N}]+/gu, " "));
}

/**
 * Whether a stop on a changed day is the one they asked for:
 *  - it starts at a time they gave, on the only day the change rewrites or on a day they named. A change of more days
 *    with a time in it ("every day, and we start at 9:00") asks for no stop;
 *  - they pasted a link, and it is all the change adds, or half of its own words are in the link.
 */
export function askedStop(
  days: ItineraryDay[],
  edits: DayEdit[],
  { said, destination }: { said: string; destination: string },
): (stop: Pick<Activity, "name" | "start_time">, day: number) => boolean {
  const links = said.match(LINK) ?? [];
  const times = clockTimesIn(said.replace(LINK, " "));
  const named = daysMentioned(said);
  const inLinks = links.flatMap(wordsOf);
  const had = (day: number, name: string) => !!days.find((d) => d.day_number === day)?.activities?.some((a) => a?.name === name);
  const added = edits.flatMap((e) => e.activities.filter((a) => a.type !== "transport" && !had(e.day_number, a.name)));
  return (stop, day) => {
    if (times.includes(stop.start_time ?? "") && (edits.length === 1 || named.includes(day))) return true;
    if (links.length === 0) return false;
    const words = ownWords(stop.name ?? "", destination);
    const found = words.filter((w) => inLinks.some((l) => sameWord(w, l))).length;
    return added.length === 1 || (words.length > 0 && found >= words.length / 2);
  };
}
