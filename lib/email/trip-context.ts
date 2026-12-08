/**
 * Per-trip enrichment for the lifecycle emails.
 *
 * Turns what the generator ALREADY wrote into the trip row — the weather
 * note, the highlights, the packing suggestions, the first day's plan —
 * into at most two small blocks under the email's main paragraph, chosen
 * to fit the moment each slot fires at.
 *
 * WHY THIS COSTS NOTHING
 * ----------------------
 * Every field here is read from `trips.trip_meta` and `trips.itinerary`,
 * both populated at generation time. No Gemini call, no Places call, no
 * new storage. Google Places is billed per call and the standing decision is
 * fewer calls per trip, not more — so an enrichment that re-reads existing
 * rows is the only version of this feature worth shipping.
 *
 * EVERYTHING IS OPTIONAL, ON PURPOSE
 * ----------------------------------
 * Coverage across stored trips, from most to least present:
 *
 *   day-1 activities      essentially every trip
 *   weather_note          most trips
 *   destination_best_for  most trips
 *   highlights            fewer
 *   packing_suggestions   fewer
 *   must_dos              very few  <- not used; too sparse to design around
 *
 * So some trips have no highlights and some have no weather note.
 * A block with nothing in it is dropped rather than rendered empty, and an
 * email with zero blocks must still read as a finished email — which is why
 * this returns a list to append, never a required section.
 *
 * DEFENSIVE PARSING IS NOT PARANOIA HERE
 * --------------------------------------
 * itinerary is model-generated JSON. The codebase already carries a scar
 * from trusting its shape: `estimated_cost` was declared required, Gemini
 * omitted it, and `activity.estimated_cost.amount` threw on /trips/:id
 * (Sentry JAVASCRIPT-NEXTJS-12). Everything below treats the input as
 * unknown and drops anything that is not a usable string.
 *
 * WEATHER COMES FROM AN API, NEVER FROM trip_meta
 * -----------------------------------------------
 * trip_meta.weather_note is model-generated prose that reads like data and is
 * not. Across stored trips it is internally contradictory, which rules
 * out imprecision and leaves invention:
 *
 *   Kyoto in September appears as BOTH "10-18°C" and "27-32°C" on two
 *   different trips. Tokyo in November ("20-35°C") comes out hotter than
 *   Tokyo in September ("8-18°C"). Oahu in May reads "10-20°C" for an island
 *   that sits at 22-28°C year round. Rome in October reads "20-35°C".
 *
 * Six round-number buckets — 20-35, 18-30, 10-18, 8-18, 10-20, 0-10 — cover
 * most of the trips that state a range. Tropical destinations look correct
 * only because "hot" is an easy guess.
 *
 * So the note is never rendered. `forecastLine` carries a REAL forecast
 * instead, from lib/email/trip-forecast.ts (Open-Meteo — free, no API key, so
 * this does not touch the standing constraint on paid per-trip calls).
 *
 * A per-email forecast call is the right shape here, not a static climate
 * table: app/api/weather/route.ts and lib/api-gateway/clients/weather.ts
 * already wrap Open-Meteo, and because every slot fires within 14 days of the
 * trip it can state what the weather WILL be rather than what it usually is.
 *
 * This does NOT clean the underlying field. trip_meta.weather_note is still
 * wrong wherever else it is displayed; this only keeps it out of the emails.
 *
 * LANGUAGE — READ THIS, IT IS NOT WHAT IT LOOKS LIKE
 * --------------------------------------------------
 * Only the headings are localised, via common.emailContext. Passing them in
 * (rather than importing next-intl) keeps this module pure and unit-testable.
 *
 * Block CONTENT is never translated here, and the generator does not
 * guarantee the user's current language either: it writes in whatever
 * users.preferred_language said AT GENERATION TIME. A trip generated before
 * that column held the user's language gets an email whose shell is
 * correctly Spanish or Italian while these blocks are English:
 *
 *   [El tiempo durante tu viaje] Expected cool temperatures (10-18°C)…
 *
 * That is a deliberate accepted state, not an oversight. It is better than a
 * fully-English email, it costs no Gemini call to leave alone, and it heals
 * itself: the next trip they generate comes out in their real language.
 * Anyone tempted to "fix" it by translating at send time should price the
 * per-email model call first — fewer calls per trip is a standing constraint
 * on this product.
 */

