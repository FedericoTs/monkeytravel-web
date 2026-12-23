/**
 * A kept trip's places to eat, looked up on Google Maps: on its owner's first
 * open (app/api/trips/[id]/places-to-eat), and on a diet trip in a day regenerated
 * or added by the assistant. The model names them from memory, and they close and
 * move more often than the sights it knows. In place of one Maps has as closed,
 * the model offers a few others, and the first Maps has open takes its place.
 * When none is, the closed place leaves the plan.
 *
 * A diet trip is held to more, because the small places a diet sends the model
 * to are the ones it invents: one Maps doesn't have is treated like a closed one,
 * except that with no open place found it stays, marked unverified. Not finding a
 * small place is no proof it's gone. On a trip with no diet it stays as it is:
 * Maps answers too many real places under another name for that to be a signal.
 * And a place whose own words name a food the diet rules out ("Try the pork
 * belly" on a halal trip) goes as a closed one does, open or not, and no place
 * like it is put in.
 *
 * Nothing Google answers is kept or shown: the lookup only decides which of
 * the model's places stay.
 */
import { GeminiCostMeter } from "@/lib/ai/gemini-cost";
import type { SupportedLanguage } from "@/lib/ai/language";
import { withActivityDefaults } from "@/lib/ai/server-fields";
import { replacementOptions } from "@/lib/ai/regenerate-activity";
import { bareName, distanceM, isKind, nameTokens, nameVariants } from "@/lib/images/wikimedia-landmark";
import { textSearch } from "@/lib/places/google-places";
import { normalizeActivityType } from "@/lib/trip/activity-type";
import { isPlaceholderPoint } from "@/lib/trip/placeholder-point";
import { namesRuledOutFood } from "@/lib/trips/diet-text";
import type { Activity, ItineraryDay, BudgetTier } from "@/types";
import type { PlaceChange } from "./kept-trip";

// Pro fields (lib/api-gateway/places-sku.ts): the name and types tell the
// plan's place from another, the status says whether it is open.
const FIELD_MASK = "places.displayName,places.businessStatus,places.location,places.types";
// A request costs the same for one place or five, and a chain's other
// branches or a namesake can come first.
const RESULTS = 5;
// The search keeps within this of the activity's own point.
const BIAS_M = 25_000;
// A place by the name farther than this from the point is another: a namesake
// in another town, or a branch across it. Wider than the model's points stray.
const NEAR_M = 5_000;
// Of a chain's branches, the plan means the one at its address: a branch this
// near its point. As near, a name that shares only a word with the plan's is
// the plan's place.
const HERE_M = 1_000;
const SEARCH_TIMEOUT_MS = 5_000;
// Searches one plan may make, its tries at new places included. A long
// trip's later meals go unchecked, and a new place past it unlooked-up.
const MAX_SEARCHES = 30;
// Places the model offers at once in place of one that is not open, and
// times it is asked when none of them is.
const OPTIONS = 4;
const ROUNDS = 2;

// Meals and drinks, as in lib/images/activity.ts.
const MEAL_TYPES = new Set(["restaurant", "cafe", "bar", "food"]);
// A tour, a class or a picnic is not one place Maps could know.
const NOT_ONE_PLACE = new Set(
  "tour tours class classes crawl walk walks picnic workshop tasting tastings cooking experience experiences corso lezione degustazione esperienza clase clases taller degustacion experiencia aula passeio piquenique degustacao"
    .split(" "),
);
// Words a meal's name has besides its place's: "Vegan lunch at Legumi",
// "Almuerzo en Casa Lucio".
const OTHER_WORDS = new Set(
  "breakfast brunch lunch dinner supper colazione pranzo cena desayuno almuerzo almoco jantar en em no na nel nella presso chez bei im"
    .split(" "),
);
// Google's types of a place to eat or drink: "food" on most, a kind of
// restaurant, café, bar or food shop on the rest.
const EATS =
  /^(food|restaurant|cafe|cafeteria|bar|pub|bakery|bistro|diner|deli|food_court|meal_takeaway|meal_delivery|confectionery|.+_(restaurant|cafe|bar|pub)|(coffee|pastry|dessert|ice_cream|sandwich|donut|bagel|juice|acai|chocolate)_shop|(tea|steak)_house)$/;
const CLOSED = new Set(["CLOSED_PERMANENTLY", "CLOSED_TEMPORARILY"]);

/** A place a search found, as far as the check reads it. */
export interface FoundPlace {
  displayName?: { text?: string };
  businessStatus?: string;
  location?: { latitude?: number; longitude?: number };
  types?: string[];
}

