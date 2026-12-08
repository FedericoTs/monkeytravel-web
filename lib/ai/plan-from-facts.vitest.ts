/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { SchemaType } from "@/lib/ai/genai-compat";
import { determineTimeSlot } from "@/lib/utils/activity-id";
import type { OutlineDay } from "@/lib/ai/trip-outline";
import type { TripCreationParams } from "@/types";
import {
  dayFactsQuestion,
  dayFactsSchema,
  dayWindow,
  factsFor,
  hoursOnDate,
  itineraryDay,
  lunchHours,
  mealPlace,
  readDayFacts,
  readPlace,
  samePlace,
  scheduleDay,
  servesOn,
  sunsetAt,
  tradedDays,
  travelMinutes,
  type DayWindow,
  type PlaceFacts,
} from "./plan-from-facts";

// Rome; the trips below start on a Monday.
const ROME = { lat: 41.8986, lng: 12.4769 };
const MADRID = { lat: 40.4168, lng: -3.7038 };
const place = (name: string, over: Partial<PlaceFacts> = {}): PlaceFacts => ({
  name,
  kind: "sight",
  ...ROME,
  minutes: 60,
  opens: 0,
  closes: 24 * 60 - 1,
  shutWeekdays: [],
  evening: false,
  serves: "neither",
  price: 0,
  currency: "EUR",
  booking: false,
  description: `${name}, in a sentence.`,
  tip: "",
  address: "",
  ...over,
});
const eat = (name: string, serves: PlaceFacts["serves"] = "both", over: Partial<PlaceFacts> = {}) =>
  place(name, { kind: "restaurant", serves, minutes: 75, price: 25, ...over });
const H = (h: number, m = 0) => h * 60 + m;
const params = (over: Partial<TripCreationParams> = {}) =>
  ({ destination: "Rome, Italy", startDate: "2027-04-12", endDate: "2027-04-19", budgetTier: "balanced", pace: "moderate", vibes: [], interests: [], ...over }) as TripCreationParams;
const day: OutlineDay = { day_number: 3, theme: "Old Rome", area: "Centro Storico", places: ["Pantheon", "Trevi Fountain"], lunch: "Armando al Pantheon", dinner: "Da Enzo al 29" };