import { withClosingNotes, type ClosingNote } from "@/lib/ai/known-closings";

/**
 * The only slots whose blocks can render a forecast.
 *
 * Callers gate the Open-Meteo lookup on this so the other four slots do not
 * pay for an answer nothing reads. That is not tidiness: the cron may process
 * MAX_ROWS_PER_RUN (200) rows inside a 60s function, and three in five of
 * those rows would otherwise spend up to TIMEOUT_MS on a call whose result is
 * discarded a few lines later.
 *
 * It is exported — rather than each caller carrying its own list — because it
 * is a fact about the switch below, and a copy of it elsewhere would silently
 * stop matching the day a slot is added. The unit tests assert the two agree.
 */
export const FORECAST_SLOTS: ReadonlySet<string> = new Set([
  "pack_early_14d",
  "weather_3d",
]);

/** One row in a list block. `meta` renders muted, to the right. */
export interface ContextItem {
  text: string;
  meta?: string;
}

/** A titled block: either a short prose note, or a list, never both. */
export interface ContextBlock {
  label: string;
  note?: string;
  items?: ContextItem[];
}

/** The localised headings, from common.emailContext. */
export interface ContextLabels {
  weather: string;
  packing: string;
  goingFor: string;
  dayOne: string;
  today: string;
  tomorrow: string;
  yourHighlights: string;
  closedThatDay: string;
}

/**
 * Raw slices pulled straight from the trip row. Deliberately `unknown` —
 * these come from jsonb and the caller should not have to pre-validate.
 */
export interface TripContextSource {
  /**
   * Real forecast, already formatted AND localised by the caller — e.g.
   * "22–32°C · no rain expected". Built from Open-Meteo in
   * lib/email/trip-forecast.ts, so unlike weatherNote every number in it came
   * from an API. Passed in pre-rendered for the same reason the labels are:
   * this module stays pure and free of next-intl.
   *
   * Absent whenever the lookup could not answer — no coordinates, a timeout,
   * dates beyond the 16-day horizon. Absent means no block, never a guess.
   */
  forecastLine?: unknown;
  /**
   * DEPRECATED as an email source. Still accepted so callers need not change
   * shape, but never rendered — see the header. Kept in the type because it
   * remains in trips.trip_meta and someone will otherwise "helpfully" wire it
   * back up.
   */
  weatherNote?: unknown;
  highlights?: unknown;
  packingSuggestions?: unknown;
  /** The first element of `trips.itinerary` — the day-1 object. */
  day1?: unknown;
  /** The whole `trips.itinerary`, for the cities the highlights come from. */
  itinerary?: unknown;
  /**
   * The stops the trip has on a day their official page says they're shut, as
   * `shutStopItems` lists them, the date already formatted by the caller like
   * the forecast line, so this module stays free of next-intl.
   */
  shutStops?: unknown;
}

// Length caps. An email is skim-read on a phone; these keep a block to a
// glance and stop a runaway generation from producing a wall of text.
const MAX_NOTE = 240;
const MAX_ITEM = 80;
const MAX_META = 40;
const MAX_LIST_ITEMS = 3;
const MAX_PACKING_ITEMS = 4;
/** Two is the ceiling: past that the block stack outweighs the message. */
const MAX_BLOCKS = 2;

