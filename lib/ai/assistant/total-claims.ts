import { numbersIn } from "@/lib/ai/assistant/honesty";
import type { PlanCosts } from "@/lib/ai/assistant/plan-costs";

/**
 * A total the reply gives for the plan ("about 300 EUR in total for two") that the plan's own prices don't add up to.
 * The model adds the stops up itself, or fits the sum to the budget it was given. Pure.
 */

const TOTAL = /(?<!\p{L})(?:total(?:s|ly|es|i|e)?|altogether|in\s+all|overall|complessiv\p{L}+|em\s+tudo|en\s+todo)(?!\p{L})/iu;

// A total of one day, or of each, isn't the plan's.
const ONE_DAY =
  /(?<!\p{L})(?:(?:day|giorno|día|dia)\s+\d|(?:per|a|each|every)\s+(?:day|night)|daily|nightly|al\s+(?:giorno|día)|a\s+notte|por\s+(?:día|dia|noche|noite)|(?:diari|giornalier)\p{L}+)/iu;

// Costs the plan doesn't price: a total with them in it can be higher than its stops, never lower.
const EXTRAS =
  /(?<!\p{L})(?:hotels?|hostels?|accommodation|lodging|flights?|trains?|transport\p{L}*|alojamiento|hospedaje|hospedagem|alloggi\p{L}*|vuelos?|vol[oi]|voos?|tren(?:es|i|o)?|trens?|trasport\p{L}*)(?!\p{L})/iu;

export const CURRENCY_OF: Record<string, string> = {
  "€": "EUR", euro: "EUR", euros: "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", r$: "BRL", reais: "BRL",
  $: "USD", dollar: "USD", dollars: "USD", dólares: "USD", dollari: "USD",
};
const UNIT = "R\\$|[€$£¥₹]|[A-Z]{3}(?!\\p{L})|euros?(?!\\p{L})|dollars?(?!\\p{L})|dólares(?!\\p{L})|dollari(?!\\p{L})|reais(?!\\p{L})";
const AMOUNT = new RegExp(`(?:(?<before>${UNIT})\\s?(?<a>\\d[\\d.,]*)|(?<b>\\d[\\d.,]*)\\s?(?<after>${UNIT}))`, "gu");

/** "1,234.50" and "1.234,50" are both 1234.5: the last separator is a decimal one before one or two digits. */
export function valueOf(written: string): number {
  const digits = written.replace(/[.,]+$/, "");
  const cents = /[.,](\d{1,2})$/.exec(digits);
  const whole = (cents ? digits.slice(0, cents.index) : digits).replace(/[.,]/g, "");
  return Number(whole) + (cents ? Number(`0.${cents[1]}`) : 0);
}

/** How far from the plan's own sum a rounded figure may be, and how far when they have a budget to keep to. */
const ROUNDED = 0.15;
export const TO_A_BUDGET = 0.03;

// For one of them, or for a group of up to eight, rounded.
const agrees = (stated: number, perPerson: number, extras: boolean, within: number): boolean =>
  (extras && stated >= perPerson * (1 - within)) || [1, 2, 3, 4, 5, 6, 7, 8].some((n) => Math.abs(stated - n * perPerson) <= within * n * perPerson);

/** "Day 1 is 60 EUR, Day 2 is 71 EUR, bringing the total to 131 EUR": the part with the total, when every day is listed. */
function afterEachDay(sentence: string, days: number): string {
  const listed = new Set([...sentence.matchAll(/(?<!\p{L})(?:day|giorno|día|dia)\s+(\d+)/giu)].map((m) => m[1]));
  if (days === 0 || listed.size < days) return sentence;
  return sentence.split(/[,;:]\s+/).filter((part) => TOTAL.test(part)).join(", ");
}

