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

const CURRENCY_OF: Record<string, string> = {
  "€": "EUR", euro: "EUR", euros: "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", r$: "BRL", reais: "BRL",
  $: "USD", dollar: "USD", dollars: "USD", dólares: "USD", dollari: "USD",
};
const UNIT = "R\\$|[€$£¥₹]|[A-Z]{3}(?!\\p{L})|euros?(?!\\p{L})|dollars?(?!\\p{L})|dólares(?!\\p{L})|dollari(?!\\p{L})|reais(?!\\p{L})";
const AMOUNT = new RegExp(`(?:(?<before>${UNIT})\\s?(?<a>\\d[\\d.,]*)|(?<b>\\d[\\d.,]*)\\s?(?<after>${UNIT}))`, "gu");

/** "1,234.50" and "1.234,50" are both 1234.5: the last separator is a decimal one before one or two digits. */
function valueOf(written: string): number {
  const digits = written.replace(/[.,]+$/, "");
  const cents = /[.,](\d{1,2})$/.exec(digits);
  const whole = (cents ? digits.slice(0, cents.index) : digits).replace(/[.,]/g, "");
  return Number(whole) + (cents ? Number(`0.${cents[1]}`) : 0);
}

// For one of them, or for a group of up to eight, rounded.
const agrees = (stated: number, perPerson: number, extras: boolean): boolean =>
  (extras && stated >= perPerson * 0.85) || [1, 2, 3, 4, 5, 6, 7, 8].some((n) => Math.abs(stated - n * perPerson) <= 0.15 * n * perPerson);

/** "Day 1 is 60 EUR, Day 2 is 71 EUR, bringing the total to 131 EUR": the part with the total, when every day is listed. */
function afterEachDay(sentence: string, days: number): string {
  const listed = new Set([...sentence.matchAll(/(?<!\p{L})(?:day|giorno|día|dia)\s+(\d+)/giu)].map((m) => m[1]));
  if (days === 0 || listed.size < days) return sentence;
  return sentence.split(/[,;:]\s+/).filter((part) => TOTAL.test(part)).join(", ");
}

function givesWrongTotal(whole: string, costs: PlanCosts, told: ReadonlySet<string>): boolean {
  const sentence = afterEachDay(whole, costs.perDay.length);
  if (/\?\s*$/.test(sentence) || !TOTAL.test(sentence) || ONE_DAY.test(sentence)) return false;
  const known = new Map([[costs.currency, costs.total], ...(costs.shown ? [[costs.shown.currency, costs.shown.total] as const] : [])]);
  const stated = [...sentence.matchAll(AMOUNT)].flatMap(({ groups }) => {
    const written = groups?.a ?? groups?.b ?? "";
    const unit = groups?.before ?? groups?.after ?? "";
    // Their own figure said back ("your 500 EUR total") is no sum of the plan's.
    if (numbersIn(written).every((n) => told.has(n))) return [];
    const perPerson = known.get(CURRENCY_OF[unit.toLowerCase()] ?? unit);
    return perPerson ? [{ amount: valueOf(written), perPerson }] : [];
  });
  return stated.length > 0 && !stated.some(({ amount, perPerson }) => agrees(amount, perPerson, EXTRAS.test(sentence)));
}

/** The reply without its sentences that give the plan a total its prices don't add up to. `theirs`: what they wrote. */
export function withoutWrongTotals(reply: string, costs: PlanCosts | null | undefined, theirs: string): string {
  if (!costs || !TOTAL.test(reply)) return reply;
  const told = new Set(numbersIn(theirs));
  let wrong = false;
  const kept = reply
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?…])\s+/)
        .filter((sentence) => {
          const gone = givesWrongTotal(sentence.trim(), costs, told);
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
