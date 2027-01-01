/**
 * What the traveller reads about the change the edit engine prepared.
 */

import {
  announcedButMissing,
  announcesProposal,
  claimedTripDays,
  claimsLongerTrip,
  daysLeftNote,
  daysNotAddedNote,
  hasFigures,
  replyLanguage,
  takesOutNote,
  listMissingNote,
  fixedKeptNote,
  shortestStopNote,
  cityKeptNote,
  cityMovedNote,
  notRepeatedNote,
  dayCountNote,
  dayCountReply,
  startsLaterReply,
  tripCapReply,
  type TripSpan,
  travelTimesNote,
  travelTimesFitNotes,
  sunsetMovedNote,
  hoursNote,
  notAppliedLead,
  claimsItineraryChange,
  handsOverOnSavedTrip,
  lengthUnchangedNote,
  lockedDayReply,
  missingAnswerReply,
  costsNowReply,
  overLimitReply,
  planCostsReply,
  uncoveredDaysNote,
  wizardFallbackReply,
  wizardNothingChangedReply,
  wizardNothingKeptReply,
  wizardChildrenReply,
  gettingAroundReply,
  claimsToRemember,
  withoutDanglingLead,
  elsewhereNote,
  budgetUncheckedReply,
  claimsBudgetFit,
  withoutBudgetClaims,
} from "@/lib/ai/assistant/honesty";
import { type PlanCosts } from "@/lib/ai/assistant/plan-costs";
import { givesTotal, TO_A_BUDGET, withoutWrongTotals, withRightDayCosts } from "@/lib/ai/assistant/total-claims";
import { limitPassed, withoutUnderLimit, type Limit } from "./budget-limit";
import { daysMentioned } from "@/lib/ai/assistant/day-target";
import { currencySwitchedNote, withoutCurrencyTalk } from "@/lib/ai/assistant/currency-request";
import type { PlacesAway } from "./city-days";
import type { DayEdit } from "./edit-validation";
import { nameTokens, ownWords, sameWord } from "./saved-activities";
import { TELLS_TIME } from "./message-asks";
import type { OutsideTravelTimes, TravelTimesFit } from "./travel-times";
import type { SunsetMove } from "./sunset-edits";
import type { HoursChange } from "./hours-edits";

// "Moved", "updated", "aggiornato", "cambiado", "alterado": the words a reply says a thing changed with.
const CHANGED_WORDS =
  /(?<![\p{L}])(?:mov\p{L}*|chang\p{L}*|updat\p{L}*|shift\p{L}*|reschedul\p{L}*|spost\p{L}*|aggiorn\p{L}*|cambi\p{L}*|modific\p{L}*|impost\p{L}*|actualiz\p{L}*|ajust\p{L}*|mud\p{L}*|alter\p{L}*|atualiz\p{L}*)(?![\p{L}])/iu;

// A clock time as a reply writes one: "19:00", "15.00", "9h30", "5 pm".
const CLOCK_IN_TEXT = /(?<![\p{L}\p{N}])(?:(\d{1,2})[:.h](\d{2})(?![\p{N}])|(\d{1,2})\s*([ap])\.?m\.?(?![\p{L}]))/giu;

/** The clock times a text gives, as HH:MM. */
function clockTimesIn(text: string): string[] {
  return [...text.matchAll(CLOCK_IN_TEXT)].map((m) => {
    const hours = m[1] !== undefined ? Number(m[1]) : (Number(m[3]) % 12) + (m[4]?.toLowerCase() === "p" ? 12 : 0);
    return `${String(hours).padStart(2, "0")}:${m[2] ?? "00"}`;
  });
}

/**
 * The text without its sentences that say a fixed plan the rule kept now has another time ("I've moved your flight
 * to 19:00", "Ho aggiornato l'orario del check-in alle 15:00", "a relaxed afternoon before your 19:00 flight"): a
 * sentence that names the plan (its first own word, "flight", "check") and either says something changed with a
 * time, or gives it a time it doesn't keep. A sentence that names it at its own time ("before your 15:00 flight")
 * stays.
 */