describe("the day's question and its answer", () => {
  it("asks only facts about the day's places, two spare sights, and the destination's words on day 1 only", () => {
    const q = dayFactsQuestion(params(), day, ["Colosseum", "Roscioli"], "it", false);
    expect(q).toContain("day 3 of a trip from 2027-04-12 to 2027-04-19: Wednesday 2027-04-14, in Centro Storico.");
    expect(q).toContain("The day's places: Pantheon; Trevi Fountain.");
    expect(q).toContain("Lunch: Armando al Pantheon.");
    expect(q).toContain("Dinner: Da Enzo al 29.");
    expect(q).toContain("two spare sights (spare: true) near Centro Storico");
    expect(q).toContain("A spare sight is never one of these, planned on the trip's other days: Colosseum; Roscioli.");
    expect(q).toContain("in Italian.");
    expect(q).not.toContain("describe the destination");
    expect(dayFactsQuestion(params(), { ...day, day_number: 1 }, [], "en", true)).toContain("describe the destination (trip)");
    // No time is asked for a visit: the code sets them.
    expect(q).not.toMatch(/start time|what time/i);
    expect(Object.keys(dayFactsSchema(false).properties ?? {})).toEqual(["places"]);
    expect(dayFactsSchema(true).required).toEqual(["places", "trip"]);
  });

  // Live, a Lisbon trip starting on a Monday: day 1's lunch place was shut that day, the day kept no lunch, and the
  // lunch step after leaves a trip's first and last days alone. The answer brings a stand-in for such a meal.
  it("asks a stand-in place to eat for each meal the day lists, and none for a day with no meal", () => {
    const q = dayFactsQuestion(params(), day, [], "en", false);
    expect(q).toContain(
      "And for each meal listed above, add one other place to eat for it (spare: true), open for that meal on Wednesday and near Centro Storico: a stand-in in case the listed one is shut or doesn't serve it."
    );
    // A day the traveller has no meal on (arriving after lunch, leaving before dinner) is asked for none.
    expect(dayFactsQuestion(params(), { ...day, lunch: undefined, dinner: undefined }, [], "en", false)).not.toContain("place to eat for it");
  });

  it("reads a place with its pin, kind, hours and meals, and leaves out one it can't place", () => {
    const read = readPlace({ name: " Pantheon ", kind: "church", lat: 41.8986, lng: 12.4769, minutes: 45, opens: "09:00", closes: "19:00", shut_weekdays: [9, 2, "x"], serves: "neither", price: 5, currency: "eur", booking: true, address: "Piazza della Rotonda", description: "A temple.", tip: "Go early." });
    expect(read).toMatchObject({ name: "Pantheon", kind: "church", minutes: 45, opens: H(9), closes: H(19), shutWeekdays: [2], price: 5, currency: "EUR", booking: true });
    expect(readPlace({ name: "Nowhere", kind: "sight", lat: 0, lng: 0 })).toBeNull();
    expect(readPlace({ name: "Pantheon", kind: "castle", lat: 41.9, lng: 12.5 })).toBeNull();
    expect(readPlace({ kind: "sight", lat: 41.9, lng: 12.5 })).toBeNull();
    // A closing time past midnight is open to the day's end; a visit's length stays between 15 minutes and 5 hours.
    expect(readPlace({ name: "Bar", kind: "activity", lat: 41.9, lng: 12.5, minutes: 900, opens: "18:00", closes: "02:00" })).toMatchObject({ minutes: 300, opens: H(18), closes: H(24) - 1 });
    // A place to eat with no meals said serves both.
    expect(readPlace({ name: "Trattoria", kind: "restaurant", lat: 41.9, lng: 12.5 })?.serves).toBe("both");
  });

  it("matches the listed places by name, keeps spare sights apart, and spare places to eat apart again", () => {
    const facts = readDayFacts(
      {
        places: [
          { name: "Pantheon (Santa Maria ad Martyres)", spare: false, kind: "church", lat: 41.8986, lng: 12.4769 },
          { name: "Trevi Fountain", spare: false, kind: "sight", lat: 41.9009, lng: 12.4833 },
          { name: "Sant'Ivo alla Sapienza", spare: true, kind: "church", lat: 41.8986, lng: 12.4747 },
          { name: "Trevi Fountain", spare: true, kind: "sight", lat: 41.9009, lng: 12.4833 },
          { name: "Gelateria del Teatro", spare: true, kind: "cafe", lat: 41.9, lng: 12.47 },
          { name: "A place no day lists", spare: false, kind: "sight", lat: 41.9, lng: 12.47 },
        ],
        trip: { description: "The eternal city.", best_for: ["history", "food", "art", "walks", "more"], weather_note: "Mild.", highlights: ["The Pantheon at opening"], packing: ["Walking shoes"] },
      },
      day
    );
    expect([...facts.places.values()].map((p) => p.name)).toEqual(["Pantheon", "Trevi Fountain"]);
    expect(facts.spares.map((p) => p.name)).toEqual(["Sant'Ivo alla Sapienza"]);
    expect(facts.spareMeals.map((p) => p.name)).toEqual(["Gelateria del Teatro"]);
    expect(facts.trip).toEqual({ description: "The eternal city.", best_for: ["history", "food", "art", "walks"], weather_note: "Mild.", highlights: ["The Pantheon at opening"], packing: ["Walking shoes"] });
    expect(readDayFacts(null, day)).toEqual({ places: new Map(), spares: [], spareMeals: [] });
  });

  // Seen live in Paris, twice: the outline wrote "Basilique du Sacré-Cœur de Montmartre", the answer "Basilique du
  // Sacre-Coeur de Montmartre". Accents were read alike, the joined letter wasn't, and the day lost its main sight.
  it("finds a listed place the answer writes in plain letters for joined ones (œ, ı, ł, ø, ß)", () => {
    const listed = ["Basilique du Sacré-Cœur de Montmartre", "Topkapı Palace", "Łazienki Park", "Bygdøy Folk Museum", "Schloß Charlottenburg"];
    const plain = ["Basilique du Sacre-Coeur de Montmartre", "Topkapi Palace", "Lazienki Park", "Bygdoy Folk Museum", "Schloss Charlottenburg"];
    const facts = readDayFacts(
      { places: plain.map((name, i) => ({ name, spare: false, kind: "sight", lat: 41.9 + i / 100, lng: 12.48, minutes: 60 })) },
      { ...day, places: listed, lunch: undefined, dinner: undefined }
    );
    for (const name of listed) expect(factsFor(facts, name)?.minutes, name).toBe(60);
    expect(samePlace("Sacré-Cœur", "Basilique du Sacre Coeur")).toBe(true);
    expect(samePlace("Ærø Island", "Aero Island")).toBe(true);
  });

  // "Pantheon" is in "Armando al Pantheon": the restaurant's facts were taken for the sight's, and the lunch had none.
  it("matches a name exactly first, and a place to eat only to the day's meals, so a restaurant named after a sight stays apart", () => {
    const rome = { ...day, places: ["Pantheon"], lunch: "Armando al Pantheon", dinner: "Da Enzo al 29" };
    const facts = readDayFacts(
      {
        places: [
          { name: "Pantheon", spare: false, kind: "church", lat: 41.8986, lng: 12.4769, minutes: 45 },
          { name: "Armando al Pantheon", spare: false, kind: "restaurant", lat: 41.8984, lng: 12.4766, minutes: 75, serves: "both" },
          { name: "Da Enzo", spare: false, kind: "restaurant", lat: 41.8889, lng: 12.4766, serves: "dinner" },
        ],
      },
      rome
    );
    expect(facts.places.get("pantheon")).toMatchObject({ kind: "church", minutes: 45 });
    expect(facts.places.get("armando al pantheon")).toMatchObject({ name: "Armando al Pantheon", kind: "restaurant" });
    // A shorter name still finds its listed meal, a place to eat finds no sight, and the first answer for a name stays.
    expect(facts.places.get("da enzo al 29")).toMatchObject({ name: "Da Enzo al 29", serves: "dinner" });
    const twice = readDayFacts(
      {
        places: [
          { name: "Pantheon Café", spare: false, kind: "cafe", lat: 41.8985, lng: 12.4768 },
          { name: "Pantheon", spare: false, kind: "church", lat: 41.8986, lng: 12.4769, minutes: 45 },
          { name: "Pantheon", spare: false, kind: "sight", lat: 41.9, lng: 12.48, minutes: 90 },
        ],
      },
      { ...day, places: ["Pantheon"], lunch: undefined, dinner: undefined }
    );
    expect([...twice.places.values()]).toEqual([expect.objectContaining({ name: "Pantheon", kind: "church", minutes: 45 })]);
    // A meal at a market, answered as a market, is still the day's lunch by its exact name.
    const market = readDayFacts(
      { places: [{ name: "Mercado de San Miguel", spare: false, kind: "market", lat: 40.4154, lng: -3.7088, serves: "both" }] },
      { ...day, places: ["Plaza Mayor"], lunch: "Mercado de San Miguel", dinner: undefined }
    );
    expect(market.places.get("mercado de san miguel")).toMatchObject({ kind: "market" });
  });

  it("never judges a place to eat by a sight's checked hours: a restaurant named after the Pantheon is open on Christmas", () => {
    const armando = { ...place("Armando al Pantheon", { kind: "restaurant", serves: "both" }) };
    expect(servesOn(armando, "lunch", "Rome, Italy", "2027-12-25")).toBe(true);
    // The Pantheon itself is shut that day by its list.
    expect(hoursOnDate(place("Pantheon", { kind: "church" }), "Rome, Italy", "2027-12-25")).toBeNull();
  });

  // Seen in real answers: shut days numbered from Monday ("Museu do Fado: [0]"), and accented letters written as a
  // reference ("Pal&#xE1;cio") or lost to a digit ("Pal3cio", "Cole3o", "Bel3m").
  it("asks shut days by name and reads them so, and reads a letter written as a reference as the letter", () => {
    const days = dayFactsSchema(false).properties?.places as { items: { properties: Record<string, { items?: { enum?: string[] } }>; required: string[] } };
    expect(days.items.properties.shut_days.items?.enum).toEqual(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]);
    expect(days.items.required).toContain("shut_days");
    expect(readPlace({ name: "Pal&#xE1;cio Nacional da Ajuda", kind: "museum", lat: 38.707, lng: -9.198, shut_days: ["monday", "Tuesday", "funday"], description: "Caf&eacute; &amp; palace &#233;" })).toMatchObject({
      name: "Palácio Nacional da Ajuda",
      shutWeekdays: [1, 2],
      description: "Caf&eacute; & palace é",
    });
    // An answer in the old shape still reads.
    expect(readPlace({ name: "Museo", kind: "museum", lat: 41.9, lng: 12.48, shut_weekdays: [1] })?.shutWeekdays).toEqual([1]);
  });

  it("asks whether a place is at its best at sunset or after dark, and reads only a plain yes as one", () => {
    expect(dayFactsQuestion(params(), day, [], "en", false)).toContain("whether it is at its best at sunset or after dark");
    const placeSchema = (dayFactsSchema(false).properties?.places as { items: { required: string[]; properties: Record<string, unknown> } }).items;
    expect(placeSchema.required).toContain("evening");
    expect(placeSchema.properties.evening).toMatchObject({ type: SchemaType.BOOLEAN });
    const raw = { name: "Hongdae", kind: "neighbourhood", lat: 37.5563, lng: 126.9236 };
    expect(readPlace({ ...raw, evening: true })?.evening).toBe(true);
    expect(readPlace({ ...raw, evening: "yes" })?.evening).toBe(false);
    expect(readPlace(raw)?.evening).toBe(false);
  });

  it("leaves out a spare whose name lost a letter to a digit, and keeps one written right", () => {
    const facts = readDayFacts(
      {
        places: [
          { name: "Museu Cole3o Berardo", spare: true, kind: "museum", lat: 38.695, lng: -9.208 },
          { name: "Museu Coleção Berardo", spare: true, kind: "museum", lat: 38.695, lng: -9.208 },
          { name: "Comptoir Parisien Bel3m", spare: true, kind: "restaurant", lat: 38.697, lng: -9.205 },
        ],
      },
      day
    );
    expect(facts.spares.map((p) => p.name)).toEqual(["Museu Coleção Berardo"]);
    expect(facts.spareMeals).toEqual([]);
  });

  it("takes two names for one place only when one holds all of the other's words", () => {
    expect(samePlace("Teotihuacan Pyramid of the Sun", "Pyramid of the Sun")).toBe(true);
    expect(samePlace("Musée d'Orsay", "musee d orsay")).toBe(true);
    expect(samePlace("Sun", "Pyramid of the Sun")).toBe(false);
    expect(samePlace("Castel Sant'Angelo", "Ponte Sant'Angelo")).toBe(false);
    expect(samePlace("", "Pantheon")).toBe(false);
    // Whole words only: a name inside another's word is another place.
    expect(samePlace("Teatro Real", "Teatro Reale")).toBe(false);
    expect(samePlace("Plaza Mayor", "Plaza Mayorga, Valladolid")).toBe(false);
  });
});

