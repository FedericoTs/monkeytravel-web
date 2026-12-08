/**
 * A long trip written from facts (lib/ai/plan-from-facts.ts): one short question per day, all at once, each asking
 * only facts about the outline's places for that day; each day is put in time by code and handed on, in order, as
 * soon as its facts are back and the days before it are out. It yields what lib/ai/plan-in-parts.ts yields, so the
 * stream route takes either. A day's question that fails is asked again once; a second failure fails the trip.
 */
import { genAI, withTimeout } from "@/lib/ai/gemini-call";
import { getModelForPurpose, thinkingConfigFor } from "@/lib/ai/model-router";
import { geminiCostUsd } from "@/lib/ai/gemini-cost";
import { isModelOutOfCredit } from "@/lib/ai/model-outage";
import { validateAndFixCoordinates } from "@/lib/trip/coordinate-fallback";
import { withServerFields } from "@/lib/ai/server-fields";
import { ensureTripSummary } from "@/lib/ai/itinerary-text";
import { addIsoDays } from "@/lib/dates/iso-date";
import { PartsError, type MealOutcomes, type PartsYield, type PlaceOutcomes } from "@/lib/ai/plan-in-parts";
import {
  dayFactsQuestion,
  dayFactsSchema,
  dayWindow,
  factsFor,
  hoursOnDate,
  itineraryDay,
  mealPlace,
  placesOf,
  readDayFacts,
  samePlace,
  scheduleDay,
  servesOn,
  tradedDays,
  type DayFacts,
  type PlaceFacts,
} from "@/lib/ai/plan-from-facts";
import type { OutlineDay } from "@/lib/ai/trip-outline";
import type { SupportedLanguage } from "@/lib/ai/language";
import type { GeneratedItinerary, ItineraryDay, TripCreationParams } from "@/types";

const ATTEMPTS = 2;
const TIMEOUT_MS = 30_000;

interface Asked {
  facts: DayFacts;
  costUsd: number;
  retried: boolean;
}

/** One day's facts, asked again once when the answer fails or can't be read. */
async function askDay(params: TripCreationParams, day: OutlineDay, elsewhere: string[], language: SupportedLanguage): Promise<Asked> {
  const modelName = getModelForPurpose("trip-generation");
  const withTrip = day.day_number === 1;
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: dayFactsSchema(withTrip),
      maxOutputTokens: 4096,
      thinkingConfig: thinkingConfigFor(modelName),
    },
  });
  const question = dayFactsQuestion(params, day, elsewhere, language, withTrip);
  let costUsd = 0;
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const result = await withTimeout(model.generateContent(question), TIMEOUT_MS, `Day ${day.day_number} facts`);
      costUsd += geminiCostUsd(modelName, result.response.usageMetadata);
      const facts = readDayFacts(JSON.parse(result.response.text()), day);
      return { facts, costUsd, retried: attempt > 1 };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (isModelOutOfCredit(lastError)) break;
    }
  }
  throw new PartsError(`day ${day.day_number} facts: ${lastError?.message ?? "no answer"}`, costUsd);
}

/** The destination's name and country as the request writes them: "Rome, Italy". */
function placeOf(destination: string): { name: string; country: string } {
  const parts = destination.split(",").map((p) => p.trim()).filter(Boolean);
  return { name: parts[0] ?? destination, country: parts.length > 1 ? parts[parts.length - 1] : "" };
}