type Point = { lat: number; lng: number };
type Named = Pick<Activity, "name"> & Partial<Pick<Activity, "location" | "address" | "coordinates">>;

const plainWords = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Whether an activity is a place to eat or drink that Maps could know. */
export function isPlaceToEat(activity: Partial<Activity>): boolean {
  if (!activity.name || !MEAL_TYPES.has(normalizeActivityType(activity.type ?? "", activity.name))) return false;
  return !plainWords(activity.name).some((w) => NOT_ONE_PLACE.has(w));
}

/** The activity's own point; none when it has none, or the placeholder of a missing one. */
function pointOf(activity: Partial<Activity>): Point | null {
  const c = activity.coordinates;
  if (!c || typeof c.lat !== "number" || typeof c.lng !== "number") return null;
  if (Math.abs(c.lat) > 90 || Math.abs(c.lng) > 180 || (c.lat === 0 && c.lng === 0)) return null;
  return isPlaceholderPoint(c.lat, c.lng) ? null : { lat: c.lat, lng: c.lng };
}

// What a meal's name says before its place: "Local vegan lunch at", "Pranzo da".
const MEAL_PHRASE =
  /^.*?\b(?:breakfast|brunch|lunch|dinner|supper|drinks|coffee|colazione|pranzo|cena|aperitivo|desayuno|almuerzo|almoço|jantar|lanche)\s+(?:at|in|da|al|alla|presso|en|em|no|na)\s+/iu;

/** The name to search for: "Lunch at" and what brackets add left out. */
const searchName = (name: string) =>
  bareName(name).replace(MEAL_PHRASE, "").replace(/\s*\([^)]*\)/g, "").trim() || name;

/** A name's own words: no kinds of place ("restaurant", "café"), no meal words, none of `besides`. */
const ownWords = (name: string, besides?: Set<string>) =>
  nameTokens(name).filter((t) => !isKind(t) && !OTHER_WORDS.has(t) && !besides?.has(t));

/**
 * 2 for two names spelled alike, or the shorter's words all in the longer's
 * when they are enough to name a place: two words, or one long word of the
 * plan's ("Padella" in "Padella Borough"). 1 for Google's name one word of the
 * plan's: "Trattoria Da Enzo" for "Da Enzo al 29", but "A Casa do Paladar" for
 * "Paladar da Prata" too. 0 for another name.
 */
function wordsAgree(ours: string[], theirs: string[]): 0 | 1 | 2 {
  if (ours.join("").length >= 5 && ours.join("") === theirs.join("")) return 2;
  const [short, long] = ours.length <= theirs.length ? [ours, theirs] : [theirs, ours];
  if (short.length === 0 || !short.every((t) => long.includes(t))) return 0;
  if (short.length === long.length || short.length >= 2 || (short === ours && short[0].length >= 6)) return 2;
  return short === theirs ? 1 : 0;
}

/**
 * How surely Google's name names the activity's place: 2 for the same name, 1
 * for one word in common (the same place only where the plan puts it), 0 for
 * another. Google's is taken whole and in its parts ("Kong - Food Made With
 * Compassion"), and without the words of where the plan puts the place: Google
 * names a branch by its street, quarter or town ("Padella Borough Market",
 * "Mama Eat Roma").
 */
export function nameAgreement(activity: Named, google: string): 0 | 1 | 2 {
  const named = new Set(nameTokens(activity.name));
  const where = new Set(
    [activity.location, activity.address].flatMap((s) => (s ? nameTokens(s) : [])).filter((t) => !named.has(t)),
  );
  const ours = nameVariants([activity.name, searchName(activity.name)], true).map((v) => ownWords(v));
  const theirs = [google, ...google.split(/\s+[|–—-]\s+|\s*[|,()]\s*/)].map((v) => ownWords(v, where));
  let best: 0 | 1 | 2 = 0;
  for (const a of ours) for (const b of theirs) best = Math.max(best, wordsAgree(a, b)) as 0 | 1 | 2;
  return best;
}

/** Whether two of the plan's names are one place: "Ao 26 - Vegan Food Project" and "Vegan lunch at Ao 26". */
const samePlace = (a: string, b: string) => nameAgreement({ name: a }, b) === 2 || nameAgreement({ name: b }, a) === 2;

export type PlaceStatus = "open" | "closed" | "missing";

/**
 * What Maps says of an activity's place, from what a search for it found:
 * open, closed, or missing (no place to eat by that name near it). Of a
 * chain's branches, only one near the activity's point counts: another open
 * across town doesn't open the one the plan sends the traveller to.
 */