/** The plan's totals a sentence gives, each beside what the plan's prices add up to in that currency. */
function totalsIn(sentence: string, costs: PlanCosts, told: ReadonlySet<string>): { amount: number; perPerson: number }[] {
  if (/\?\s*$/.test(sentence) || !TOTAL.test(sentence) || ONE_DAY.test(sentence)) return [];
  const known = new Map([[costs.currency, costs.total], ...(costs.shown ? [[costs.shown.currency, costs.shown.total] as const] : [])]);
  return [...sentence.matchAll(AMOUNT)].flatMap(({ groups }) => {
    const written = groups?.a ?? groups?.b ?? "";
    const unit = groups?.before ?? groups?.after ?? "";
    // Their own figure said back ("your 500 EUR total") is no sum of the plan's.
    if (numbersIn(written).every((n) => told.has(n))) return [];
    const perPerson = known.get(CURRENCY_OF[unit.toLowerCase()] ?? unit);
    return perPerson ? [{ amount: valueOf(written), perPerson }] : [];
  });
}

function givesWrongTotal(whole: string, costs: PlanCosts, told: ReadonlySet<string>, within: number): boolean {
  const sentence = afterEachDay(whole, costs.perDay.length);
  const stated = totalsIn(sentence, costs, told);
  return stated.length > 0 && !stated.some(({ amount, perPerson }) => agrees(amount, perPerson, EXTRAS.test(sentence), within));
}

// "- Day 2: ~45 EUR", the whole line: a day's cost and nothing else.
const DAY_COST = new RegExp(
  `^(?<lead>\\s*(?:[-•*]\\s*)?(?:day|giorno|día|dia)\\s+(?<day>\\d+)\\s*[:–—-]\\s*(?:about|around|circa|unos|cerca\\s+de|[~≈])?\\s*)(?:(?<before>${UNIT})\\s?(?<a>\\d(?:[\\d.,]*\\d)?)|(?<b>\\d(?:[\\d.,]*\\d)?)\\s?(?<after>${UNIT}))(?<rest>[^\\d]*)$`,
  "iu",
);

/** A list of what days cost, "- Day 2: 45 EUR" on lines of their own, with the plan's figures where one is wrong. */
export function withRightDayCosts(reply: string, costs: PlanCosts): string {
  const lines = reply.split("\n").map((line) => {
    const g = DAY_COST.exec(line)?.groups;
    if (!g) return { line };
    const unit = g.before ?? g.after;
    const code = CURRENCY_OF[unit.toLowerCase()] ?? unit;
    const inCode = costs.shown?.currency === code ? costs.shown : costs.currency === code ? costs : null;
    const right = inCode?.perDay.find((d) => d.day === Number(g.day))?.amount;
    if (right === undefined) return { line };
    const amount = valueOf(g.a ?? g.b);
    return { line, amount, right, fixed: `${g.lead}${g.before ? `${unit}${right}` : `${right} ${unit}`}${g.rest}` };
  });
  // The same list for two of them is right too.
  const wrong = (n: number) => lines.some((l) => l.right !== undefined && Math.abs(l.amount - n * l.right) > TO_A_BUDGET * n * l.right);
  return [1, 2, 3, 4, 5, 6, 7, 8].every(wrong) ? lines.map((l) => l.fixed ?? l.line).join("\n") : reply;
}

/** Whether the reply gives the plan's total: a sum in the plan's currency, not one day's and not their own figure. */
export function givesTotal(reply: string, costs: PlanCosts, theirs: string): boolean {
  const told = new Set(numbersIn(theirs));
  return reply.split(/\n|(?<=[.!?…])\s+/).some((sentence) => totalsIn(sentence.trim(), costs, told).length > 0);
}

/** The reply without its sentences that give the plan a total its prices don't add up to. `theirs`: what they wrote. */
export function withoutWrongTotals(reply: string, costs: PlanCosts | null | undefined, theirs: string, within: number = ROUNDED): string {
  if (!costs || !TOTAL.test(reply)) return reply;
  const told = new Set(numbersIn(theirs));
  let wrong = false;
  const kept = reply
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?…])\s+/)
        .filter((sentence) => {
          const gone = givesWrongTotal(sentence.trim(), costs, told, within);
          wrong ||= gone;
          return !gone;
        })
        .join(" ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n");
  return wrong ? kept : reply;
}
