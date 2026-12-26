/**
 * Whether a message tells a trip through several cities its route anew ("we go
 * back to Lisbon on the 27th", "the last 3 days back in Lisbon"), read by one
 * short question of its own, beside the edit engine's. It answers two things in
 * order: what the message is about (nights that change, a place for a day, or
 * anything else), and, only for nights that change, the city they sleep in on
 * each day. Saying which it is first keeps a stop or a visit asked for on a day
 * ("a stop in Pisa on day 3") from being read as a night there. Day by day is a
 * narrow, mechanical answer that keeps the days the message doesn't change; the
 * stops are made from it here, and checked by readRoute before anything is
 * offered. Any failure reads as no new route.
 *
 * Nights are counted here, not by the model: "3 nights in Rome and 4 in Milan" is eight days, the day they leave the
 * eighth, and it read as seven.
 */
import { SchemaType, type ResponseSchema } from "@/lib/ai/genai-compat";
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd, recordGeminiUsage } from "@/lib/ai/gemini-cost";
import { LANGUAGE_NAMES, resolveAiLanguage } from "@/lib/ai/language";
import { addIsoDays } from "@/lib/dates/iso-date";
import { isSameDestination } from "@/lib/trips/sameDestination";
import type { ItineraryDay } from "@/types";
import { note } from "./notes";
import { leftOutUnnamed, namedIn, planRoute, readRoute, routeDays, type RouteSpan, type RouteStop } from "./route";

/** `about` comes first, so the days are written after the message has been said to change the nights or not. */
const SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
  properties: {
    about: { type: SchemaType.STRING, format: "enum", enum: ["stays", "visit", "other"] },
    days: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
  },
  required: ["about", "days"],
  propertyOrdering: ["about", "days"],
};

const TIMEOUT_MS = 8000;
/** The days as written, however many: readRoute holds the route to the length it may have. */
const ANY_LENGTH: RouteSpan = { shortest: 1, longest: Infinity };

/**
 * What the planner reads with a new route on offer: the route as it is (`now`, when the plan's days say their
 * cities), the new one, each stop with its days, then the button's promise. The two side by side put a place the new
 * route leaves out in sight before the button is pressed. A route longer or shorter than the trip's `tripDays` says
 * how long the trip becomes and how much later or earlier it ends, instead of "for the same dates".
 */
export function routeOfferReply(language: string | undefined, route: RouteStop[], now: Array<{ name: string; days: number }> = [], tripDays?: number): string {
  const stops = (list: Array<{ name: string; days: number }>) => list.map((s) => note(language, "routeStop", { name: s.name, days: s.days })).join(" → ");
  const days = routeDays(route);
  if (now.length > 0 && tripDays !== undefined && days > tripDays) {
    return note(language, "routeOfferLonger", { now: stops(now), route: stops(route), days, later: days - tripDays });
  }
  if (now.length > 0 && tripDays !== undefined && days < tripDays) {
    return note(language, "routeOfferShorter", { now: stops(now), route: stops(route), days, earlier: tripDays - days });
  }
  return now.length > 0 ? note(language, "routeOfferFrom", { now: stops(now), route: stops(route) }) : note(language, "routeOffer", { route: stops(route) });
}

/** The plan day by day: each day with its date and city. */
export function planDays(days: ItineraryDay[], startDate?: string): string[] {
  return days.map((d, i) => {
    const date = d.date || (startDate ? addIsoDays(startDate, i) : null);
    return `Day ${i + 1}${date ? ` (${date})` : ""}: ${(d.city ?? "").trim() || "?"}`;
  });
}

/**
 * The question, with each day's date so "back on the 27th" can be counted. With room for the trip to grow or shrink
 * (`span` past its days), a message asking for more or fewer days in all is answered with the days of that trip.
 */
export function routeQuestion(message: string, days: ItineraryDay[], startDate?: string, language?: string, span: RouteSpan = {}): string {
  const names = LANGUAGE_NAMES[resolveAiLanguage(language)];
  const longest = span.longest ?? days.length;
  const shortest = span.shortest ?? days.length;
  const longer =
    longest > days.length
      ? ` If the message asks for more days in all ("add a week in X", "2 more days in Y"), the trip gets longer by that many days: then write one entry for every day of the longer trip (at most ${longest}), the new days where the message puts them (a new city it doesn't place goes where it fits the route best) and the days after them moved along.`
      : "";
  const shorter =
    shortest < days.length
      ? ` If the message asks for fewer days in all ("a week less", "one night less in Y"), the trip gets shorter by that many days: then write one entry for every day of the shorter trip (at least ${shortest}), the days after the ones taken out moved earlier.`
      : "";
  const through = planRoute(days).length > 1 ? " through several cities" : "";
  return [
    `A traveller is talking to their trip planner about a trip of ${days.length} days${through}. The city they sleep in on each day now:`,
    ...planDays(days, startDate),
    "",
    "Their message:",
    '"""',
    message,
    '"""',
    "",
    'First say what the message is about ("about"):',
    '- "stays": the message itself says the nights change. It speaks of sleeping, a night or nights, staying or a hotel in a place, of more or fewer days in a city of the trip, of dropping or swapping a city, of a return to a city, or of the cities\' order.',
    '- "visit": it names a place for a day with none of that: something to see, visit, pass through or stop at ("a stop in X on day 2", "visit X on day 3", "stop in X on the way to Y", "day 2: X, then Y"), or a day trip ("make day 3 a trip to X"). A stop is not a night: they go there and sleep where they did.',
    '- "other": anything else. Sights, meals, times, the hour they arrive or leave, a question.',
    `Then "days": for "stays", the city they sleep in on every day, from day 1 to day ${days.length}, in order, one entry per day, each as "City, Country": ${days.length} entries, a city repeated for each day there, however few places the message names.${longer}${shorter} Keep a day's city exactly as written above when the message doesn't change where they sleep that day, and write a city of the trip the way the list above does, whatever the message calls it. A day they travel is in the city they arrive in. Name a new city as Google Maps names it in ${names}. For "visit" and "other", no days.`,
  ].join("\n");
}