export function placeStatus(activity: Named, places: FoundPlace[]): PlaceStatus {
  const point = pointOf(activity);
  /** Metres from the activity's point; null when either has none. */
  const metres = (p: FoundPlace) =>
    point && typeof p.location?.latitude === "number" && typeof p.location.longitude === "number"
      ? distanceM(point.lat, point.lng, p.location.latitude, p.location.longitude)
      : null;
  const named = places.filter((p) => {
    if (!p.displayName?.text || !(p.types ?? []).some((t) => EATS.test(t))) return false;
    const m = metres(p);
    const agreement = nameAgreement(activity, p.displayName.text);
    return agreement === 2 || (agreement === 1 && m !== null && m <= HERE_M);
  });
  // Several by the name are a chain's branches, and the plan means the one at its point.
  const reach = named.length > 1 ? HERE_M : NEAR_M;
  const here = named.filter((p) => (metres(p) ?? 0) <= reach);
  if (here.length === 0) return "missing";
  return here.some((p) => !CLOSED.has(p.businessStatus ?? "")) ? "open" : "closed";
}

/** Google's places for a query, near the point when there is one; null when the search failed. */
async function searchPlaces(textQuery: string, near: Point | null): Promise<FoundPlace[] | null> {
  for (let attempt = 0; ; attempt++) {
    const places = await textSearch<FoundPlace>(
      {
        textQuery,
        maxResultCount: RESULTS,
        ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius: BIAS_M } } } : {}),
      },
      FIELD_MASK,
      "places:searchText (place to eat)",
      AbortSignal.timeout(SEARCH_TIMEOUT_MS)
    );
    // Google now and then answers a place it knows with nothing: asked again, it finds it.
    if (!places || places.length > 0 || attempt > 0) return places;
  }
}

/** Whether a place to eat Google found has a name that is one word of the plan's, or the plan's one word of its. */
const partlyNamed = (activity: Named, { displayName, types }: FoundPlace) => {
  const google = displayName?.text ?? "";
  if (!(types ?? []).some((t) => EATS.test(t))) return false;
  return nameAgreement(activity, google) === 1 || nameAgreement({ name: google }, activity.name) === 1;
};

/**
 * What Maps says of a named place to eat with no point to go by. Null when the
 * search failed, or when Google's name is only partly the plan's: with no point
 * it may be the place ("Trattoria Da Enzo" for "Da Enzo al 29", "Lokál Dlouhá"
 * for "Lokál") or another, so Maps hasn't said either way.
 */
export async function lookUpPlaceToEat(name: string, where: string): Promise<PlaceStatus | null> {
  const places = await searchPlaces([searchName(name), where].filter(Boolean).join(", "), null);
  if (!places) return null;
  const activity = { name, location: where };
  const status = placeStatus(activity, places);
  return status === "missing" && places.some((place) => partlyNamed(activity, place)) ? null : status;
}

export interface PlacesToEatOptions {
  destination: string;
  /** The trip's diets; no check without one, unless `withoutDiet`. */
  dietary: string[];
  /** A kept trip is checked with no diet too, for closed places only. */
  withoutDiet?: boolean;
  budgetTier: BudgetTier;
  travelStyle?: "classic" | "backpacker";
  language?: SupportedLanguage;
  userId?: string;
}

/** What the check found and did. */
export interface PlacesToEatResult {
  /** Places to eat looked up. */
  checked: number;
  /** Closed on Maps. */
  closed: number;
  /** Not on Maps. */
  missing: number;
  /** Named in the plan's own words as serving what the diet rules out, open or not. */
  unsuited: number;
  /** Written again as an open place. */
  replaced: number;
  /** Closed on Maps or against the diet, and no try found an open place: left out. */
  dropped: number;
  /** Not on Maps, and no try found an open place: kept, marked unverified. */
  kept: number;
  /** Searches Google didn't answer, or past the plan's share: those places stay as written. */
  unanswered: number;
  /** What the model's tries cost. */
  costUsd: number;
  /** What was done to each place replaced, left out or kept unverified. */
  changes: PlaceChange[];
}

type DayInPlan = { city?: unknown; activities?: unknown };

export interface PlacesToEatCheck {
  /**
   * Every place to eat in `days` looked up, and those closed or missing replaced
   * by open ones, in place. With none found, a closed one is left out and a missing
   * one kept, marked unverified. A new place repeats none in `others`, the rest of
   * the trip.
   */
  finish(days: ItineraryDay[], others?: ItineraryDay[]): Promise<PlacesToEatResult>;
}

/**
 * The check for one plan, or null when there is nothing to check: no diet (unless
 * `withoutDiet`), no Google key, or PLACES_TO_EAT_CHECK set to "false".
 */