describe("the part of a day the plan may fill", () => {
  it("starts by the pace, later for a honeymoon", () => {
    expect(dayWindow(params(), 2, 8)).toEqual({ start: H(9, 30), end: H(22, 30), lunch: true, dinner: true, visits: true, rest: null, dinnerBy: null });
    expect(dayWindow(params({ pace: "relaxed" }), 2, 8)?.start).toBe(H(10));
    expect(dayWindow(params({ pace: "active" }), 2, 8)?.start).toBe(H(9));
    expect(dayWindow(params({ pace: "active", occasion: { kind: "honeymoon", date: "2027-04-12" } }), 2, 8)?.start).toBe(H(10));
  });

  it("fits the first day to the arrival and the last to the leaving, as the plan prompt says", () => {
    const arriving = (when: "morning" | "afternoon" | "evening" | "night") => dayWindow(params({ arrival: { when, date: "2027-04-12" } }), 1, 8);
    expect(arriving("morning")).toMatchObject({ start: H(11), lunch: true, visits: true });
    expect(arriving("afternoon")).toMatchObject({ start: H(15, 30), lunch: false, dinner: true, visits: true });
    expect(arriving("evening")).toMatchObject({ start: H(19, 30), lunch: false, dinner: true, visits: false });
    expect(arriving("night")).toBeNull();
    const leaving = (when: "morning" | "afternoon" | "evening") => dayWindow(params({ departure: { when, date: "2027-04-19" } }), 8, 8);
    expect(leaving("morning")).toBeNull();
    expect(leaving("afternoon")).toMatchObject({ end: H(12, 30), lunch: false, dinner: false });
    expect(leaving("evening")).toMatchObject({ end: H(16), lunch: true, dinner: false });
    // Only on those days, and only for those dates.
    expect(dayWindow(params({ arrival: { when: "night", date: "2027-04-12" } }), 2, 8)).not.toBeNull();
    expect(dayWindow(params({ arrival: { when: "night", date: "2027-04-13" } }), 1, 8)).not.toBeNull();
  });

  it("gives a family with a child under 3 a nap after lunch and dinner by 18:30, and 3 to 6 dinner by 19:00", () => {
    expect(dayWindow(params({ tripIntent: "family", childrenAges: ["under3", "7to12"] }), 2, 8)).toMatchObject({ rest: { from: H(13, 30), until: H(15, 30) }, dinnerBy: H(18, 30) });
    expect(dayWindow(params({ tripIntent: "family", childrenAges: ["3to6"] }), 2, 8)).toMatchObject({ rest: null, dinnerBy: H(19) });
    expect(dayWindow(params({ tripIntent: "family", childrenAges: ["teen"] }), 2, 8)).toMatchObject({ rest: null, dinnerBy: null });
    expect(dayWindow(params({ tripIntent: "couple", childrenAges: ["under3"] }), 2, 8)).toMatchObject({ rest: null, dinnerBy: null });
  });
});

describe("time between stops, meals and hours", () => {
  it("walks up to 1.2 km and rides further", () => {
    expect(travelMinutes(null, ROME)).toBe(0);
    expect(travelMinutes(ROME, { lat: 41.9009, lng: 12.4833 })).toBe(10); // ~0.6 km on foot
    expect(travelMinutes(ROME, { lat: 41.8902, lng: 12.4922 })).toBe(15); // ~1.6 km: a ride
    expect(travelMinutes(ROME, { lat: 41.9, lng: 12.4769 })).toBe(5); // next door
  });

  it("has lunch from 14:00 in Spain and from 12:30 elsewhere", () => {
    expect(lunchHours(MADRID)).toEqual({ from: H(14), by: H(15, 15) });
    expect(lunchHours(ROME)).toEqual({ from: H(12, 30), by: H(14) });
    expect(lunchHours(null)).toEqual({ from: H(12, 30), by: H(14) });
  });

  it("takes the checked list's hours first: the Louvre is shut on Tuesdays and open late on Wednesdays", () => {
    const louvre = place("Musée du Louvre", { kind: "museum", minutes: 180, opens: H(10), closes: H(17) });
    expect(hoursOnDate(louvre, "Paris, France", "2027-04-13")).toBeNull();
    expect(hoursOnDate(louvre, "Paris, France", "2027-04-14")).toEqual({ open: H(9), close: H(21) });
    // Last entry 17:00 with a three-hour visit: it ends by 18:00, its closing.
    expect(hoursOnDate(louvre, "Paris, France", "2027-04-15")).toEqual({ open: H(9), close: H(18) });
    // Not on the list: the answer's hours, and its shut weekdays.
    const shop = place("Bottega", { opens: H(10), closes: H(19), shutWeekdays: [1] });
    expect(hoursOnDate(shop, "Rome, Italy", "2027-04-12")).toBeNull();
    expect(hoursOnDate(shop, "Rome, Italy", "2027-04-13")).toEqual({ open: H(10), close: H(19) });
  });

  it("has a meal only where it is served that day, else at a spare place to eat the trip doesn't hold", () => {
    const lunchOnly = eat("Armando al Pantheon", "lunch");
    const mondayShut = eat("Da Enzo", "both", { shutWeekdays: [1] });
    expect(servesOn(lunchOnly, "lunch", "Rome, Italy", "2027-04-13")).toBe(true);
    expect(servesOn(lunchOnly, "dinner", "Rome, Italy", "2027-04-13")).toBe(false);
    expect(servesOn(mondayShut, "dinner", "Rome, Italy", "2027-04-12")).toBe(false);
    expect(servesOn(null, "lunch", "Rome, Italy", "2027-04-12")).toBe(false);
    const taken = ["Roscioli"];
    const spares = [eat("Roscioli", "both"), eat("Pizzeria da Baffetto", "dinner")];
    expect(mealPlace(mondayShut, spares, "dinner", "Rome, Italy", "2027-04-12", taken)?.name).toBe("Pizzeria da Baffetto");
    expect(taken).toContain("Pizzeria da Baffetto");
    expect(mealPlace(mondayShut, spares, "lunch", "Rome, Italy", "2027-04-12", taken)).toBeNull();
    expect(mealPlace(lunchOnly, spares, "lunch", "Rome, Italy", "2027-04-12", taken)?.name).toBe("Armando al Pantheon");
  });

  // Read by eye on facts trips: dinner at Kayaba Coffee at 18:30 (its answer: 08:00-18:00) and at a Goa café shut at
  // 15:00; lunch at 13:05 at a rice-soup place opening at 16:00.
  it("has lunch only where it opens by the lunch hour's last start, and dinner at a café only if it stays open for it", () => {
    const night = eat("Khao Tom", "lunch", { opens: H(16), closes: H(23) });
    const midday = eat("Trattoria", "lunch", { opens: H(13, 30), closes: H(15) });
    expect(servesOn(night, "lunch", "Rome, Italy", "2027-04-13")).toBe(false);
    expect(servesOn(midday, "lunch", "Rome, Italy", "2027-04-13")).toBe(true);
    expect(servesOn({ ...midday, opens: H(14, 30) }, "lunch", "Rome, Italy", "2027-04-13")).toBe(false);
    // In Spain lunch starts until 15:15.
    expect(servesOn({ ...midday, ...MADRID, opens: H(14, 30) }, "lunch", "Madrid, Spain", "2027-04-13")).toBe(true);
    const dayCafe = eat("Kayaba Coffee", "dinner", { kind: "cafe", opens: H(8), closes: H(18) });
    const lateCafe = eat("Caffè della Sera", "dinner", { kind: "cafe", opens: H(8), closes: H(22) });
    expect(servesOn(dayCafe, "dinner", "Rome, Italy", "2027-04-13")).toBe(false);
    expect(servesOn(lateCafe, "dinner", "Rome, Italy", "2027-04-13")).toBe(true);
    // An hour into Rome's 19:30 dinner hour: open until 20:30 is enough, until 20:00 isn't.
    expect(servesOn({ ...lateCafe, closes: H(20, 30) }, "dinner", "Rome, Italy", "2027-04-13")).toBe(true);
    expect(servesOn({ ...lateCafe, closes: H(20) }, "dinner", "Rome, Italy", "2027-04-13")).toBe(false);
    // A restaurant whose answer gave its lunch service only still has dinner.
    expect(servesOn(eat("Da Enzo", "both", { opens: H(12), closes: H(15) }), "dinner", "Rome, Italy", "2027-04-13")).toBe(true);
    const standIn = eat("Osteria", "dinner");
    expect(mealPlace(dayCafe, [standIn], "dinner", "Rome, Italy", "2027-04-13", [])?.name).toBe("Osteria");
  });
});

