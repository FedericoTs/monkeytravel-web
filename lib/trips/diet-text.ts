/**
 * What a plan's own words say against its diet. A halal or kosher trip's place
 * whose name, description or tips name pork ("Try the braised pork belly") is
 * one the plan itself says does not suit it. Only the plan's text is read:
 * silence proves nothing about a kitchen. Client-safe.
 */
import type { Activity, ItineraryDay } from "@/types";
import type { Diet } from "./diet";

/** The diets that rule pork out. */
const NO_PORK: ReadonlySet<string> = new Set(["halal", "kosher"]);

/** Whether one of the diets rules pork out. */
export const rulesOutPork = (diets: readonly string[] | undefined): boolean => (diets ?? []).some((d) => NO_PORK.has(d));

// In the planner's four languages, accents taken off.
const PORK =
  "(?:pork|bacon|ham|hams|prosciutto|pancetta|guanciale|porchetta|lardo|lard|tonkatsu|tonkotsu|char siu|jamon|jamones|cerdo|cochinillo|lechon|tocino|panceta|maiale|maialino|porco|leitao|presunto|toucinho)";
const OTHER_MEAT =
  "(?:turkey|beef|chicken|lamb|duck|veal|halal|kosher|vegan|vegetarian|veggie|plant[- ]based|pavo|ternera|pollo|vegano|vegana|tacchino|manzo|vegetale|peru|frango|bovino)";

/** Words that name pork to say there is none, or that name another meat's bacon or ham. */
const NOT_PORK = [
  // "non-pork", "no pork or lard", "without any pork", "sin cerdo", "senza maiale", "sem carne de porco"; not "not only pork"
  `\\b(?:no|non|not|without|never|avoids?|avoiding|excluding|sin|sem|senza|evita|evitar|evite|nao|niente)[\\s-]+(?!only\\b|just\\b|solo\\b|apenas\\b|so\\b)(?:[a-z]+\\s+){0,2}?${PORK}(?:(?:\\s*,\\s*|\\s+(?:or|and|nor|o|ni|y|e|ou|nem)\\s+)${PORK})*\\b`,
  `\\b${PORK}[\\s-]+free\\b`,
  `\\b${PORK}\\s+(?:is|are)(?:\\s+not|n't|\\s+never)\\b`,
  `\\b${OTHER_MEAT}\\s+${PORK}\\b`,
  `\\b${PORK}\\s+(?:de|di|do|da)?\\s*${OTHER_MEAT}\\b`,
].map((source) => new RegExp(source, "g"));

const PORK_WORD = new RegExp(`\\b${PORK}\\b`);

function namesPork(text: unknown): boolean {
  if (typeof text !== "string") return false;
  // "West Ham" and "Ham Yard" are places: the meat is written small.
  const plain = text.replace(/\bHam\b/g, " ").normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase();
  return PORK_WORD.test(NOT_PORK.reduce((rest, notPork) => rest.replace(notPork, " "), plain));
}

/** Whether the activity's own words name a food one of the diets rules out. */
export function namesRuledOutFood(
  activity: Partial<Pick<Activity, "name" | "description" | "tips">>,
  diets: readonly string[] | undefined,
): boolean {
  if (!rulesOutPork(diets)) return false;
  const tips: unknown[] = Array.isArray(activity.tips) ? activity.tips : [];
  return [activity.name, activity.description, ...tips].some(namesPork);
}

const NAMED: Record<Diet, RegExp> = {
  vegetarian: /\b(?:vegetarian[oa]?|veggie)\b/i,
  vegan: /\bvegan[oa]?\b/i,
  halal: /\bhalal\b/i,
  kosher: /\bkosher\b/i,
  "gluten-free": /\b(?:gluten[- ]?free|sin gluten|senza glutine|sem gl[uú]ten)\b/i,
};

/** The plan's stops with every one of the diets in their name, with their days. */
export function dietInName(days: readonly ItineraryDay[], diets: readonly Diet[]): { day: number; name: string }[] {
  return days.flatMap((d) =>
    (d.activities ?? [])
      .filter((a) => typeof a?.name === "string" && diets.every((diet) => NAMED[diet].test(a.name)))
      .map((a) => ({ day: d.day_number, name: a.name })),
  );
}

/** The plan's stops whose own words name a food the diets rule out, with their days. */
export function ruledOutStops(days: readonly ItineraryDay[], diets: readonly string[] | undefined): { day: number; name: string }[] {
  if (!rulesOutPork(diets)) return [];
  return days.flatMap((d) =>
    (d.activities ?? []).filter((a) => a && namesRuledOutFood(a, diets)).map((a) => ({ day: d.day_number, name: a.name })),
  );
}
