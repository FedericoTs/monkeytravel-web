/**
 * Whether a shorter trip was asked for, read with the trip's own dates. An answer that cuts a day nobody asked to cut is
 * turned down (engine.ts), and a day can be named by its date: "take out 16 feb", "16 feb" after "which day to take
 * out?", or "we fly home on 30 December", the trip's new last day.
 */
import { addIsoDays } from "@/lib/dates/iso-date";
import type { AssistInput } from "./edit-prompt";
import { isConfirmation } from "./honesty";
import { asksForFewerDays } from "./message-asks";
import { tripDatesAsDays } from "./trip-dates";

type Asked = Pick<AssistInput, "message" | "history" | "days" | "startDate">;

/** A message that is only a day of the trip, with a short word or two around it: "day 3", "the day 3 please". */
const ONLY_A_DAY = /^[^a-z\d]*(?:[a-z]{1,4}\s+){0,2}(?:day|dia|giorno)\s+(\d{1,2})[^a-z\d]*(?:please|thanks|por favor|per favore|grazie|gracias|obrigad[oa])?[^a-z\d]*$/;

/** Going home, or staying until, a day: the trip's last one. On plain text, without accents. */
const LAST_DAY_SAID =
  /\b(?:return\w*|back|home|leav(?:e|es|ing)|depart\w*|until|till|last day|volv\w*|vuelv\w*|vuelta|regres\w*|hasta|salimos|ultimo dia|torn\w*|ritorn\w*|rientr\w*|ripart\w*|partiamo|fino|ultimo giorno|volt\w*|partimos|saimos|ate)\b[^.?!\n]{0,24}?\bday (\d{1,2})\b/;

/** The message in plain text, each date of the trip said as its day ("day 3"). */
export const withDays = ({ message, days, startDate }: Omit<Asked, "history">) =>
  tripDatesAsDays(message, days.map((d, i) => d.date || (startDate ? (addIsoDays(startDate, i) ?? "") : "")));

/** Whether the planner's last message offered fewer days, or asked which day to take out. */
const offeredFewer = ({ history }: Asked): boolean => {
  const last = history?.at(-1);
  return last?.role === "assistant" && asksForFewerDays(last.text);
};

/**
 * Whether they ask for a shorter trip, or say yes to one offered. `tripLength`: the days the answer gives the trip,
 * which a last day they name must agree with.
 */
export function asksForShorterTrip(input: Asked, tripLength?: number): boolean {
  if (asksForFewerDays(input.message)) return true;
  const offered = offeredFewer(input);
  if (offered && isConfirmation(input.message)) return true;
  const said = withDays(input);
  if (asksForFewerDays(said) || (offered && ONLY_A_DAY.test(said))) return true;
  const last = Number(LAST_DAY_SAID.exec(said)?.[1] ?? 0);
  return tripLength === undefined ? last > 0 && last < input.days.length : last === tripLength;
}

/**
 * Whether the day they take out, by its date, is the first: the trip then starts later, and only new dates do that. A
 * day less with the same start would end the trip a day early instead.
 */
export function dropsFirstDate(input: Asked): boolean {
  if (asksForFewerDays(input.message)) return false;
  const said = withDays(input);
  if (said.match(/\bday \d{1,2}\b/g)?.join() !== "day 1") return false;
  return asksForFewerDays(said) || (offeredFewer(input) && ONLY_A_DAY.test(said));
}