export function placesToEatCheck(opts: PlacesToEatOptions): PlacesToEatCheck | null {
  const key = process.env.GOOGLE_PLACES_API_KEY || "";
  const hasDiet = opts.dietary.length > 0;
  if (!key || process.env.PLACES_TO_EAT_CHECK === "false" || (!hasDiet && !opts.withoutDiet)) return null;

  const searches = new Map<string, Promise<FoundPlace[] | null>>();
  const areaOf = (day: DayInPlan) => (typeof day.city === "string" && day.city ? day.city : opts.destination);
  // Every place in the trip so far, so a new one repeats none, and two get different ones.
  const names: string[] = [];
  const inTrip = (name: string) => names.some((n) => samePlace(n, name));
  // The model's calls.
  const meter = new GeminiCostMeter();

  /** What a search for the activity found, once per name and area; null when there is no answer. */
  const found = (activity: Named, area: string): Promise<FoundPlace[] | null> => {
    const query = `${searchName(activity.name)}, ${area}`;
    let search = searches.get(query);
    if (!search) {
      if (searches.size >= MAX_SEARCHES) return Promise.resolve(null);
      search = searchPlaces(query, pointOf(activity));
      searches.set(query, search);
    }
    return search;
  };

  /** An open place in place of the activity, the first of the model's options that is; null when none is. */
  const openInstead = (activity: Activity, day: ItineraryDay, area: string): Promise<Activity | null> =>
    meter.run(async () => {
      const tried = [activity.name];
      for (let round = 0; round < ROUNDS; round++) {
        const options = await replacementOptions(
          {
            destination: area,
            activityToReplace: activity,
            dayContext: day,
            budgetTier: opts.budgetTier,
            existingActivityNames: [...names, ...tried],
            preferences: { similarTo: true },
            travelStyle: opts.travelStyle,
            dietary: opts.dietary,
            language: opts.language,
            userId: opts.userId,
          },
          OPTIONS,
        ).catch(() => []);
        for (const fresh of options) {
          // One the trip has already, or one its own words rule out, needs no lookup.
          if (!inTrip(fresh.name) && !namesRuledOutFood(fresh, opts.dietary)) {
            const places = await found(fresh, area);
            // Unanswered, a new place is no worse a bet than one Maps has as closed.
            if ((!places || placeStatus(fresh, places) === "open") && !inTrip(fresh.name)) {
              names.push(fresh.name);
              withActivityDefaults({ activities: [fresh] });
              return fresh;
            }
          }
          tried.push(fresh.name);
        }
      }
      return null;
    });

  return {
    async finish(days, others = []) {
      const result: PlacesToEatResult = { checked: 0, closed: 0, missing: 0, unsuited: 0, replaced: 0, dropped: 0, kept: 0, unanswered: 0, costUsd: 0, changes: [] };
      // The whole trip, so a new place repeats none of it.
      names.splice(0, names.length, ...[...days, ...others].flatMap((d) => (d.activities ?? []).map((a) => a.name)));

      const bad: { day: ItineraryDay; activity: Activity; area: string; status: "closed" | "missing" | "unsuited" }[] = [];
      await Promise.all(
        days.flatMap((day) =>
          day.activities.filter(isPlaceToEat).map(async (activity) => {
            const area = areaOf(day);
            if (namesRuledOutFood(activity, opts.dietary)) {
              result.checked++;
              result.unsuited++;
              bad.push({ day, activity, area, status: "unsuited" });
              return;
            }
            const places = await found(activity, area);
            result.checked++;
            if (!places) {
              result.unanswered++;
              return;
            }
            const status = placeStatus(activity, places);
            if (status === "open") return;
            result[status]++;
            if (status === "missing" && !hasDiet) return;
            bad.push({ day, activity, area, status });
          }),
        ),
      );

      const instead = new Map<Activity, Activity | null>();
      await Promise.all(bad.map(async ({ day, activity, area }) => instead.set(activity, await openInstead(activity, day, area))));

      for (const { day, activity, status } of bad) {
        const fresh = instead.get(activity);
        const at = day.activities.indexOf(activity);
        const change = { day: day.day_number, ...(activity.id ? { id: activity.id } : {}), name: activity.name };
        if (fresh) {
          day.activities[at] = fresh;
          result.replaced++;
          result.changes.push({ ...change, to: fresh });
        } else if (status === "missing") {
          day.activities[at] = { ...activity, unverified: true };
          result.kept++;
          result.changes.push({ ...change, to: null, unverified: true });
        } else {
          day.activities.splice(at, 1);
          result.dropped++;
          result.changes.push({ ...change, to: null });
        }
      }
      result.costUsd = meter.usd;
      return result;
    },
  };
}