const window = (over: Partial<DayWindow> = {}): DayWindow => ({ start: H(9, 30), end: H(22, 30), lunch: true, dinner: true, visits: true, rest: null, dinnerBy: null, ...over });
const slots = (s: ReturnType<typeof scheduleDay>) => s.slots.map((x) => ({ name: x.place.name, start: x.start, end: x.start + x.minutes, meal: x.meal, spare: x.spare }));
const noOverlap = (list: Array<{ start: number; end: number }>) => list.every((x, i) => i === 0 || x.start >= list[i - 1].end);

describe("a day put in time", () => {
  const colosseum = place("Colosseum", { lat: 41.8902, lng: 12.4922, minutes: 120, opens: H(9), closes: H(19) });
  const pantheon = place("Pantheon", { ...ROME, minutes: 45, opens: H(9), closes: H(19) });
  const trevi = place("Trevi Fountain", { lat: 41.9009, lng: 12.4833, minutes: 30 });
  const lunch = eat("Armando al Pantheon", "both", { lat: 41.8984, lng: 12.4766 });
  const dinner = eat("Da Enzo al 29", "dinner", { lat: 41.8889, lng: 12.4766 });
  const base = { date: "2027-04-14", destination: "Rome, Italy", window: window(), visits: [colosseum, pantheon, trevi], lunch, dinner, spares: [], taken: [] as string[] };

  it("holds every visit inside its hours, lunch at the lunch hour and dinner at the local hour, one after another", () => {
    const out = scheduleDay({ ...base, taken: [] });
    const list = slots(out);
    expect(out.left).toEqual([]);
    expect(list.map((x) => x.name).sort()).toEqual(["Armando al Pantheon", "Colosseum", "Da Enzo al 29", "Pantheon", "Trevi Fountain"]);
    expect(noOverlap(list)).toBe(true);
    const at = (name: string) => list.find((x) => x.name === name)!;
    expect(at("Armando al Pantheon").meal).toBe("lunch");
    expect(at("Armando al Pantheon").start).toBeGreaterThanOrEqual(H(12, 30));
    expect(at("Armando al Pantheon").start).toBeLessThanOrEqual(H(14));
    // Dinner in Rome is from 19:30 (lib/ai/meal-hours.ts).
    expect(at("Da Enzo al 29")).toMatchObject({ meal: "dinner", start: H(19, 30) });
    expect(at("Colosseum").start).toBeGreaterThanOrEqual(H(9));
    expect(at("Colosseum").end).toBeLessThanOrEqual(H(19));
    expect(list[0].start).toBeGreaterThanOrEqual(H(9, 30));
    // The morning is spent on a visit open then, not waiting for lunch.
    expect(list[0]).toMatchObject({ start: H(9, 30), meal: undefined });
    expect(list.every((x) => x.start % 5 === 0)).toBe(true);
  });

  // Made-up names: a real one on the checked list keeps the list's hours, whatever the answer says.
  it("waits for a place to open, and puts one that shuts at noon in the morning", () => {
    const late = place("Palazzo del Pomeriggio", { minutes: 120, opens: H(14), closes: H(19) });
    const early = place("Mercato del Mattino", { kind: "market", minutes: 60, opens: H(7), closes: H(12) });
    const list = slots(scheduleDay({ ...base, visits: [late, early], taken: [] }));
    expect(list.find((x) => x.name === "Palazzo del Pomeriggio")!.start).toBeGreaterThanOrEqual(H(14));
    expect(list.find((x) => x.name === "Mercato del Mattino")!.end).toBeLessThanOrEqual(H(12));
    // The wait for the afternoon place is the lunch hour: lunch is had then, not lost.
    expect(list.find((x) => x.meal === "lunch")).toMatchObject({ name: "Armando al Pantheon", start: H(12, 30) });
    expect(noOverlap(list)).toBe(true);
  });

  // Seen live in Bangkok: a day whose one sight was an evening riverfront market began at 16:00 with no lunch. Lunch was
  // weighed only before a visit reached by lunchtime, not one that doesn't open until after it.
  it("has lunch at the lunch hour before a visit that can't start until after it", () => {
    const evening = place("Mercato della Sera", { kind: "market", minutes: 120, opens: H(16), closes: H(23) });
    const list = slots(scheduleDay({ ...base, visits: [evening], taken: [] }));
    expect(list.map((x) => x.name)).toEqual(["Armando al Pantheon", "Mercato della Sera", "Da Enzo al 29"]);
    expect(list[0]).toMatchObject({ meal: "lunch", start: H(12, 30) });
    expect(list[1].start).toBe(H(16));
    expect(noOverlap(list)).toBe(true);
  });

  it("fills a free morning before the day's first stop with a spare sight, from where the day starts", () => {
    const evening = place("Mercato della Sera", { kind: "market", minutes: 120, opens: H(16), closes: H(23) });
    const near = place("Sant'Ivo alla Sapienza", { lat: 41.8987, lng: 12.4747, minutes: 45, opens: H(9), closes: H(19) });
    const list = slots(scheduleDay({ ...base, visits: [evening], spares: [near], taken: [] }));
    expect(list[0]).toMatchObject({ name: "Sant'Ivo alla Sapienza", spare: true, start: H(9, 30) });
    expect(list[1]).toMatchObject({ meal: "lunch", start: H(12, 30) });
    expect(noOverlap(list)).toBe(true);
    // From a stay across town, the ride there comes first.
    const stay = { lat: 41.9109, lng: 12.4964 };
    const fromStay = slots(scheduleDay({ ...base, visits: [evening], spares: [near], taken: [], from: stay }));
    expect(fromStay[0]).toMatchObject({ name: "Sant'Ivo alla Sapienza", start: H(9, 30) + travelMinutes(stay, near) });
  });

  it("takes the morning's spare near the day's first stop, not near the stay, and none too long to reach it in time", () => {
    const evening = place("Mercato della Sera", { kind: "market", minutes: 120, opens: H(16), closes: H(23) });
    const stay = { lat: 41.9109, lng: 12.4964 };
    const byTheStay = place("Villa del Mattino", { lat: 41.9105, lng: 12.496, minutes: 45, opens: H(9), closes: H(19) });
    const byLunch = place("Sant'Ivo alla Sapienza", { lat: 41.8987, lng: 12.4747, minutes: 45, opens: H(9), closes: H(19) });
    const list = slots(scheduleDay({ ...base, visits: [evening], spares: [byTheStay, byLunch], taken: [], from: stay }));
    expect(list[0]).toMatchObject({ name: "Sant'Ivo alla Sapienza", spare: true });
    const tooLong = place("Giro dei Castelli", { minutes: 240, opens: H(8), closes: H(20) });
    const none = slots(scheduleDay({ ...base, visits: [evening], spares: [tooLong], taken: [] }));
    expect(none.some((x) => x.spare)).toBe(false);
    expect(noOverlap(none)).toBe(true);
  });

  it("keeps a young child's nap free of a spare sight, and a day with nothing listed empty", () => {
    const near = place("Sant'Ivo alla Sapienza", { lat: 41.8987, lng: 12.4747, minutes: 45, opens: H(9), closes: H(19) });
    const nap = window({ start: H(11, 30), rest: { from: H(13, 30), until: H(15, 30) }, dinnerBy: H(18, 30) });
    const list = slots(scheduleDay({ ...base, window: nap, visits: [], spares: [near], taken: [] }));
    const spare = list.find((x) => x.spare)!;
    expect(spare.name).toBe("Sant'Ivo alla Sapienza");
    expect(spare.start).toBeGreaterThanOrEqual(H(15, 30));
    expect(scheduleDay({ ...base, visits: [], lunch: null, dinner: null, spares: [near], taken: [] }).slots).toEqual([]);
  });

  it("leaves a morning under two hours free, and the spare goes to the afternoon's stretch", () => {
    const evening = place("Mercato della Sera", { kind: "market", minutes: 120, opens: H(16), closes: H(23) });
    const near = place("Sant'Ivo alla Sapienza", { lat: 41.8987, lng: 12.4747, minutes: 45, opens: H(9), closes: H(19) });
    const list = slots(scheduleDay({ ...base, window: window({ start: H(11) }), visits: [evening], spares: [near], taken: [] }));
    expect(list[0]).toMatchObject({ meal: "lunch", start: H(12, 30) });
    const spare = list.find((x) => x.spare)!;
    expect(spare.name).toBe("Sant'Ivo alla Sapienza");
    expect(spare.start).toBeGreaterThanOrEqual(list[0].end);
    expect(spare.end).toBeLessThanOrEqual(H(16));
  });

  // The answer called the Centre Pompidou open 11:00-21:00; it is shut for works. Left out before the day is put in
  // time, its morning goes to a spare sight instead of a hole once the plan route takes it out.
  it("leaves out a place shut for long works on the day, whatever the answer says, and lets a spare take its time", () => {
    const pompidou = place("Centre Pompidou", { kind: "museum", lat: 48.8606, lng: 2.3522, minutes: 120, opens: H(11), closes: H(21) });
    expect(hoursOnDate(pompidou, "Paris, France", "2026-12-10")).toBeNull();
    const nearby = place("Musée des Arts et Métiers", { kind: "museum", lat: 48.8665, lng: 2.3554, minutes: 90, opens: H(10), closes: H(18) });
    const meals = { lunch: eat("Café Marly", "both", { lat: 48.8622, lng: 2.3354 }), dinner: eat("Le Grand Colbert", "dinner", { lat: 48.8676, lng: 2.3383 }) };
    const paris = { ...base, ...meals, date: "2026-12-10", destination: "Paris, France", visits: [pompidou], spares: [nearby], taken: [] as string[] };
    const out = scheduleDay(paris);
    expect(out.left).toEqual([{ name: "Centre Pompidou", why: "shut" }]);
    expect(slots(out)[0]).toMatchObject({ name: "Musée des Arts et Métiers", spare: true, start: H(10) });
  });

  // Seen on London weeks: after a 10:00 museum, the next would start at 12:05 and run through lunch, so every order
  // dropped it ("no room") and spare sights filled an afternoon it fit in. Greenwich lost two places the same way.
  it("has lunch before a visit that would run through lunchtime, and the visit after it", () => {
    const museum = (name: string, closes: number) => place(name, { kind: "museum", minutes: 120, opens: H(10), closes });
    const visits = [museum("Museo di Storia Naturale", H(17, 50)), museum("Museo della Scienza", H(18)), museum("Museo delle Arti", H(17, 45))];
    const out = scheduleDay({ ...base, visits, taken: [] });
    const list = slots(out);
    expect(out.left).toEqual([]);
    expect(list.filter((x) => !x.meal).map((x) => x.name).sort()).toEqual(visits.map((v) => v.name).sort());
    expect(list.find((x) => x.meal === "lunch")).toMatchObject({ start: H(12, 30) });
    expect(noOverlap(list)).toBe(true);
    expect(list.every((x) => x.end <= (x.meal ? 24 * 60 : visits.find((v) => v.name === x.name)!.closes))).toBe(true);
  });

  it("orders the day's visits for the least travel: two neighbours together, the far one before or after", () => {
    const near = place("Piazza Vicina", { ...ROME });
    const far = place("Villa Lontana", { lat: 41.94, lng: 12.4769 });
    const next = place("Chiesa Accanto", { lat: 41.8995, lng: 12.4769 });
    const names = slots(scheduleDay({ ...base, lunch: null, dinner: null, visits: [near, far, next], taken: [] })).map((x) => x.name);
    expect(Math.abs(names.indexOf("Piazza Vicina") - names.indexOf("Chiesa Accanto"))).toBe(1);
  });

  it("lets a visit of four hours or more fill midday, lunch had there, rather than leave it out", () => {
    const park = place("Parco dei Divertimenti", { kind: "activity", minutes: 300, opens: H(9), closes: H(19) });
    const out = scheduleDay({ ...base, visits: [park], taken: [] });
    const list = slots(out);
    expect(out.left).toEqual([]);
    expect(list.find((x) => x.name === "Parco dei Divertimenti")).toMatchObject({ start: H(9, 30), end: H(14, 30) });
    expect(list.some((x) => x.meal === "lunch")).toBe(false);
    expect(list.find((x) => x.meal === "dinner")).toMatchObject({ start: H(19, 30) });
  });

  it("keeps a place on the checked list to the list's hours, not the answer's", () => {
    const borghese = place("Galleria Borghese", { minutes: 120, opens: H(14), closes: H(19) });
    const list = slots(scheduleDay({ ...base, visits: [borghese], taken: [] }));
    expect(list.find((x) => x.name === "Galleria Borghese")!.start).toBeLessThan(H(14));
  });

  it("leaves out a place shut that day, and one with no room inside its hours, saying which", () => {
    const shut = place("Museo", { shutWeekdays: [3] });
    const tooShort = place("Crypt", { minutes: 120, opens: H(9), closes: H(10) });
    const out = scheduleDay({ ...base, visits: [pantheon, shut, tooShort], taken: [] });
    expect(out.left).toEqual([
      { name: "Museo", why: "shut" },
      { name: "Crypt", why: "no room" },
    ]);
    expect(slots(out).some((x) => x.name === "Museo" || x.name === "Crypt")).toBe(false);
  });

  it("fills a free stretch of two hours or more with the nearest spare sight that is open and fits, never one the trip holds", () => {
    const near = place("Sant'Ivo alla Sapienza", { lat: 41.8987, lng: 12.4747, minutes: 45, opens: H(9), closes: H(19) });
    const held = place("Piazza Navona", { lat: 41.8992, lng: 12.4731, minutes: 30 });
    const shutToday = place("Chiostro del Bramante", { lat: 41.9, lng: 12.471, shutWeekdays: [3] });
    const taken = ["Piazza Navona"];
    const out = scheduleDay({ ...base, visits: [pantheon], spares: [held, shutToday, near], taken });
    const list = slots(out);
    expect(list.filter((x) => x.spare).map((x) => x.name)).toEqual(["Sant'Ivo alla Sapienza"]);
    expect(noOverlap(list)).toBe(true);
    expect(taken).toContain("Sant'Ivo alla Sapienza");
  });

  it("keeps a young child's nap free and has dinner by 18:30", () => {
    const out = slots(
      scheduleDay({ ...base, window: window({ rest: { from: H(13, 30), until: H(15, 30) }, dinnerBy: H(18, 30) }), visits: [pantheon, trevi, colosseum], taken: [] })
    );
    expect(out.filter((x) => !x.meal).every((x) => x.end <= H(13, 30) || x.start >= H(15, 30))).toBe(true);
    expect(out.find((x) => x.meal === "dinner")!.start).toBeLessThanOrEqual(H(18, 30));
  });

  // With no lunch to end the morning, a visit that would run into the nap waits for its end.
  it("moves a visit that would run into the nap to after it, with no lunch between", () => {
    const long = place("Musei Capitolini", { minutes: 180, opens: H(9), closes: H(19) });
    const short = place("Bocca della Verità", { lat: 41.8881, lng: 12.4815, minutes: 60 });
    const out = slots(
      scheduleDay({ ...base, lunch: null, window: window({ rest: { from: H(13, 30), until: H(15, 30) }, dinnerBy: H(18, 30) }), visits: [long, short], taken: [] })
    );
    expect(out.filter((x) => !x.meal).every((x) => x.end <= H(13, 30) || x.start >= H(15, 30))).toBe(true);
    expect(out.find((x) => x.name === "Bocca della Verità")!.start).toBeGreaterThanOrEqual(H(15, 30));
  });

  it("holds only dinner on an evening arrival, and nothing past the end of a leaving day", () => {
    const evening = scheduleDay({ ...base, window: window({ start: H(19, 30), lunch: false, visits: false }), taken: [] });
    expect(slots(evening)).toEqual([{ name: "Da Enzo al 29", start: H(19, 30), end: H(21), meal: "dinner", spare: undefined }]);
    expect(evening.left.map((x) => x.why)).toEqual(["no room", "no room", "no room"]);
    const leaving = slots(scheduleDay({ ...base, window: window({ end: H(12, 30), lunch: false, dinner: false }), taken: [] }));
    expect(leaving.every((x) => x.end <= H(12, 30) && !x.meal)).toBe(true);
  });

  it("sits a meal no earlier than its place opens that day", () => {
    const lateLunch = eat("Trattoria del Vicolo", "both", { lat: 41.8984, lng: 12.4766, opens: H(13), closes: H(15) });
    const lateDinner = eat("Osteria della Sera", "dinner", { lat: 41.8889, lng: 12.4766, opens: H(20), closes: H(23) });
    const list = slots(scheduleDay({ ...base, lunch: lateLunch, dinner: lateDinner, taken: [] }));
    const lunchSlot = list.find((x) => x.meal === "lunch")!;
    expect(lunchSlot.start).toBeGreaterThanOrEqual(H(13));
    expect(lunchSlot.start).toBeLessThanOrEqual(H(14));
    expect(list.find((x) => x.meal === "dinner")!.start).toBe(H(20));
    expect(noOverlap(list)).toBe(true);
  });

  it("has no meal at a place that doesn't serve it", () => {
    const out = slots(scheduleDay({ ...base, lunch: eat("Night bar", "dinner"), dinner: eat("Lunch spot", "lunch"), taken: [] }));
    expect(out.some((x) => x.meal)).toBe(false);
  });
});