/** Write the trip from facts. Throws PartsError when a day's question fails twice. */
export async function* writeFromFacts(
  params: TripCreationParams,
  totalDays: number,
  outline: OutlineDay[],
  opts: { language?: SupportedLanguage }
): AsyncGenerator<PartsYield, void, unknown> {
  const language = opts.language ?? "en";
  const days = [...outline].sort((a, b) => a.day_number - b.day_number).slice(0, totalDays);
  const asked = days.map((day) =>
    askDay(
      params,
      day,
      days.filter((other) => other.day_number !== day.day_number).flatMap(placesOf),
      language
    )
  );
  // A failed day is waited for in its turn; the others' costs still count.
  asked.forEach((p) => p.catch(() => undefined));

  const taken = days.flatMap(placesOf);
  const from = params.stay?.coordinates ?? null;
  const written: ItineraryDay[] = [];
  let carried: PlaceFacts[] = [];
  // What became of each meal the outline gave a day the traveller is there for, for the plan's log row.
  const meals: MealOutcomes = { listed: 0, stand_in: 0, lost: 0, unplaced: 0, from_places: 0 };
  // And of each place it gave such a day, with the spare sights used and the full days left thin.
  const places: PlaceOutcomes = { listed: 0, placed: 0, no_facts: 0, shut: 0, no_room: 0, spares: 0, thin: 0 };
  let costUsd = 0;
  let retries = 0;
  // Every day's facts before the first goes out (they are asked at once, so this waits only for the slowest): a day
  // whose places are shut on its date trades dates with another (tradedDays).
  const answers: Asked[] = [];
  for (const i of days.keys()) {
    try {
      answers.push(await asked[i]);
    } catch (err) {
      const spent = (await Promise.allSettled(asked)).reduce((n, r) => n + (r.status === "fulfilled" ? r.value.costUsd : 0), 0);
      throw new PartsError(err instanceof Error ? err.message : String(err), spent + (err instanceof PartsError ? err.costUsd : 0));
    }
  }
  for (const answer of answers) {
    costUsd += answer.costUsd;
    if (answer.retried) retries++;
  }
  const trip: DayFacts["trip"] = answers.find((answer) => answer.facts.trip)?.facts.trip;
  const order = tradedDays(days, answers.map((answer) => answer.facts), params, totalDays);
  for (const [at, planned] of order.entries()) {
    const day = { ...days[planned], day_number: at + 1 };
    const answer = answers[planned];
    const date = addIsoDays(params.startDate, at) ?? params.startDate;
    const window = dayWindow(params, day.day_number, totalDays);
    const listed = day.places.map((name) => factsFor(answer.facts, name)).filter((p): p is PlaceFacts => !!p);
    // A place still shut today goes on to a later day it is open on; one carried from an earlier day joins the first
    // open day with room.
    const shutToday = listed.filter((p) => !hoursOnDate(p, params.destination, date));
    const welcome = carried.filter((p) => hoursOnDate(p, params.destination, date));
    // A restaurant the day lists among its places (a must-do, a famous stall) is that day's lunch, else its dinner,
    // when it serves it then: not a visit on top of the listed meal (seen live: a falafel shop at 11:00, then lunch).
    const eatsHere = (meal: "lunch" | "dinner", not?: PlaceFacts) =>
      window?.[meal] ? listed.find((p) => p !== not && p.kind === "restaurant" && servesOn(p, meal, params.destination, date)) : undefined;
    const lunchHere = eatsHere("lunch");
    const dinnerHere = eatsHere("dinner", lunchHere);
    const visits = [...listed.filter((p) => !shutToday.includes(p) && p !== lunchHere && p !== dinnerHere), ...welcome].slice(0, 6);
    carried = [...carried.filter((p) => !welcome.includes(p) || !visits.includes(p)), ...shutToday];
    // A stand-in takes a meal the outline gave the day, never one it left out (the traveller isn't there then).
    const lunch =
      lunchHere ?? (window && day.lunch ? mealPlace(factsFor(answer.facts, day.lunch), answer.facts.spareMeals, "lunch", params.destination, date, taken) : null);
    const dinner =
      dinnerHere ?? (window && day.dinner ? mealPlace(factsFor(answer.facts, day.dinner), answer.facts.spareMeals, "dinner", params.destination, date, taken) : null);
    const scheduled = window
      ? scheduleDay({ date, destination: params.destination, window, visits, lunch, dinner, spares: answer.facts.spares, taken, from })
      : { slots: [], left: [] };
    for (const [meal, listed, place, here] of [["lunch", day.lunch, lunch, lunchHere], ["dinner", day.dinner, dinner, dinnerHere]] as const) {
      if (!window || !window[meal] || (!listed && !here)) continue;
      if (!place) meals.lost++;
      else if (!scheduled.slots.some((slot) => slot.meal === meal)) meals.unplaced++;
      else if (here) meals.from_places++;
      else if (samePlace(place.name, listed ?? "")) meals.listed++;
      else meals.stand_in++;
    }
    if (window) {
      const outlined = new Set<PlaceFacts>([...listed, ...welcome]);
      places.listed += day.places.length;
      places.no_facts += day.places.length - listed.length;
      places.placed += scheduled.slots.filter((slot) => !slot.spare && outlined.has(slot.place)).length;
      places.no_room += scheduled.left.filter((l) => l.why === "no room").length;
      places.spares += scheduled.slots.filter((slot) => slot.spare).length;
      if (window.visits && window.lunch && window.dinner && scheduled.slots.filter((slot) => !slot.meal).length < 2) places.thin++;
    }
    const out = itineraryDay(day, date, scheduled, params);
    written.push(out);
    yield { type: "day", day: out as unknown as Record<string, unknown> };
  }

  // Shut on their day and on every later one: carried past the last day.
  places.shut += carried.length;
  const { name, country } = placeOf(params.destination);
  // What the stops cost one person, in the currency most of them give.
  const priced = written.flatMap((d) => d.activities).map((a) => a.estimated_cost).filter((c): c is NonNullable<typeof c> => !!c && c.amount > 0);
  const currencies = priced.map((c) => c.currency);
  const currency = currencies.sort((a, b) => currencies.filter((c) => c === b).length - currencies.filter((c) => c === a).length)[0] ?? "USD";
  const itinerary = ensureTripSummary({
    destination: {
      name,
      country,
      description: trip?.description ?? "",
      best_for: trip?.best_for?.length ? trip.best_for : [...(params.vibes ?? [])],
      weather_note: trip?.weather_note ?? "",
    },
    days: validateAndFixCoordinates(written, params.destination),
    trip_summary: {
      total_estimated_cost: priced.filter((c) => c.currency === currency).reduce((n, c) => n + c.amount, 0),
      currency,
      highlights: trip?.highlights ?? [],
      packing_suggestions: trip?.packing ?? [],
    },
  } as GeneratedItinerary);
  yield { type: "done", itinerary: withServerFields(itinerary, params), costUsd, parts: days.length, retries, meals, places };
}
