import { tripSpanDays } from "@/lib/dates/iso-date";
import { DESTINATION_ALLOWLIST, DESTINATION_MAX_LENGTH, DESTINATION_MIN_LENGTH } from "@/lib/trips/request-limits";

// The gate applies the server's destination rules. Left to the server alone,
// a pasted prompt starts generating and bounces off with an untranslated
// "Destination name too long" behind a Retry button that resends the same text.

export type DestinationProblem = "short" | "long" | "chars";

/** The first of the server's destination rules the text breaks, or null. A route's joined name may be longer. */
export function destinationProblem(destination: string, maxLength = DESTINATION_MAX_LENGTH): DestinationProblem | null {
  if (destination.length < DESTINATION_MIN_LENGTH) return "short";
  if (destination.length > maxLength) return "long";
  if (!DESTINATION_ALLOWLIST.test(destination)) return "chars";
  return null;
}

export type Step1Blocker = DestinationProblem | "too_many_days" | "dates" | "past";

/** What each blocker says, as a key of the wizard's `trips` messages (`days`: the most days). */
export const STEP1_HINT = {
  short: "wizard.step1.hintNeedDestination",
  long: "wizard.step1.destinationTooLong",
  chars: "wizard.step1.destinationInvalidChars",
  too_many_days: "wizard.datePicker.maxDaysLimit",
  dates: "wizard.step1.hintNeedDates",
  past: "wizard.step1.hintPastDates",
} as const satisfies Record<Step1Blocker, string>;

/**
 * What still keeps step 1 from going on: the destination first, then the
 * dates, each as lib/trips/request-validation.ts validateTripParams would
 * refuse it at generate time. The span is day-inclusive (the server's math):
 * at least two days and at most `maxDays`, starting no earlier than `today`,
 * the traveller's own date. Null when nothing does.
 */
export function step1Blocker(
  destination: string,
  startDate: string,
  endDate: string,
  maxDays: number,
  today: string,
  maxLength = DESTINATION_MAX_LENGTH
): Step1Blocker | null {
  const problem = destinationProblem(destination, maxLength);
  if (problem) return problem;
  const span = tripSpanDays(startDate, endDate);
  if (span > maxDays) return "too_many_days";
  if (span < 2) return "dates";
  return startDate < today ? "past" : null;
}