// Seen on Tokyo facts trips in December, dark from about 16:30: Yoyogi Park at 16:20-17:20 and Inokashira Park at
// 16:40-17:40, where the least travel had put them.
describe("a place seen outdoors, in daylight", () => {
  const YOYOGI = { lat: 35.6716, lng: 139.695 };
  const park = place("Parco Yoyo", { ...YOYOGI, kind: "park", minutes: 60 });
  const museum = place("Museo di Ueno", { lat: 35.7188, lng: 139.7765, kind: "museum", minutes: 150, opens: H(14), closes: H(17) });
  const tokyo = (date: string) => ({
    date,
    destination: "Tokyo, Japan",
    window: window(),
    lunch: eat("Trattoria di Ueno", "both", { lat: 35.714, lng: 139.774 }),
    dinner: eat("Osteria Harajuku", "dinner", { lat: 35.67, lng: 139.7 }),
    spares: [] as PlaceFacts[],
    taken: [] as string[],
  });

  it("knows when the sun sets there that day, and says nothing where it can't", () => {
    expect(sunsetAt(YOYOGI, "2026-12-07")).toBeGreaterThanOrEqual(H(16, 20));
    expect(sunsetAt(YOYOGI, "2026-12-07")).toBeLessThanOrEqual(H(16, 40));
    expect(sunsetAt(YOYOGI, "2027-06-21")).toBeGreaterThanOrEqual(H(18, 50));
    expect(sunsetAt(null, "2026-12-07")).toBeNull();
    // Tromsø in December: the sun doesn't rise. And a point no time zone holds.
    expect(sunsetAt({ lat: 69.6492, lng: 18.9553 }, "2026-12-15")).toBeNull();
    expect(sunsetAt({ lat: 95, lng: 0 }, "2026-12-07")).toBeNull();
  });

  it("ends a park by dusk in winter, where the least travel had put it after dark, and leaves summer as it was", () => {
    const winter = scheduleDay({ ...tokyo("2026-12-07"), visits: [museum, park] });
    expect(winter.left).toEqual([]);
    const dusk = sunsetAt(YOYOGI, "2026-12-07")! + 15;
    expect(slots(winter).find((x) => x.name === "Parco Yoyo")!.end).toBeLessThanOrEqual(dusk);
    expect(noOverlap(slots(winter))).toBe(true);
    // In June the sun sets near 19:00: the park after the museum, the shorter way.
    const summer = slots(scheduleDay({ ...tokyo("2027-06-21"), visits: [museum, park] }));
    expect(summer.find((x) => x.name === "Parco Yoyo")!.start).toBeGreaterThanOrEqual(summer.find((x) => x.name === "Museo di Ueno")!.end);
  });

  // Held to a late dinner, an evening view or park went into the dark: Park Güell 18:00-19:30, sunset 17:25.
  it("holds no place indoors to daylight, an evening view to the blue hour, and an evening street to the dinner hour", () => {
    const sunset = sunsetAt(YOYOGI, "2026-12-07")!;
    const late = place("Galleria Serale", { ...YOYOGI, kind: "museum", minutes: 90, opens: H(16), closes: H(20) });
    expect(slots(scheduleDay({ ...tokyo("2026-12-07"), visits: [late] })).find((x) => x.name === "Galleria Serale")).toMatchObject({ start: H(16), end: H(17, 30) });
    const view = place("Torre Panoramica", { ...YOYOGI, kind: "viewpoint", minutes: 60, opens: H(10), closes: H(22, 30), evening: true });
    const evening = slots(scheduleDay({ ...tokyo("2026-12-07"), visits: [view] })).find((x) => x.name === "Torre Panoramica")!;
    expect(evening.end).toBeGreaterThan(sunset + 15);
    expect(evening.end).toBeLessThanOrEqual(sunset + 45);
    const street = place("Via Notturna", { ...YOYOGI, kind: "neighbourhood", minutes: 60, evening: true });
    expect(slots(scheduleDay({ ...tokyo("2026-12-07"), visits: [street] })).find((x) => x.name === "Via Notturna")!.end).toBeGreaterThan(sunset + 60);
  });

  it("takes as a spare a park only in a stretch that ends by dusk, and an evening view by the blue hour", () => {
    const uenoPark = place("Parco di Ueno", { lat: 35.7148, lng: 139.7731, kind: "park", minutes: 60 });
    const nightView = place("Vista Notturna", { lat: 35.713, lng: 139.7745, kind: "viewpoint", minutes: 30, evening: true });
    // Out from 11:30: the only free stretch is after the museum, 16:30 to dinner at 18:30.
    const day = (date: string, spares: PlaceFacts[]) =>
      slots(scheduleDay({ ...tokyo(date), window: window({ start: H(11, 30) }), dinner: eat("Osteria di Ueno", "dinner", { lat: 35.7125, lng: 139.775 }), visits: [museum], spares, taken: [] }));
    expect(day("2026-12-07", [uenoPark]).some((x) => x.name === "Parco di Ueno")).toBe(false);
    expect(day("2027-06-21", [uenoPark]).some((x) => x.name === "Parco di Ueno")).toBe(true);
    const view = day("2026-12-07", [nightView]).find((x) => x.name === "Vista Notturna")!;
    expect(view.end).toBeGreaterThan(sunsetAt(YOYOGI, "2026-12-07")!);
    expect(view.end).toBeLessThanOrEqual(sunsetAt(YOYOGI, "2026-12-07")! + 45);
  });
});