export function withoutFixedPlanClaims(text: string, kept: Array<{ names: string[]; times?: string[] }>, destination?: string): string {
  const heads = kept.flatMap((k) => k.names.map((name) => ownWords(name, destination)[0])).filter((w): w is string => Boolean(w));
  const keptTimes = kept.flatMap((k) => k.times ?? []);
  const claims = (sentence: string) => {
    const said = nameTokens(sentence);
    if (!heads.some((head) => said.some((s) => sameWord(head, s)))) return false;
    const times = clockTimesIn(sentence);
    return (CHANGED_WORDS.test(sentence) && TELLS_TIME.test(sentence)) || (keptTimes.length > 0 && times.some((t) => !keptTimes.includes(t)));
  };
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !claims(sentence))
    .join(" ")
    .trim();
}

// A diet, in the four languages.
const A_DIET = /(?<!\p{L})(?:vegetarian\p{L}*|vegan\p{L}*|veggie|halal|kosher|gluten|glutine)(?!\p{L})/iu;
// "Not confirmed", "non sono confermati", "in their name": what a reply says of places nobody has checked.
const VOUCHED = /(?<!\p{L})(?:(?:un)?confirm\p{L}*|conferm\p{L}*|verif\p{L}*|guarant\p{L}*|garant\p{L}*|name|names|nombres?|nom[ei]|nomes)(?!\p{L})/iu;

/** The days a reply says it changes: "only Green Bowl (Day 7) is confirmed vegetarian" says where a place is, no more. */
export function daysChangedIn(text: string): number[] {
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  return daysMentioned(sentences.filter((s) => !(A_DIET.test(s) && VOUCHED.test(s))).join("\n"));
}

/** A place, and the day of the plan that has it. */
export type PlaceOnDay = { name: string; day: number };

const DAY_WORD: Record<string, string> = { en: "Day", es: "Día", it: "Giorno", pt: "Dia" };

/** One line per changed day, from the edits' own summaries. */
/** The reply with what the plan costs: after its words, before a list left without them. */
function withCosts(text: string, costs: string): string {
  if (!text) return costs;
  if (/^[-•*]\s/.test(text)) return `${costs}\n${text}`;
  return `${text}${/\n[-•*]\s[^\n]*$/.test(text) ? "\n" : " "}${costs}`;
}

/** The reply says itself that the plan is over what they'd spend. */
const SAYS_OVER =
  /(?<!\p{L})(?:(?:still|slightly|a\s+(?:bit|little))\s+(?:over|above|more\s+than)|exceeds?|(?:por\s+)?encima\s+de|supera|sigue\s+pasando|(?:al\s+di\s+)?sopra|oltre|acima\s+d[eo]|ultrapassa)(?!\p{L})/iu;

function daySummaries(locale: string | undefined, edits: DayEdit[]): string {
  const word = DAY_WORD[locale ?? "en"] ?? DAY_WORD.en;
  return edits
    .filter((e) => e.summary.trim())
    .map((e) => `- ${word} ${e.day_number}: ${e.summary.trim()}`)
    .join("\n");
}

/**
 * What the traveller reads. The model's words are kept only when they match
 * what was actually prepared (pure; unit-tested).
 */
