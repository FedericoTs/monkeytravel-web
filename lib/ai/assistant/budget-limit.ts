import type { PlanCosts } from "./plan-costs";
import { CURRENCY_OF, valueOf } from "./total-claims";

/**
 * The most the traveller says they'd spend on the trip ("my budget is 150 euros", "under 5k", "máximo 160 €"), and
 * whether a plan goes over it. The plan's sum is for one person, without hotels or flights: when that alone is more than
 * the figure they gave, the trip is over it however they meant it (each or together, all in or not). Pure.
 */
export interface Limit {
  amount: number;
  /** As they wrote it, or null for a bare number: the currency they see prices in. */
  currency: string | null;
}

const L = "\\p{L}";
/** A currency as a traveller types it: its sign, its name, or its code in any case. */
const UNIT =
  `R\\$|[€$£¥₹]|(?<![${L}])(?:euros?|dollars?|dólares|dolares|dollari|reais|rupees|rs|usd|eur|gbp|inr|aud|cad|nzd|sgd|hkd|jpy|cny|krw|thb|idr|myr|php|vnd|twd|aed|zar|chf|` +
  `sek|nok|dkk|pln|czk|huf|try|mxn|brl|ars|clp|cop|pen)(?![${L}])`;
const CODE_OF: Record<string, string> = { ...CURRENCY_OF, dolares: "USD", rupees: "INR", rs: "INR" };
const BUDGET = `(?<![${L}])(?:budget|presupuesto|orçamento|orcamento)(?![${L}])`;
const AT_MOST =
  `(?<![${L}])(?:under|below|less\\s+than|at\\s+most|no\\s+more\\s+than|max(?:imum)?|tops|menos\\s+de|por\\s+debajo\\s+de|como\\s+mucho|no\\s+m[aá]s\\s+de|` +
  `m[aá]ximo|meno\\s+di|sotto\\s+(?:i|gli)|al\\s+massimo|massimo|non\\s+pi[uù]\\s+di|abaixo\\s+de|n[aã]o\\s+mais\\s+(?:de|que))(?![${L}])`;
const THOUSAND = `k|mil|mila`;
// "€150", "150 euros", "5k", "INR 15k"; a bare number stands before nothing it could count ("under 2 hours", "max 3 stops").
const AMOUNT = new RegExp(
  `(?<![\\d.,:${L}])(?:(?<before>${UNIT})\\s?)?(?<n>\\d[\\d.,]*)(?:\\s?(?<k>${THOUSAND})(?![${L}]))?(?:\\s?(?<after>${UNIT}))?` +
    `(?!\\s*[:%°\\d]|\\s*(?!(?:per|each|every|in|for|total|pp|or|max|tops|budget|al|a|por|en|em|de|no|para|di|ciascuno|cada|and|y|e|please)(?![${L}]))[${L}])`,
  "giu"
);
const SAID_BEFORE = new RegExp(`(?:${BUDGET}|${AT_MOST})[^\\d]*$`, "iu");
const SAID_AFTER = new RegExp(`^\\s*(?:${BUDGET}|${AT_MOST})`, "iu");
/** One day of the trip or one thing in it: the figure isn't the trip's. */
const PART =
  /(?<!\p{L})(?:(?:day|giorno|día|dia)\s+\d|(?:per|a|each|every|al|por|cada)\s+(?:day|night|giorno|notte|día|dia|noche|noite)|daily|nightly|hotels?|hostels?|room|rooms|stay|accommodation|flights?|tickets?|lunch(?:es)?|dinners?|meals?|food|restaurants?|breakfasts?|museums?|alojamiento|hospedaje|hospedagem|vuelos?|voos?|entradas?|ingressos?|almuerzos?|almoços?|cenas?|comidas?|jantar(?:es)?|refeiç\p{L}+|alloggi\p{L}*|vol[oi]|bigliett[oi]|pranz[oi]|cen[ae]|past[oi]|cibo|ristorant[ei]|restaurantes?|muse[oi]s?|museus?)(?!\p{L})/iu;

/** The fewest a bare number may be to be money: near "under" a small one is an age or a count, near "budget" a group. */
const BARE = { budget: 20, atMost: 500 };

/** The sentence's figures, when one is said to be the most they'd spend, right before it or right after. */
function limitsIn(sentence: string): Limit[] {
  if (PART.test(sentence)) return [];
  const bareFrom = new RegExp(BUDGET, "iu").test(sentence) ? BARE.budget : BARE.atMost;
  let said = false;
  const figures = [...sentence.matchAll(AMOUNT)].flatMap((m): Limit[] => {
    const { before, n, k, after } = m.groups!;
    const unit = before ?? after;
    const amount = valueOf(n) * (k ? 1000 : 1);
    if (!(amount > 0) || (!unit && !k && amount < bareFrom)) return [];
    said ||= SAID_BEFORE.test(sentence.slice(Math.max(0, m.index - 40), m.index)) || SAID_AFTER.test(sentence.slice(m.index + m[0].length));
    return [{ amount, currency: unit ? (CODE_OF[unit.toLowerCase()] ?? unit.toUpperCase()) : null }];
  });
  return said ? figures : [];
}

/** The one figure the message gives as the most the trip may cost, or null: none, or more than one. */
export function statedLimit(message: string): Limit | null {
  const found = message.split(/\n|(?<=[.!?…;])\s+/).flatMap(limitsIn);
  const [first] = found;
  return first && found.every((l) => l.amount === first.amount && l.currency === first.currency) ? first : null;
}

const COMES_UNDER =
  /(?<!\p{L})(?:under|below|within|inside|sotto|entro|dentro|(?:por\s+)?debajo|abaixo)(?!\p{L})[^.!?\n]{0,30}?(?:(?<!\p{L})(?:limit|límite|limite)(?!\p{L})|(\d[\d.,]*))/giu;

/** The text of a plan that is over the figure, without its sentences that say it comes under it, line by line. */
export function withoutUnderLimit(text: string, amount: number): string {
  const claims = (sentence: string) => [...sentence.matchAll(COMES_UNDER)].some(([, figure]) => !figure || valueOf(figure) === amount);
  return text
    .split("\n")
    .map((line) => line.split(/(?<=[.!?…])\s+/).filter((s) => !claims(s)).join(" ").trim())
    .filter(Boolean)
    .join("\n");
}

/** How far over the figure the sum has to be to say so: the plan's prices are estimates. */
const CLOSE = 0.03;

/** The limit in the currency it is compared in, when the plan's activities for one person already cost more; or null. */
export function limitPassed(limit: Limit | null | undefined, costs: PlanCosts | null | undefined): { amount: number; currency: string } | null {
  if (!limit || !costs) return null;
  const shown = costs.shown ?? costs;
  const sum = limit.currency === null || limit.currency === shown.currency ? shown : limit.currency === costs.currency ? costs : null;
  return sum && sum.total > limit.amount * (1 + CLOSE) ? { amount: limit.amount, currency: sum.currency } : null;
}