// Read by eye on eight facts trips: Hongdae at 09:30, night views at 10:00-11:35, Times Square at 14:40, the
// Magic Fountain at 12:05; Yaowarat's street food (from 17:00, two hours) and a sunset temple left out for no room.
describe("a place at its best at sunset or after dark", () => {
  // Rome eats from 19:30, so the day's visits end by 19:15; Bangkok from 18:30, by 18:15.
  const BANGKOK = { lat: 13.7398, lng: 100.5113 };
  const colosseum = place("Colosseum", { lat: 41.8902, lng: 12.4922, minutes: 120, opens: H(9), closes: H(19) });
  const pantheon = place("Pantheon", { ...ROME, minutes: 45, opens: H(9), closes: H(19) });
  const street = (evening: boolean) => place("Via della Notte", { lat: 41.8992, lng: 12.4731, kind: "neighbourhood", minutes: 120, evening });
  const rome = { date: "2027-04-14", destination: "Rome, Italy", window: window(), lunch: eat("Armando al Pantheon", "both", { lat: 41.8984, lng: 12.4766 }), dinner: eat("Da Enzo al 29", "dinner", { lat: 41.8889, lng: 12.4766 }), spares: [], taken: [] as string[] };
  const temple = place("Wat Mangkon", { ...BANGKOK, lat: 13.7432, lng: 100.5097, kind: "temple", minutes: 45, opens: H(8), closes: H(17) });
  const yaowarat = place("Yaowarat Road", { ...BANGKOK, kind: "market", minutes: 120, opens: H(17), closes: H(24) - 1, evening: true });
  const bangkok = {
    date: "2027-04-14",
    destination: "Bangkok, Thailand",
    window: window(),
    lunch: eat("Guay Jub Ouan Pochana", "both", { lat: 13.7405, lng: 100.5098 }),
    dinner: eat("Rongros", "dinner", { lat: 13.7402, lng: 100.5104 }),
    spares: [],
    taken: [] as string[],
  };

  it("ends it in time to reach dinner at its hour, after the day's other visits, where the least travel had put it first", () => {
    const evening = slots(scheduleDay({ ...rome, visits: [street(true), colosseum, pantheon], taken: [] }));
    const at = (list: typeof evening, name: string) => list.find((x) => x.name === name)!;
    expect(at(evening, "Da Enzo al 29")).toMatchObject({ meal: "dinner", start: H(19, 30) });
    expect(at(evening, "Via della Notte").end + travelMinutes(street(true), rome.dinner)).toBe(H(19, 30));
    expect(at(evening, "Via della Notte").end - at(evening, "Via della Notte").start).toBe(120);
    expect(evening.filter((x) => !x.meal).map((x) => x.name).at(-1)).toBe("Via della Notte");
    expect(noOverlap(evening)).toBe(true);
    // The same street, not an evening place: in the morning or around lunch, as before.
    const day = slots(scheduleDay({ ...rome, visits: [street(false), colosseum, pantheon], taken: [] }));
    expect(at(day, "Via della Notte").end).toBeLessThan(H(17));
  });

  it("goes after dinner when it can't end by it, inside its hours and the day", () => {
    const out = scheduleDay({ ...bangkok, visits: [temple, yaowarat], taken: [] });
    const list = slots(out);
    expect(out.left).toEqual([]);
    const dinner = list.find((x) => x.meal === "dinner")!;
    expect(dinner.start).toBe(H(18, 30));
    const market = list.find((x) => x.name === "Yaowarat Road")!;
    expect(market.start).toBeGreaterThanOrEqual(dinner.end);
    expect(market.start).toBeLessThanOrEqual(dinner.end + 15);
    expect(market.end).toBeLessThanOrEqual(H(22, 30));
    expect(list.at(-1)!.name).toBe("Yaowarat Road");
    expect(noOverlap(list)).toBe(true);
    // A day that ends early has no room for it after dinner either.
    expect(scheduleDay({ ...bangkok, window: window({ end: H(21, 30) }), visits: [temple, yaowarat], taken: [] }).left).toEqual([{ name: "Yaowarat Road", why: "no room" }]);
  });

  it("never goes after dinner on a day with young children", () => {
    const out = scheduleDay({ ...bangkok, window: window({ dinnerBy: H(19) }), visits: [temple, yaowarat], taken: [] });
    expect(out.left).toEqual([{ name: "Yaowarat Road", why: "no room" }]);
    expect(slots(out).every((x) => x.name !== "Yaowarat Road")).toBe(true);
  });

  it("is held to the dinner hour with no place for dinner, and never goes later", () => {
    const out = scheduleDay({ ...bangkok, dinner: null, visits: [temple, yaowarat], taken: [] });
    expect(out.left).toEqual([{ name: "Yaowarat Road", why: "no room" }]);
    const view = place("Night View", { ...BANGKOK, kind: "viewpoint", minutes: 60, opens: H(10), closes: H(24) - 1, evening: true });
    const list = slots(scheduleDay({ ...bangkok, dinner: null, visits: [temple, view], taken: [] }));
    expect(list.find((x) => x.name === "Night View")).toMatchObject({ start: H(17, 15), end: H(18, 15) });
  });

  it("is had once: before dinner when it fits there, not again after it", () => {
    const view = place("Night View", { ...BANGKOK, kind: "viewpoint", minutes: 60, opens: H(10), closes: H(24) - 1, evening: true });
    const list = slots(scheduleDay({ ...bangkok, visits: [temple, view], taken: [] }));
    expect(list.filter((x) => x.name === "Night View")).toHaveLength(1);
    expect(list.find((x) => x.name === "Night View")!.end).toBeLessThanOrEqual(list.find((x) => x.meal === "dinner")!.start);
  });

  it("ends on the five-minute mark at or before its closing time when that comes before the dinner hour", () => {
    const sunset = place("Pura Luhur", { ...BANGKOK, kind: "temple", minutes: 90, opens: H(7), closes: H(17), evening: true });
    const list = slots(scheduleDay({ ...bangkok, visits: [sunset, temple], taken: [] }));
    expect(list.find((x) => x.name === "Pura Luhur")).toMatchObject({ start: H(15, 30), end: H(17) });
    const odd = slots(scheduleDay({ ...bangkok, visits: [{ ...sunset, closes: H(16, 58) }, temple], taken: [] }));
    expect(odd.find((x) => x.name === "Pura Luhur")).toMatchObject({ start: H(15, 25), end: H(16, 55) });
  });

  it("takes as an evening spare only the stretch before dinner, as late as it fits, and a day spare what it leaves", () => {
    const long = place("Grand Palace", { ...BANGKOK, lat: 13.75, lng: 100.4913, minutes: 165, opens: H(8, 30), closes: H(15, 30) });
    const skyDeck = place("Sky Deck", { ...BANGKOK, lat: 13.7234, lng: 100.5283, kind: "viewpoint", minutes: 60, opens: H(10), closes: H(24) - 1, evening: true });
    const garden = place("Lumphini Park", { ...BANGKOK, lat: 13.7314, lng: 100.5414, kind: "park", minutes: 60, opens: H(9), closes: H(18) });
    const list = slots(scheduleDay({ ...bangkok, visits: [long], spares: [skyDeck, garden], taken: [] }));
    const dinner = list.find((x) => x.meal === "dinner")!;
    const deck = list.find((x) => x.name === "Sky Deck")!;
    expect(deck.spare).toBe(true);
    expect(deck.end + travelMinutes(skyDeck, bangkok.dinner)).toBeLessThanOrEqual(dinner.start);
    expect(deck.end + travelMinutes(skyDeck, bangkok.dinner)).toBeGreaterThan(dinner.start - 5);
    const park = list.find((x) => x.name === "Lumphini Park")!;
    expect(park.start).toBeGreaterThanOrEqual(list.find((x) => x.meal === "lunch")!.end);
    expect(park.end).toBeLessThanOrEqual(deck.start);
    expect(noOverlap(list)).toBe(true);
    // A stretch that ends at a visit, not at dinner, isn't one for it.
    const market = place("Talat Noi", { ...BANGKOK, lat: 13.7335, lng: 100.5135, kind: "market", minutes: 90, opens: H(16), closes: H(18) });
    const beforeMarket = slots(scheduleDay({ ...bangkok, dinner: null, visits: [long, market], spares: [skyDeck], taken: [] }));
    expect(beforeMarket.some((x) => x.name === "Sky Deck")).toBe(false);
    // A day holding only dinner: the evening spare late, the day spare in the morning before it.
    const onlyDinner = slots(scheduleDay({ ...bangkok, lunch: null, visits: [], spares: [skyDeck, garden], taken: [] }));
    expect(onlyDinner.map((x) => x.name)).toEqual(["Lumphini Park", "Sky Deck", "Rongros"]);
    expect(onlyDinner[0].start).toBe(H(9, 30));
    expect(noOverlap(onlyDinner)).toBe(true);
    // One that shuts before the dinner hour ends at its closing time.
    const point = place("Sunset Point", { ...BANGKOK, kind: "viewpoint", minutes: 60, opens: H(10), closes: H(17), evening: true });
    const shutsFirst = slots(scheduleDay({ ...bangkok, lunch: null, visits: [], spares: [point], taken: [] }));
    expect(shutsFirst.find((x) => x.name === "Sunset Point")).toMatchObject({ start: H(16), end: H(17) });
  });
});