export function composeReply(p: {
  reply: string;
  edits: DayEdit[];
  tripLength?: number;
  /** Fixed plans, by day, that the reply moved or took out: they stay as they were. */
  lockedDays: { dayNumber: number; names: string[]; times?: string[] }[];
  lengthRefused: boolean;
  locale?: string;
  /** The trip's place, whose words name none of its stops. */
  destination?: string;
  currentDays: number;
  currency?: string;
  /** The page applies the edits on arrival, so "I've updated…" will be true. */
  autoApplied?: boolean;
  /** The page says itself that the change waits for its button. */
  ownLead?: boolean;
  /** The plan's activity costs, for an announced total that never came. */
  costs?: PlanCosts | null;
  /** The same, once the change is made. */
  costsAfter?: PlanCosts | null;
  /** They asked to spend less, and the plan's prices can be added up: the reply says what it comes to now. */
  askedCheaper?: boolean;
  /** The most they said the trip may cost, in this message. */
  limit?: Limit | null;
  /** Days the change concerns that could not be prepared in time. */
  daysLeft?: number[];
  /** The change is about every day of the trip: they asked for that, or the reply says it is. */
  wholeTrip?: boolean;
  /** New days of a longer trip that could not be prepared in time. */
  notAdded?: number[];
  /** Changed days that still plan past an arrival or a departure. */
  outsideTimes?: OutsideTravelTimes[];
  /** Visits kept inside their places' hours in code, or named outside them (hours-edits.ts). */
  hoursChanges?: HoursChange[];
  /** Stops for the sunset moved to their day's sunset in code (sunset-edits.ts). */
  sunsetMoves?: SunsetMove[];
  /** Changed days held to an arrival or a departure in code: what moved, was cut or came out. */
  timesFitted?: TravelTimesFit[];
  /** The traveller asked for a longer trip. */
  askedForMoreDays?: boolean;
  /** Activities the change takes out that the traveller didn't ask to remove. */
  takenOut?: string[];
  /** Places of a list they asked to add that the change doesn't hold. */
  listMissing?: string[];
  /** Places are offered for the whole trip; the page plans the one picked. */
  offersElsewhere?: boolean;
  /** The trip's length from its dates: the reply gave another, or a cut nobody asked for was turned down. */
  dayCount?: TripSpan;
  /** The cut turned down took out the trip's first date: new dates do that. */
  startsLater?: boolean;
  /** Places of another city taken off a city's days. */
  cityKept?: PlacesAway[];
  /** Places of another city the change moved from a day of the wrong one to days of their own. */
  cityMoved?: PlacesAway[];
  /** Places other days keep that the change doesn't repeat, though the reply may name them, with the day that keeps each. */
  notRepeated?: PlaceOnDay[];
  /** Places of their list the change puts on none of its days, with the day of the plan that has each. */
  listedHeld?: PlaceOnDay[];
  /** The reply wanted more days than a trip may have (max), on a trip of `days`: none were added. */
  tripCap?: { max: number; days: number };
  /** Stops asked for shorter than a stop can be, set to the shortest. */
  shortest?: string[];
  /** The reply says the plan fits their budget with no figure but theirs (honesty.ts unshownBudgetClaim). */
  budgetUnshown?: boolean;
  /** What the traveller wrote, whose own figures said back aren't sums of the plan's. */
  theirs?: string;
  /** On the trip page, they asked how they get between stops (getting-around.ts), which its switch sets. */
  aboutGettingAround?: boolean;
  /** In the planner, the message told who's coming with children in it (children-coming.ts). */
  childrenComing?: boolean;
}): string {
  const prepared = p.edits.length > 0 || p.tripLength !== undefined;
  // Notes join the reply, in its language: a Spanish message about a plan
  // made in English got a Spanish reply with an English note.
  const locale = replyLanguage(p.reply) ?? p.locale;

  // A currency request is answered by the page switching currency; the model
  // cannot change it and used to reply "already in euros" regardless.
  if (p.currency && !prepared) {
    const kept = withoutCurrencyTalk(p.reply);
    const rest = kept && !claimsItineraryChange(kept) ? `${kept} ` : "";
    return `${rest}${currencySwitchedNote(locale, p.currency)}`;
  }

  // Other places for the whole trip are offered, not planned: a reply that
  // says the trip already moved gives way to what the buttons do.
  if (p.offersElsewhere && !prepared) {
    return p.reply && !claimsItineraryChange(p.reply) ? p.reply : elsewhereNote(locale);
  }

  // "You're totally right, 8 days" for 9 days of dates, or a day cut nobody asked
  // for: the count from the dates instead.
  if (p.dayCount && !prepared) return p.startsLater ? startsLaterReply(locale, p.dayCount) : dayCountReply(locale, p.dayCount);

  // "Here is the new Day 15, ready to save" on a trip at its longest: say so,
  // and what can be done instead.
  if (p.tripCap && !prepared) return tripCapReply(locale, p.tripCap.max, p.tripCap.days);

  // A change only to a fixed plan, which stays as it was: the model's "I've
  // moved your flight" would be worse than the bug. Say what happened.
  if (p.lockedDays.length > 0 && !prepared) {
    const d = p.lockedDays[0];
    return lockedDayReply(locale, d.dayNumber, d.names);
  }
  if (!prepared) {
    // Nothing prepared, so nothing may be claimed or handed over
    // (lib/ai/assistant/honesty).
    // On the saved trip's page (ownLead), "ready to save" can only mean a change.
    const claimsChange = claimsItineraryChange(p.reply) || announcesProposal(p.reply) || (p.ownLead === true && handsOverOnSavedTrip(p.reply));
    // "I've switched you to public transport" or "noted, no car": the page's switch is what does that.
    if (p.aboutGettingAround && !p.lengthRefused && (claimsChange || claimsToRemember(p.reply))) return gettingAroundReply(locale);
    // Told children are coming, with nothing changed: the planner's "Who's coming?" plans for them.
    if (p.childrenComing && !p.lengthRefused && (claimsChange || claimsToRemember(p.reply))) return wizardChildrenReply(locale);
    if (p.lengthRefused || claimsChange) return wizardNothingChangedReply(locale);
    // "I've noted that your trip starts from Toronto" kept nothing: only the last few messages come back.
    if (claimsToRemember(p.reply)) return wizardNothingKeptReply(locale);
    // "We're keeping it well under your budget", worked out from nothing: say
    // it wasn't checked, and give the plan's own figure.
    if (p.budgetUnshown) return budgetUncheckedReply(locale, p.costs ?? null);
    // "Here is the total…" with no total: give the plan's own figures instead,
    // unless figures came before an announcement that ends the reply.
    const missing = announcedButMissing(p.reply);
    if (missing) {
      const before = withoutDanglingLead(p.reply);
      if (before !== p.reply.trim() && hasFigures(before)) return before;
      return missing === "cost" && p.costs ? planCostsReply(locale, p.costs) : missingAnswerReply(locale);
    }
    // "It comes to about 300 EUR in total", when the plan's prices add up to more: its own figure instead.
    const honest = withoutWrongTotals(p.reply, p.costs, p.theirs ?? "");
    if (p.costs && honest !== p.reply) return [honest, planCostsReply(locale, p.costs)].filter(Boolean).join(" ");
    return p.reply || wizardFallbackReply(locale, false);
  }

  // "I've moved your flight to 19:00" beside a flight the rule kept at 15:00: that sentence goes (the note below says
  // what stayed), and what each day now does stands in when it was all the reply said.
  const reply = p.lockedDays.length > 0 ? withoutFixedPlanClaims(p.reply, p.lockedDays, p.destination) : p.reply;
  let text = reply || p.edits.map((e) => e.summary).filter(Boolean).join(" ") || wizardFallbackReply(locale, true);
  // Next to a currency switch, the model's "the plan is already in EUR" goes;
  // the prices of the change stay.
  if (p.currency) text = withoutCurrencyTalk(text, true) || text;
  // "Closer to your 150 EUR budget" on a plan that comes to more: its sum now and before. One changed day is about that
  // day ("a cheaper lunch"), and a shorter trip's days are still in the sum.
  const after = p.costsAfter ?? null;
  // Still more than the most they said they'd spend, whatever changed: said beside the sum, and nothing says it fits.
  const passed = p.askedCheaper === true && p.tripLength === undefined ? limitPassed(p.limit, after) : null;
  const over = passed ? overLimitReply(locale, passed) : "";
  const cheaper = p.askedCheaper === true && p.tripLength === undefined && (p.edits.length > 1 || p.currentDays === 1 || !!over);
  const costs = after ? [cheaper ? costsNowReply(locale, p.costs, after) : planCostsReply(locale, after), over].filter(Boolean).join(" ") : "";
  if (passed) text = withoutUnderLimit(withoutBudgetClaims(text), passed.amount);
  if (cheaper && after) text = withRightDayCosts(text, after);
  // "Here's how the revised costs look:" and nothing after it: the figures,
  // from the plan as changed, or what each day now does.
  const missing = announcedButMissing(text);
  if (missing) {
    const answer = missing === "cost" && costs ? costs : daySummaries(locale, p.edits);
    text = [withoutDanglingLead(text), answer].filter(Boolean).join("\n") || wizardFallbackReply(locale, true);
  }
  // The change stays; a claim beside it that it fits their budget, worked out
  // from nothing, gives way to the changed plan's own figure.
  if (p.budgetUnshown) {
    text = withCosts(withoutBudgetClaims(text), cheaper && costs ? costs : budgetUncheckedReply(locale, after));
  }
  // A total the changed plan's prices don't add up to gives way to theirs, and with it a claim that it fits a budget.
  const honest = withoutWrongTotals(text, after, p.theirs ?? "", cheaper ? TO_A_BUDGET : undefined);
  if (after && honest !== text) {
    text = claimsBudgetFit(honest)
      ? withCosts(withoutBudgetClaims(honest), cheaper ? costs : budgetUncheckedReply(locale, after))
      : withCosts(honest, costs);
  }
  if (cheaper && after && !text.includes(costs)) {
    if (!givesTotal(text, after, p.theirs ?? "")) text = withCosts(text, costs);
    else if (over && !SAYS_OVER.test(text)) text = withCosts(text, over);
  }
  // The reply names days the edit doesn't include (a "swap" with one side
  // missing, "all 13 days" with five changed): say so rather than let the Apply card look like the whole of it.
  const covered = p.edits.map((e) => e.day_number);
  const removed =
    p.tripLength !== undefined && p.tripLength < p.currentDays
      ? Array.from({ length: p.currentDays - p.tripLength }, (_, i) => p.tripLength! + 1 + i)
      : [];
  const left = p.daysLeft ?? [];
  const notAdded = p.lengthRefused ? [] : (p.notAdded ?? []);
  // A number past the trip's last day is no day of it to ask for.
  const lastDay = Math.max(p.currentDays, p.tripLength ?? 0);
  const everyDay = p.wholeTrip ? Array.from({ length: p.currentDays }, (_, i) => i + 1) : [];
  const uncovered = [...new Set([...daysChangedIn(text), ...everyDay])].filter(
    (n) => n <= lastDay && !covered.includes(n) && !removed.includes(n) && !left.includes(n) && !notAdded.includes(n),
  );
  if (uncovered.length > 0 && covered.length > 0) text = `${text} ${uncoveredDaysNote(locale, covered, uncovered)}`;
  if (left.length > 0) text = `${text} ${daysLeftNote(locale, left)}`;
  if (notAdded.length > 0) text = `${text} ${daysNotAddedNote(locale, notAdded)}`;
  for (const move of p.sunsetMoves ?? []) text = `${text} ${sunsetMovedNote(locale, move)}`;
  for (const change of p.hoursChanges ?? []) text = `${text} ${hoursNote(locale, change)}`;
  for (const fit of p.timesFitted ?? []) for (const line of travelTimesFitNotes(locale, fit)) text = `${text} ${line}`;
  for (const v of p.outsideTimes ?? []) text = `${text} ${travelTimesNote(locale, v)}`;
  // A reply that gives the trip more days than the change leaves it ("I've
  // updated your trip to have 16 days" on 14 days) says so too.
  const saysLonger =
    p.tripLength === undefined && ((p.askedForMoreDays && claimsLongerTrip(text)) || (claimedTripDays(text) ?? 0) > p.currentDays);
  if (p.lengthRefused || saysLonger) {
    text = `${text} ${lengthUnchangedNote(locale, p.currentDays)}`;
  }
  // "Add a Jameson tour" quietly replaced the Guinness visit: name what goes,
  // unless the reply did ("the Gràcia activities" for "Lunch at Con Gracia"), by
  // the place's own words: "Broadwick Street" doesn't name "Oxford Street".
  const said = nameTokens(text);
  const namedInReply = (name: string) => {
    const words = ownWords(name, p.destination);
    const found = words.filter((w) => said.some((s) => sameWord(w, s))).length;
    return text.toLowerCase().includes(name.toLowerCase()) || (words.length > 0 && found >= words.length / 2);
  };
  const unmentioned = (p.takenOut ?? []).filter((n) => !namedInReply(n));
  if (unmentioned.length > 0) text = `${text} ${takesOutNote(locale, unmentioned)}`;
  // "I've added all ten" with eight in the change: name the two.
  if ((p.listMissing?.length ?? 0) > 0) text = `${text} ${listMissingNote(locale, p.listMissing!)}`;
  // A fixed plan the reply moved or took out is back as the traveller set it.
  for (const d of p.lockedDays) text = `${text} ${fixedKeptNote(locale, d.dayNumber, d.names)}`;
  // "Conduit Court Passage 1 min" is saved at the shortest a stop can be: say so, not "done".
  if ((p.shortest?.length ?? 0) > 0) text = `${text} ${shortestStopNote(locale, p.shortest!)}`;
  if (p.dayCount) text = `${text} ${dayCountNote(locale, p.dayCount)}`;
  // Places of another city that came off a city's days.
  const offCity = new Map<string, { other: string; city: string; names: string[] }>();
  for (const x of p.cityKept ?? []) {
    const key = `${x.other}\n${x.city}`;
    const entry = offCity.get(key) ?? { other: x.other, city: x.city, names: [] };
    entry.names.push(...x.activities.map((a) => a.name));
    offCity.set(key, entry);
  }
  for (const x of offCity.values()) text = `${text} ${cityKeptNote(locale, x.other, x.city, x.names)}`;
  // Places of another city now on days of their own city, unless the reply named them.
  const toCity = new Map<string, string[]>();
  for (const x of p.cityMoved ?? []) toCity.set(x.other, [...(toCity.get(x.other) ?? []), ...x.activities.map((a) => a.name).filter((n) => !namedInReply(n))]);
  for (const [city, names] of toCity) if (names.length > 0) text = `${text} ${cityMovedNote(locale, city, names)}`;
  // A place left on the day that already had it: a copy the reply names for
  // another day, or a place of their list ("…, Chinatown, …" for Day 1 with
  // Chinatown on Day 4), unless the reply already says where it is.
  const already = new Map<number, string[]>();
  for (const x of [...(p.notRepeated ?? []).filter((r) => namedInReply(r.name)), ...(p.listedHeld ?? [])]) {
    if (namedInReply(x.name) && daysMentioned(p.reply).includes(x.day)) continue;
    already.set(x.day, [...new Set([...(already.get(x.day) ?? []), x.name])]);
  }
  for (const [day, names] of [...already].sort(([a], [b]) => a - b)) text = `${text} ${notRepeatedNote(locale, day, names)}`;
  // Told to present an unapplied edit as ready, the model still writes "I've
  // updated…" most of the time: lead with the truth so Apply isn't skipped.
  if (!p.autoApplied && !p.ownLead && claimsItineraryChange(p.reply)) text = `${notAppliedLead(locale)} ${text}`;
  if (p.currency) text = `${text} ${currencySwitchedNote(locale, p.currency)}`;
  return text;
}
