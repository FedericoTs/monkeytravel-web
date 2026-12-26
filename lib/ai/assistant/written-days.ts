/**
 * The days of a plan the traveller wrote themselves and pasted in: "Day 1: Colosseum, Roman Forum Day 2: Vatican
 * Museums", "Apr 3 - Colosseum Apr 4 - Vatican Museums". A long one came back with its first days only, or with the
 * later ones a day off from miscounted dates, and one with a day less than the trip was taken for a shorter trip. Read
 * here, it goes to the model by the trip's days (edit-prompt.ts), and the engine asks for the days still missing and
 * keeps the trip's length (engine.ts).
 */
import type { AssistInput } from "./edit-prompt";
import { withDays } from "./fewer-days";

/** A day as a heading: "day 3:", "day 3 (Saturday) -", "giorno 3." Not a span ("day 3 - day 5", "day 3 - 5"). */
const HEADING = /\b(?:day|dia|giorno) (\d{1,2})\s*(?:\([^)]{0,40}\)\s*)?[:.\-–—|](?!\s*(?:day |dia |giorno )?\d)/g;
/** Fewer headed days than this are a change to those days, not a plan. */
const A_PLAN = 3;

export interface WrittenDay {
  day: number;
  /** What they wrote under it, in plain text (lower case, no accents). */
  text: string;
}

/** The trip's days that the message gives a plan of its own, in order; none when it isn't a plan written day by day. */
export function writtenDays(input: Pick<AssistInput, "message" | "days" | "startDate">): WrittenDay[] {
  const said = withDays(input);
  const own = new Set(input.days.map((d) => d.day_number));
  const headings = [...said.matchAll(HEADING)];
  const written = new Map<number, string>();
  headings.forEach((heading, i) => {
    const day = Number(heading[1]);
    const text = said.slice(heading.index + heading[0].length, headings[i + 1]?.index).replace(/\s+/g, " ").trim();
    if (own.has(day) && text) written.set(day, [written.get(day), text].filter(Boolean).join(" "));
  });
  if (written.size < A_PLAN) return [];
  return [...written].map(([day, text]) => ({ day, text })).sort((a, b) => a.day - b.day);
}

/** Their plan by the trip's days, for the model, under the message. */
export function writtenDaysLines(written: WrittenDay[]): string {
  if (written.length === 0) return "";
  return `(It is a plan of their own. By the trip's days:\n${written.map(({ day, text }) => `Day ${day}: ${text}`).join("\n")}\nPut each day's places on that day.)\n`;
}