// Live, a Lisbon trip from a Monday: the Belém monuments' day fell on the Monday they are shut, they were carried to a
// day with no room for them, and the trip ended without them.
describe("which outline day goes on which date", () => {
  const outlineDay = (n: number, places: string[]): OutlineDay => ({ day_number: n, theme: `Theme ${n}`, area: "Centro", places, lunch: "", dinner: "" });
  const factsOf = (day: OutlineDay, shut: Record<string, number[]> = {}) =>
    readDayFacts({ places: day.places.map((name) => ({ name, spare: false, kind: "museum", lat: 41.9, lng: 12.48, shut_weekdays: shut[name] ?? [] })) }, day);
  const trip = (over: Partial<TripCreationParams> = {}) => params({ endDate: "2027-04-14", ...over });

  it("trades a day whose places are shut on its date with the nearest day they and that day's places are open on", () => {
    const days = [outlineDay(1, ["Mon Shut A", "Mon Shut B"]), outlineDay(2, ["Open C"]), outlineDay(3, ["Open D"])];
    const facts = [factsOf(days[0], { "Mon Shut A": [1], "Mon Shut B": [1] }), factsOf(days[1]), factsOf(days[2])];
    // The trip starts on a Monday: day 1's places go on the Tuesday, day 2's on the Monday.
    expect(tradedDays(days, facts, trip(), 3)).toEqual([1, 0, 2]);
  });

  it("keeps the order when nothing is shut, or no trade leaves fewer places shut", () => {
    const days = [outlineDay(1, ["A"]), outlineDay(2, ["B"]), outlineDay(3, ["C"])];
    expect(tradedDays(days, days.map((d) => factsOf(d)), trip(), 3)).toEqual([0, 1, 2]);
    // Shut every day it could go to: trading only moves the hole.
    const always = [factsOf(days[0], { A: [1, 2, 3] }), factsOf(days[1]), factsOf(days[2])];
    expect(tradedDays(days, always, trip(), 3)).toEqual([0, 1, 2]);
    // The other days shut on the Monday too: a trade gains nothing.
    const mondays = [factsOf(days[0], { A: [1] }), factsOf(days[1], { B: [1] }), factsOf(days[2], { C: [1] })];
    expect(tradedDays(days, mondays, trip(), 3)).toEqual([0, 1, 2]);
  });

  it("never trades with a day the traveller isn't out all of: arriving at night, the first day keeps its places", () => {
    const days = [outlineDay(1, ["Open A"]), outlineDay(2, ["Tue Shut B"]), outlineDay(3, ["Open C"])];
    const facts = [factsOf(days[0]), factsOf(days[1], { "Tue Shut B": [2] }), factsOf(days[2])];
    expect(tradedDays(days, facts, trip(), 3)).toEqual([1, 0, 2]);
    expect(tradedDays(days, facts, trip({ arrival: { when: "night", date: "2027-04-12" } }), 3)).toEqual([0, 2, 1]);
    // Its own places shut that day, a day they aren't out all of still isn't traded away.
    const nightShut = [factsOf(days[0], { "Open A": [1] }), facts[1], facts[2]];
    expect(tradedDays(days, nightShut, trip({ arrival: { when: "night", date: "2027-04-12" } }), 3)).toEqual([0, 2, 1]);
  });
});