/** A usable string, trimmed and capped, or undefined. */
function str(value: unknown, cap: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= cap) return trimmed;
  // Cut on a word boundary where one is close, so the ellipsis does not
  // land mid-word.
  const slice = trimmed.slice(0, cap);
  const lastSpace = slice.lastIndexOf(" ");
  return `${(lastSpace > cap * 0.6 ? slice.slice(0, lastSpace) : slice).trimEnd()}…`;
}

/**
 * Remove the invented weather reasoning from a packing suggestion.
 *
 * WHY THIS EXISTS
 * ---------------
 * pack_early_14d renders the real forecast and the packing list one above the
 * other. The forecast now comes from Open-Meteo; the packing list still comes
 * from the same generator that produced the invented weather notes. So the
 * email could argue with itself:
 *
 *   Weather for your first 2 days   19-35C
 *   Worth packing                   Layered clothing (cool autumn weather)
 *
 * Most packing emails carry such a weather claim, and some of those claims
 * are contradicted by the forecast printed right above them.
 *
 * WHAT IS REMOVED, AND WHAT IS NOT
 * --------------------------------
 * The ITEM is the useful part; the reasoning beside it is the invented part.
 * A parenthetical is dropped only when it JUSTIFIES the item with weather:
 *
 *   "Hat, gloves, and scarf (for cooler evenings)"   -> reasoning, dropped
 *   "Rain jacket or umbrella (for potential light rain)" -> dropped
 *   "Light layers for varying temperatures (autumn in Santorini)" -> dropped
 *
 * A parenthetical that SPECIFIES the item is kept, even when it names weather,
 * because it is telling you what to bring rather than what the weather will do:
 *
 *   "Rain protection (umbrella or light rain jacket)"  -> kept
 *   "Warm layers (sweaters, fleece)"                    -> kept
 *   "Comfortable walking shoes (waterproof if possible)" -> kept
 *
 * The discriminator is grammatical, not topical: a justification opens with
 * for/especially/even/in case, or contains a clause verb (can, may, vary, is),
 * or opens with a season. A specification is a list of things.
 *
 * Deliberately conservative. Over-stripping costs a little detail; under-
 * stripping leaves the email contradicting itself, which is the failure being
 * fixed. Where the two are in tension the item text always survives — nothing
 * here can empty an item, only shorten it.
 */
const WEATHER_WORD =
  /\b(weather|climate|cool|cold|chilly|warm|hot|mild|humid|rain|rainy|shower|snow|sun|sunny|breez|wind|temperature|season|summer|winter|autumn|fall|spring|monsoon|tropical|freez|degrees)/i;

/**
 * Does this parenthetical say WHY you need the item, rather than WHAT it is?
 *
 * The discriminator is grammatical, not topical, because the topical one gets
 * it wrong: "Rain protection (umbrella or light rain jacket)" is about rain
 * but is telling you what to pack, while "(for cooler evenings)" is telling
 * you what the weather will do. A justification opens with for/especially/
 * even/in case, or carries a clause verb, or opens with a season. A
 * specification is a list of things.
 */
function isWeatherJustification(inner: string): boolean {
  const text = inner.trim();
  if (!WEATHER_WORD.test(text)) return false;
  return (
    // "for cooler evenings", "especially in cold weather". `per`/`para`/`pour`
    // because the generator writes in the reader's language, and packing
    // emails go out in es/it/pt as well as en.
    /^(for|especially|even|in case|to|if|as|due|because|per|para|pour)\b/i.test(text) ||
    // "temperatures can vary", "the sun can be strong"
    /\b(can|could|may|might|vary|varies|will|are|is|be|gets?)\b/i.test(text) ||
    // "autumn in Santorini"
    /^(autumn|winter|summer|spring|monsoon|fall)\b/i.test(text) ||
    // A bare weather noun-phrase: "cool autumn weather", "summer weather",
    // "unpredictable weather". No lead-in and no verb, so the two rules above
    // both miss it — and it is the shape that actually contradicts a forecast,
    // which is why it was the example in the original report. Anchored at the
    // end so "umbrella or light rain jacket" (ends in the ITEM) still reads as
    // a specification and survives.
    /\b(weather|temperatures?)\s*$/i.test(text)
  );
}