/**
 * The stops of a day-by-day answer ("Lisboa, Portugal" each day), or null when it isn't one entry per day: of the
 * trip's `length`, or, when it may grow or shrink, within `span`.
 */
export function stopsOfDays(answer: unknown, length: number, span: RouteSpan = {}): Array<{ name: string; country: string; days: number }> | null {
  if (!Array.isArray(answer)) return null;
  if (answer.length < Math.min(length, span.shortest ?? length) || answer.length > Math.max(length, span.longest ?? length)) return null;
  const stops: Array<{ name: string; country: string; days: number }> = [];
  for (const entry of answer) {
    if (typeof entry !== "string" || !entry.trim()) return null;
    const parts = entry.split(",").map((p) => p.trim()).filter(Boolean);
    const name = parts[0] ?? "";
    const country = parts.length > 1 ? parts[parts.length - 1] : "";
    const last = stops[stops.length - 1];
    if (last && isSameDestination(last.name, name)) last.days++;
    else stops.push({ name, country, days: 1 });
  }
  return stops;
}

const NIGHT_SAID = /(?<!\p{L})(?:nights?|noches?|nott[ei]|noites?)(?!\p{L})/iu;
const DAY_SAID = /(?<!\p{L})(?:days?|d[ií]as?|giorn[oi])(?!\p{L})/iu;
const NUMBER_WORDS = [
  ["one", "un", "una", "uno", "um", "uma", "a"],
  ["two", "dos", "due", "dois", "duas"],
  ["three", "tres", "tre", "três"],
  ["four", "cuatro", "quattro", "quatro"],
  ["five", "cinco", "cinque"],
  ["six", "seis", "sei"],
  ["seven", "siete", "sette", "sete"],
  ["eight", "ocho", "otto", "oito"],
  ["nine", "nueve", "nove"],
  ["ten", "diez", "dieci", "dez"],
];

/** Whether the message writes every one of `numbers`, each in a place of its own ("3 nights and 3 nights" twice). */
function writes(message: string, numbers: number[]): boolean {
  const said = (message.toLowerCase().match(/\p{L}+|\d+/gu) ?? []).map((word) => {
    const at = NUMBER_WORDS.findIndex((words) => words.includes(word));
    return at >= 0 ? at + 1 : Number(word);
  });
  return numbers.every((n) => {
    const at = said.indexOf(n);
    if (at < 0) return false;
    said.splice(at, 1);
    return true;
  });
}

/**
 * The stops with the day they leave, in the last city, when their days are the nights the message gives for every one
 * of them: a trip has a day more than its nights. Nights as many as the trip's `length` in days are taken for days, as
 * many people count, and stops that aren't the message's own nights stay as they are.
 */
export function withLeavingDay<T extends { days: number }>(stops: T[], message: string, length: number): T[] {
  if (stops.length < 2 || !NIGHT_SAID.test(message) || DAY_SAID.test(message)) return stops;
  if (!writes(message, stops.map((stop) => stop.days)) || stops.reduce((sum, stop) => sum + stop.days, 0) === length) return stops;
  return stops.map((stop, i) => (i === stops.length - 1 ? { ...stop, days: stop.days + 1 } : stop));
}

/**
 * The new route the message tells, checked, or none: also with no key, or when
 * the question fails or takes too long. `span`: how long the trip may become
 * when the message asks for more or fewer days (its own length otherwise).
 */
export async function askForRoute(
  input: { message: string; days: ItineraryDay[]; startDate?: string; locale?: string; span?: RouteSpan },
  timeoutMs = TIMEOUT_MS,
): Promise<{ route: RouteStop[]; costUsd: number }> {
  const span = input.span ?? {};
  if (!process.env.GOOGLE_AI_API_KEY) return { route: [], costUsd: 0 };
  const modelName = getModelForPurpose("route-reading");
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      maxOutputTokens: 1024,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  try {
    const result = await withTimeout(
      model.generateContent(routeQuestion(input.message, input.days, input.startDate, input.locale, span)),
      timeoutMs,
      "Route",
    );
    const usage = result.response.usageMetadata;
    recordGeminiUsage(modelName, usage);
    const answer = JSON.parse(result.response.text()) as { about?: unknown; days?: unknown };
    const now = planRoute(input.days);
    // Days written for a message that changes no night are not a route.
    const written = answer.about === "stays" ? stopsOfDays(answer.days, input.days.length, ANY_LENGTH) : null;
    const stops = written && withLeavingDay(written, input.message, input.days.length);
    const route = stops ? readRoute(stops, input.days.length, now, span) : [];
    // A city gone that the message never names: the route was read into a message about something else.
    // On a trip in one place, two of its stops named are a route told, whether or not that place is one of them.
    const told = leftOutUnnamed(now, route, input.message).length === 0 || (now.length === 1 && namedIn(route, input.message) > 1);
    return { route: told ? route : [], costUsd: geminiCostUsd(modelName, usage) };
  } catch (err) {
    console.warn("[route-reading] not read:", err instanceof Error ? err.message : String(err));
    return { route: [], costUsd: 0 };
  }
}