describe("the day the page shows", () => {
  it("writes each stop as the plan's activities are written: time, part of the day, type, cost and tip", () => {
    const scheduled = {
      slots: [
        { place: place("Pantheon", { kind: "church", price: 5, tip: "Go early.", address: "Piazza della Rotonda", booking: true }), start: H(9, 30), minutes: 45 },
        { place: eat("Armando al Pantheon", "both", { price: 0 }), start: H(13), minutes: 75, meal: "lunch" as const },
        { place: place("Sant'Ivo", { kind: "garden" }), start: H(15), minutes: 45, spare: true },
      ],
      left: [],
    };
    const out = itineraryDay(day, "2027-04-14", scheduled, { budgetTier: "budget" });
    expect(out).toMatchObject({ day_number: 3, date: "2027-04-14", theme: "Old Rome" });
    expect(out.activities.map((a) => [a.start_time, a.duration_minutes, a.name, a.type])).toEqual([
      ["09:30", 45, "Pantheon", "cultural"],
      ["13:00", 75, "Armando al Pantheon", "restaurant"],
      ["15:00", 45, "Sant'Ivo", "nature"],
    ]);
    expect(out.activities.map((a) => a.time_slot)).toEqual(["09:30", "13:00", "15:00"].map(determineTimeSlot));
    expect(out.activities[0]).toMatchObject({ estimated_cost: { amount: 5, currency: "EUR", tier: "budget" }, tips: ["Go early."], address: "Piazza della Rotonda", booking_required: true, location: "Centro Storico", coordinates: ROME });
    expect(out.activities[1].estimated_cost).toEqual({ amount: 0, currency: "EUR", tier: "free" });
    expect(out.activities[2].tips).toEqual([]);
    expect(itineraryDay(day, "2027-04-14", scheduled, { budgetTier: "premium" }).activities[0].estimated_cost?.tier).toBe("expensive");
    expect(itineraryDay(day, "2027-04-14", scheduled, { budgetTier: "balanced" }).activities[0].estimated_cost?.tier).toBe("moderate");
  });

  // The plan's meal steps and checks read a meal by its type: lunch at a food market is still a meal.
  it("types a meal as a place to eat, whatever kind of place it is had at", () => {
    const market = { slots: [{ place: place("Mercado da Ribeira", { kind: "market" }), start: H(13), minutes: 75, meal: "lunch" as const }], left: [] };
    expect(itineraryDay(day, "2027-04-14", market, { budgetTier: "balanced" }).activities[0].type).toBe("restaurant");
    const cafe = { slots: [{ place: place("Café A Brasileira", { kind: "cafe" }), start: H(13), minutes: 60, meal: "lunch" as const }], left: [] };
    expect(itineraryDay(day, "2027-04-14", cafe, { budgetTier: "balanced" }).activities[0].type).toBe("cafe");
  });
});