export function stripInventedWeatherRationale(item: string): string {
  let out = item.replace(/\s*\(([^)]*)\)\s*$/, (whole, inner: string) =>
    isWeatherJustification(inner) ? "" : whole
  );
  // The same reasoning also appears unparenthesised — "Layers of clothing for
  // varying temperatures", "Light jacket for spring showers". Removing only
  // the bracket would leave the claim standing.
  //
  // Scoped to trailing "for ..." clauses about TEMPERATURE OR CONDITIONS. A
  // clause about scenery is a reason to bring the thing, not a claim about
  // what the weather will do, and contradicts no forecast — so "Camera for
  // stunning winter landscapes" keeps its point.
  out = out.replace(/\s+(?:for|per|para|pour)\s+([^,;()]*)$/i, (whole, clause: string) => {
    const saysConditions =
      /\b(temperature|tempo|weather|shower|rain|snow|cold|cool|warm|hot|chilly|humid|wind|sun|clima|lluvia|pioggia|chuva|freddo|calor)/i.test(clause);
    const saysScenery = /\b(landscape|scenery|foliage|view|photo|architecture|sight)/i.test(clause);
    return saysConditions && !saysScenery ? "" : whole;
  });
  const trimmed = out.replace(/[\s,;-]+$/, "").trim();
  // A rule may shorten an item; it may never delete one.
  return trimmed || item;
}

/** Strings out of an unknown jsonb array, capped and de-duplicated. */
function stringList(value: unknown, limit: number): ContextItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: ContextItem[] = [];
  for (const raw of value) {
    const text = str(raw, MAX_ITEM);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text });
    if (out.length >= limit) break;
  }
  return out;
}

// Words in activity names that say nothing about where a place is.
const GENERIC_WORDS = new Set([
  "the", "and", "with", "from", "into", "lunch", "dinner", "breakfast", "brunch", "drinks",
  "walk", "across", "explore", "visit", "tour", "train", "evening", "morning", "afternoon",
]);

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * The trip's cities in itinerary order, each with the words naming only its
 * own places: a word that also names a place in another city, like "market",
 * says nothing about which city a highlight is in.
 */
function itineraryCities(itinerary: unknown): Array<{ name: string; places: Set<string> }> {
  if (!Array.isArray(itinerary)) return [];
  const cities = new Map<string, Set<string>>();
  for (const day of itinerary) {
    if (!day || typeof day !== "object") continue;
    const name = str((day as Record<string, unknown>).city, MAX_ITEM)?.toLowerCase();
    if (!name) continue;
    const places = cities.get(name) ?? new Set<string>();
    const activities = (day as Record<string, unknown>).activities;
    for (const a of Array.isArray(activities) ? activities : []) {
      const label = a && typeof a === "object" ? str((a as Record<string, unknown>).name, MAX_ITEM) : undefined;
      for (const w of words(label ?? "")) if (w.length >= 4 && !GENERIC_WORDS.has(w)) places.add(w);
    }
    cities.set(name, places);
  }
  const all = [...cities.entries()];
  return all.map(([name, places]) => ({
    name,
    places: new Set([...places].filter((w) => all.every(([other, p]) => other === name || !p.has(w)))),
  }));
}

/**
 * Highlights for a trip through several cities, taken from each city in turn
 * so the first one cannot fill the list. A highlight belongs to the city it
 * names, or whose places it names; the generator's order is kept, and a trip
 * with one city, or highlights that name none, reads as before.
 */
function highlightsAcrossCities(highlights: unknown, itinerary: unknown, limit: number): ContextItem[] {
  const all = stringList(highlights, Number.POSITIVE_INFINITY);
  const cities = itineraryCities(itinerary);
  if (cities.length < 2 || all.length <= limit) return all.slice(0, limit);

  const cityOf = all.map(({ text }) => {
    const ws = new Set(words(text));
    const named = cities.findIndex((c) => words(c.name).every((w) => ws.has(w)));
    return named >= 0 ? named : cities.findIndex((c) => [...c.places].some((w) => ws.has(w)));
  });
  const picked = new Set<number>();
  for (let round = 0; picked.size < limit && round < all.length; round++) {
    for (let c = 0; c < cities.length && picked.size < limit; c++) {
      const next = cityOf.findIndex((owner, i) => owner === c && !picked.has(i));
      if (next >= 0) picked.add(next);
    }
  }
  for (let i = 0; i < all.length && picked.size < limit; i++) picked.add(i);
  return [...picked].sort((a, b) => a - b).map((i) => all[i]);
}

/**
 * Day-1 activities as "name" + a time hint.
 *
 * Prefers `start_time` ("09:30") and falls back to `time_slot`
 * ("morning") — the generator emits one or the other depending on how the
 * day was planned, and neither is guaranteed.
 */
function dayActivities(day: unknown, limit: number): ContextItem[] {
  if (!day || typeof day !== "object") return [];
  const activities = (day as Record<string, unknown>).activities;
  if (!Array.isArray(activities)) return [];

  const out: ContextItem[] = [];
  for (const raw of activities) {
    if (!raw || typeof raw !== "object") continue;
    const a = raw as Record<string, unknown>;
    const text = str(a.name, MAX_ITEM);
    if (!text) continue;
    const meta = str(a.start_time, MAX_META) ?? str(a.time_slot, MAX_META);
    out.push(meta ? { text, meta } : { text });
    if (out.length >= limit) break;
  }
  return out;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";

/**
 * The stops a trip has on a day their official page says they're shut, from
 * the checked list of closing days (lib/ai/known-closings.ts) as it is now:
 * a trip saved before the list held its places is covered too. In plan order:
 * each stop's name as the plan writes it, and the date of that day.
 */
export function shutStopDays(itinerary: unknown, destination: string): Array<{ name: string; date: string }> {
  if (!Array.isArray(itinerary)) return [];
  const days = itinerary.filter(isRecord).map((day) => ({
    date: typeof day.date === "string" ? day.date : undefined,
    city: typeof day.city === "string" ? day.city : undefined,
    activities: (Array.isArray(day.activities) ? day.activities : []).filter(isRecord).map((stop) => ({
      name: typeof stop.name === "string" ? stop.name.trim() : undefined,
      type: typeof stop.type === "string" ? stop.type : undefined,
    })),
  }));
  const shut: Array<{ name: string; date: string }> = [];
  for (const day of withClosingNotes(days, destination)) {
    for (const stop of day.activities) {
      const closing = (stop as { closing?: ClosingNote }).closing;
      if (stop.name && day.date && closing?.dates.includes(day.date)) shut.push({ name: stop.name, date: day.date });
    }
  }
  return shut;
}

/**
 * `shutStopDays` as lines for a block: each place once, with the date of its
 * first such day as `formatDate` writes it.
 */
export function shutStopItems(itinerary: unknown, destination: string, formatDate: (date: string) => string): ContextItem[] {
  const items: ContextItem[] = [];
  const named = new Set<string>();
  for (const { name, date } of shutStopDays(itinerary, destination)) {
    const text = str(name, MAX_ITEM);
    if (!text || named.has(text)) continue;
    named.add(text);
    const meta = str(formatDate(date), MAX_META);
    items.push(meta ? { text, meta } : { text });
  }
  return items;
}

/** Lines already made, as `shutStopItems` makes them: each kept to the caps. */
function madeItems(value: unknown, limit: number): ContextItem[] {
  if (!Array.isArray(value)) return [];
  const out: ContextItem[] = [];
  for (const raw of value.filter(isRecord)) {
    const text = str(raw.text, MAX_ITEM);
    if (!text) continue;
    const meta = str(raw.meta, MAX_META);
    out.push(meta ? { text, meta } : { text });
    if (out.length >= limit) break;
  }
  return out;
}

/** Drop blocks that ended up with nothing to show, then cap the count. */
function compact(blocks: Array<ContextBlock | null>): ContextBlock[] {
  return blocks
    .filter((b): b is ContextBlock => {
      if (!b) return false;
      return Boolean(b.note) || (b.items?.length ?? 0) > 0;
    })
    .slice(0, MAX_BLOCKS);
}

/**
 * Choose the enrichment for a slot.
 *
 * The mapping is the whole point: each slot gets the thing that is useful
 * at that exact moment, not a generic "about your trip" box.
 *
 *   pack_early_14d   weather + what to pack   — the packing email
 *   visa_check_7d    shut that day, then what you're going for
 *                                            — motivation, not logistics,
 *                                              after the one thing to change
 *   weather_3d       the weather note, then shut that day
 *                                            — the email is literally the first
 *   confirm_1d       day one, then shut that day
 *                                            — what you land into
 *
 * "Shut that day" names the stops planned on a day their official page says
 * they're shut, while there is still time to move them.
 *   morning_of       today's plan, tomorrow's — same day, different framing;
 *                                              the day-2 digest is due the same
 *                                              morning and yields to this email
 *   return_3d        your highlights          — what you just did
 *
 * The later followup slots get nothing. They exist to be short, and a
 * recap of a trip six weeks gone would work against "we won't keep
 * nudging".
 */
export function buildContextBlocks(
  slot: string,
  src: TripContextSource,
  labels: ContextLabels
): ContextBlock[] {
  // Deliberately reads forecastLine, NOT weatherNote. The latter is invented;
  // see the header.
  const forecast = str(src.forecastLine, MAX_NOTE);
  const shut: ContextBlock = { label: labels.closedThatDay, items: madeItems(src.shutStops, MAX_LIST_ITEMS) };

  switch (slot) {
    case "pack_early_14d":
      // Forecast first — it is what makes the packing list actionable. Both
      // blocks are optional, so this renders as weather-only, packing-only,
      // or nothing at all.
      return compact([
        forecast ? { label: labels.weather, note: forecast } : null,
        {
          label: labels.packing,
          // The reasoning is stripped, not the item: the forecast directly
          // above this block is real, and the reasoning beside these items is
          // not, so the two could disagree in the same email.
          items: stringList(src.packingSuggestions, MAX_PACKING_ITEMS).map((i) => ({
            ...i,
            text: stripInventedWeatherRationale(i.text),
          })),
        },
      ]);

    case "visa_check_7d":
      return compact([shut, { label: labels.goingFor, items: highlightsAcrossCities(src.highlights, src.itinerary, MAX_LIST_ITEMS) }]);

    case "weather_3d":
      // This slot's entire reason to exist. With a real forecast it can now
      // answer the question its copy asks; without one it renders bare rather
      // than inventing an answer.
      return compact([forecast ? { label: labels.weather, note: forecast } : null, shut]);

    case "confirm_1d":
      return compact([{ label: labels.dayOne, items: dayActivities(src.day1, MAX_LIST_ITEMS) }, shut]);

    case "morning_of":
      return compact([
        { label: labels.today, items: dayActivities(src.day1, MAX_LIST_ITEMS) },
        {
          label: labels.tomorrow,
          items: dayActivities(Array.isArray(src.itinerary) ? src.itinerary[1] : undefined, MAX_LIST_ITEMS),
        },
      ]);

    case "followup_return_3d":
      return compact([
        {
          label: labels.yourHighlights,
          items: highlightsAcrossCities(src.highlights, src.itinerary, MAX_LIST_ITEMS),
        },
      ]);

    default:
      // followup_next_21d / followup_final_45d / followup_dormant, and any
      // future slot that has not opted in. Silence is the safe default.
      return [];
  }
}
