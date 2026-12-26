/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";

const generateContent = vi.fn();
const modelAsked = vi.fn();
vi.mock("@/lib/ai/gemini-call", () => ({
  genAI: {
    getGenerativeModel: (params: unknown) => {
      modelAsked(params);
      return { generateContent: (prompt: unknown) => generateContent(prompt) };
    },
  },
  withTimeout: <T,>(p: Promise<T>) => p,
}));
vi.mock("@/lib/ai/gemini-cost", () => ({ geminiCostUsd: () => 0.0004, recordGeminiUsage: () => {} }));

const { askForRoute, planDays, routeOfferReply, routeQuestion, stopsOfDays, withLeavingDay } = await import("./route-reading");

// Lisbon days 1-7, Porto 8-14, from the trip's first date.
const trip = Array.from({ length: 14 }, (_, i) => ({
  day_number: i + 1,
  date: `2027-03-${String(10 + i).padStart(2, "0")}`,
  city: i < 7 ? "Lisboa" : "Porto",
  activities: [],
})) as unknown as ItineraryDay[];
/** The model's answer: what the message is about (nights that change, unless said otherwise), then the days. */
const answer = (days: unknown, about: unknown = "stays") => ({ response: { text: () => JSON.stringify({ about, days }), usageMetadata: {} } });
const each = (...runs: Array<[string, number]>) => runs.flatMap(([city, n]) => Array.from({ length: n }, () => city));

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
  modelAsked.mockReset();
});
afterEach(() => {
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("the question about the route", () => {
  it("gives each day its date and city, the message, and the trip's length", () => {
    expect(planDays(trip).slice(6, 8)).toEqual(["Day 7 (2027-03-16): Lisboa", "Day 8 (2027-03-17): Porto"]);
    const q = routeQuestion("voltamos para lisboa em 18/03", trip, "2027-03-10", "pt");
    expect(q).toContain("voltamos para lisboa em 18/03");
    expect(q).toContain("from day 1 to day 14");
    expect(q).toContain("Google Maps names it in Portuguese");
  });

  // A stop, a visit or a day trip asked for on one day came back as a new route with the place as a city of the
  // trip, and the whole plan was offered anew. Asked only for each day's city, a day with a stop in a place read as
  // a night there: the question says first what the message is about, and a stop is not a night.
  it("asks first what the message is about: nights that change, a place for a day, or anything else", () => {
    const q = routeQuestion("aggiungi una tappa a Pisa il giorno 2", trip, "2027-03-10", "it");
    expect(q).toContain("The city they sleep in on each day now:");
    expect(q).toContain('First say what the message is about ("about"):');
    expect(q).toContain('- "stays": the message itself says the nights change.');
    expect(q).toContain(
      '- "visit": it names a place for a day with none of that: something to see, visit, pass through or stop at ("a stop in X on day 2", "visit X on day 3", "stop in X on the way to Y", "day 2: X, then Y"), or a day trip ("make day 3 a trip to X"). A stop is not a night: they go there and sleep where they did.',
    );
    expect(q).toContain('- "other": anything else. Sights, meals, times, the hour they arrive or leave, a question.');
    // The days come after, and only for nights that change.
    expect(q.indexOf('Then "days": for "stays"')).toBeGreaterThan(q.indexOf('- "other"'));
    expect(q).toContain('For "visit" and "other", no days.');
  });

  // A city of the trip written the message's way ("Florencia" for the plan's Florence) read as a city gone and
  // another one come.
  it("asks for the trip's cities as the plan writes them, whatever the message calls them", () => {
    expect(routeQuestion("una noche menos en Lisboa", trip, "2027-03-10", "es")).toContain(
      "write a city of the trip the way the list above does, whatever the message calls it",
    );
  });

  it("dates days from the trip's start when they carry none", () => {
    const undated = trip.map(({ date: _date, ...d }) => d) as unknown as ItineraryDay[];
    expect(planDays(undated, "2027-03-10")[1]).toBe("Day 2 (2027-03-11): Lisboa");
  });
});

describe("stopsOfDays", () => {
  it("makes stops of the days, each with its country", () => {
    expect(stopsOfDays(each(["Lisboa, Portugal", 4], ["Porto, Portugal", 4], ["Lisboa, Portugal", 6]), 14)).toEqual([
      { name: "Lisboa", country: "Portugal", days: 4 },
      { name: "Porto", country: "Portugal", days: 4 },
      { name: "Lisboa", country: "Portugal", days: 6 },
    ]);
  });

  it("is no answer when it isn't one entry per day", () => {
    expect(stopsOfDays(each(["Lisboa, Portugal", 13]), 14)).toBeNull();
    expect(stopsOfDays([...each(["Lisboa, Portugal", 13]), ""], 14)).toBeNull();
    expect(stopsOfDays("Lisboa", 14)).toBeNull();
  });
});

describe("askForRoute", () => {
  it("offers the route a message tells, as stops with their days", async () => {
    generateContent.mockResolvedValueOnce(answer(each(["Lisboa, Portugal", 7], ["Porto, Portugal", 4], ["Lisboa, Portugal", 3])));
    const out = await askForRoute({ message: "the last 3 days back in Lisbon", days: trip, startDate: "2027-03-10" });
    expect(out.route.map((s) => [s.name, s.days])).toEqual([["Lisboa", 7], ["Porto", 4], ["Lisboa", 3]]);
    expect(out.costUsd).toBeGreaterThan(0);
  });

  // The model that tells a place asked for on a day from a night there, saying which it is before any day.
  it("asks the route-reading model, which says what the message is about before the days", async () => {
    generateContent.mockResolvedValueOnce(answer([]));
    await askForRoute({ message: "add Sintra to day 3", days: trip });
    const asked = modelAsked.mock.calls[0][0] as { model: string; generationConfig: { temperature: number; responseSchema: { required: string[]; propertyOrdering: string[]; properties: { about: { enum: string[] } } } } };
    expect(asked.model).toBe("gemini-3.6-flash");
    expect(asked.generationConfig.temperature).toBe(0);
    expect(asked.generationConfig.responseSchema.propertyOrdering).toEqual(["about", "days"]);
    expect(asked.generationConfig.responseSchema.required).toEqual(["about", "days"]);
    expect(asked.generationConfig.responseSchema.properties.about.enum).toEqual(["stays", "visit", "other"]);
  });

  // Days written for a message the model itself calls a visit: a stop on a day, with the place put on that day.
  it("offers a route only for a message about nights that change, whatever days come with it", async () => {
    const withSintra = each(["Lisboa, Portugal", 2], ["Sintra, Portugal", 1], ["Lisboa, Portugal", 4], ["Porto, Portugal", 7]);
    generateContent.mockResolvedValueOnce(answer(withSintra, "visit"));
    expect((await askForRoute({ message: "add a stop in Sintra on day 3", days: trip })).route).toEqual([]);
    generateContent.mockResolvedValueOnce(answer(withSintra, "other"));
    expect((await askForRoute({ message: "we land at 2am on the first day", days: trip })).route).toEqual([]);
    // An answer that doesn't say is not one about nights.
    generateContent.mockResolvedValueOnce({ response: { text: () => JSON.stringify({ days: withSintra }), usageMetadata: {} } });
    expect((await askForRoute({ message: "add a stop in Sintra on day 3", days: trip })).route).toEqual([]);
    generateContent.mockResolvedValueOnce(answer(withSintra, "stays"));
    const told = await askForRoute({ message: "we sleep in Sintra on day 3", days: trip });
    expect(told.route.map((s) => [s.name, s.days])).toEqual([["Lisboa", 2], ["Sintra", 1], ["Lisboa", 4], ["Porto", 7]]);
  });

  // A stop asked for on day 2 of Florence and Bologna, when the model still reads it as nights that change.
  it("offers nothing when the route it reads drops a city the traveller never named", async () => {
    const tuscany = [
      { day_number: 1, date: "2027-04-10", city: "Florence", activities: [] },
      { day_number: 2, date: "2027-04-11", city: "Bologna", activities: [] },
    ] as unknown as ItineraryDay[];
    const toPisa = answer(["Florence, Italia", "Pisa, Italia"]);
    generateContent.mockResolvedValueOnce(toPisa);
    expect((await askForRoute({ message: "Aggiungi una tappa a Pisa il giorno 2", days: tuscany })).route).toEqual([]);
    // Named, it is theirs to drop.
    generateContent.mockResolvedValueOnce(toPisa);
    const told = await askForRoute({ message: "Il giorno 2 dormiamo a Pisa invece che a Bologna", days: tuscany });
    expect(told.route.map((s) => [s.name, s.days])).toEqual([["Florence", 1], ["Pisa", 1]]);
  });

  it("offers nothing for the plan's own route, no days, or an answer it can't read", async () => {
    generateContent.mockResolvedValueOnce(answer(each(["Lisboa, Portugal", 7], ["Porto, Portugal", 7])));
    expect((await askForRoute({ message: "make day 9 relaxed", days: trip })).route).toEqual([]);
    generateContent.mockResolvedValueOnce(answer([]));
    expect((await askForRoute({ message: "how many days in Porto?", days: trip })).route).toEqual([]);
    generateContent.mockResolvedValueOnce({ response: { text: () => "not json", usageMetadata: {} } });
    expect((await askForRoute({ message: "back to Lisbon", days: trip })).route).toEqual([]);
  });

  it("reads as no new route when the question fails, or with no key", async () => {
    generateContent.mockRejectedValueOnce(new Error("fetch failed"));
    expect(await askForRoute({ message: "back to Lisbon", days: trip })).toEqual({ route: [], costUsd: 0 });
    delete process.env.GOOGLE_AI_API_KEY;
    expect(await askForRoute({ message: "back to Lisbon", days: trip })).toEqual({ route: [], costUsd: 0 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});

/**
 * "Add a week in X" on a trip through several cities: the route as it was read had to keep the trip's days, so it
 * took them from another city ("Busan 6 days, Seoul 2") or was no route, and the reply's own edits, made in parts,
 * lost the later city. Asked for more days, the question lets the trip grow, and the offer says it ends later.
 */
describe("a longer trip asked for", () => {
  const longer = each(["Lisboa, Portugal", 7], ["Évora, Portugal", 7], ["Porto, Portugal", 7]);

  it("asks for every day of the longer trip, up to the longest it may be, only with room to grow", () => {
    const q = routeQuestion("add a week in Évora", trip, "2027-03-10", "en", { longest: 21 });
    expect(q).toContain("write one entry for every day of the longer trip (at most 21)");
    expect(q).toContain("the days after them moved along");
    expect(q).not.toContain("shorter trip");
    expect(routeQuestion("add a week in Évora", trip, "2027-03-10", "en")).not.toContain("longer trip");
    expect(routeQuestion("add a week in Évora", trip, "2027-03-10", "en", { longest: 14 })).not.toContain("longer trip");
  });

  it("makes stops of a longer answer within the longest, and never of a shorter one", () => {
    expect(stopsOfDays(longer, 14, { longest: 21 })?.map((s) => [s.name, s.days])).toEqual([["Lisboa", 7], ["Évora", 7], ["Porto", 7]]);
    expect(stopsOfDays([...longer, "Porto, Portugal"], 14, { longest: 21 })).toBeNull();
    expect(stopsOfDays(longer, 14)).toBeNull();
    expect(stopsOfDays(each(["Lisboa, Portugal", 13]), 14, { longest: 21 })).toBeNull();
  });

  it("offers the longer route a message asks for, and none without room to grow", async () => {
    generateContent.mockResolvedValueOnce(answer(longer));
    const out = await askForRoute({ message: "add a week in Évora between Lisbon and Porto", days: trip, startDate: "2027-03-10", span: { longest: 21 } });
    expect(out.route.map((s) => [s.name, s.days])).toEqual([["Lisboa", 7], ["Évora", 7], ["Porto", 7]]);
    expect(generateContent.mock.calls[0][0]).toContain("(at most 21)");
    generateContent.mockResolvedValueOnce(answer(longer));
    expect((await askForRoute({ message: "add a week in Évora between Lisbon and Porto", days: trip, startDate: "2027-03-10" })).route).toEqual([]);
  });

  it("says how long the trip becomes and how much later it ends, in the planner's language", () => {
    const now = [{ name: "Lisboa", days: 7 }, { name: "Porto", days: 7 }];
    const next = [
      { name: "Lisboa", country: "Portugal", days: 7 },
      { name: "Évora", country: "Portugal", days: 7 },
      { name: "Porto", country: "Portugal", days: 7 },
    ];
    expect(routeOfferReply("en", next, now, 14)).toBe(
      "Your route now: Lisboa (7 days) → Porto (7 days). New route: Lisboa (7 days) → Évora (7 days) → Porto (7 days). That's 21 days, so the trip ends 7 days later. Tap the button below and I'll plan the whole trip that way.",
    );
    expect(routeOfferReply("es", next, now, 14)).toContain("Son 21 días, así que el viaje termina 7 días más tarde.");
    expect(routeOfferReply("it", next, now, 14)).toContain("Sono 21 giorni, quindi il viaggio finisce 7 giorni più tardi.");
    expect(routeOfferReply("pt", next, now, 14)).toContain("São 21 dias, então a viagem termina 7 dias depois.");
    expect(routeOfferReply("en", [{ ...next[0], days: 8 }, next[2]], now, 14)).toContain("That's 15 days, so the trip ends 1 day later.");
    // The same length keeps the same dates, and so does an offer that doesn't know the trip's length.
    expect(routeOfferReply("en", [{ ...next[0], days: 8 }, { ...next[2], days: 6 }], now, 14)).toContain("for the same dates");
    expect(routeOfferReply("en", next, now)).toContain("for the same dates");
  });
});

/**
 * "One night less in Lisbon" on Lisbon then Porto: the route as it was read had to keep the trip's days, so the night
 * went to Porto ("Lisboa 6, Porto 8, for the same dates") while the reply's own edits wanted 13 days. Asked for fewer
 * days, the question lets the trip shrink, and the offer says it ends earlier.
 */
describe("a shorter trip asked for", () => {
  const shorter = each(["Lisboa, Portugal", 6], ["Porto, Portugal", 7]);

  it("asks for every day of the shorter trip, down to the shortest it may be, only with room to shrink", () => {
    const q = routeQuestion("one night less in Lisbon", trip, "2027-03-10", "en", { shortest: 2 });
    expect(q).toContain("write one entry for every day of the shorter trip (at least 2)");
    expect(q).toContain("the days after the ones taken out moved earlier");
    expect(q).not.toContain("longer trip");
    expect(routeQuestion("one night less in Lisbon", trip, "2027-03-10", "en")).not.toContain("shorter trip");
  });

  it("makes stops of a shorter answer within the shortest, and never of a longer one", () => {
    expect(stopsOfDays(shorter, 14, { shortest: 2 })?.map((s) => [s.name, s.days])).toEqual([["Lisboa", 6], ["Porto", 7]]);
    expect(stopsOfDays(shorter, 14)).toBeNull();
    expect(stopsOfDays(["Lisboa, Portugal"], 14, { shortest: 2 })).toBeNull();
    expect(stopsOfDays(each(["Lisboa, Portugal", 15]), 14, { shortest: 2 })).toBeNull();
  });

  it("offers the shorter route a message asks for, and none without room to shrink", async () => {
    generateContent.mockResolvedValueOnce(answer(shorter));
    const out = await askForRoute({ message: "one night less in Lisbon", days: trip, startDate: "2027-03-10", span: { shortest: 2 } });
    expect(out.route.map((s) => [s.name, s.days])).toEqual([["Lisboa", 6], ["Porto", 7]]);
    generateContent.mockResolvedValueOnce(answer(shorter));
    expect((await askForRoute({ message: "one night less in Lisbon", days: trip, startDate: "2027-03-10" })).route).toEqual([]);
  });

  it("says how long the trip becomes and how much earlier it ends, in the planner's language", () => {
    const now = [{ name: "Lisboa", days: 7 }, { name: "Porto", days: 7 }];
    const next = [
      { name: "Lisboa", country: "Portugal", days: 6 },
      { name: "Porto", country: "Portugal", days: 7 },
    ];
    expect(routeOfferReply("en", next, now, 14)).toBe(
      "Your route now: Lisboa (7 days) → Porto (7 days). New route: Lisboa (6 days) → Porto (7 days). That's 13 days, so the trip ends 1 day earlier. Tap the button below and I'll plan the whole trip that way.",
    );
    expect(routeOfferReply("es", next, now, 14)).toContain("Son 13 días, así que el viaje termina 1 día antes.");
    expect(routeOfferReply("it", next, now, 14)).toContain("Sono 13 giorni, quindi il viaggio finisce 1 giorno prima.");
    expect(routeOfferReply("pt", next, now, 14)).toContain("São 13 dias, então a viagem termina 1 dia antes.");
    expect(routeOfferReply("en", [{ ...next[0], days: 4 }, { ...next[1], days: 3 }], now, 14)).toContain("That's 7 days, so the trip ends 7 days earlier.");
  });
});

describe("routeOfferReply", () => {
  const route = [
    { name: "Lisboa", country: "Portugal", days: 7 },
    { name: "Porto", country: "Portugal", days: 1 },
  ];

  it("names each stop with its days, in the planner's language", () => {
    expect(routeOfferReply("en", route)).toBe(
      "Your new route: Lisboa (7 days) → Porto (1 day). Tap the button below and I'll plan the whole trip that way, for the same dates.",
    );
    expect(routeOfferReply("pt", route)).toContain("Lisboa (7 dias) → Porto (1 dia)");
    expect(routeOfferReply("es", route)).toContain("Lisboa (7 días) → Porto (1 día)");
    expect(routeOfferReply("it", route)).toContain("Lisboa (7 giorni) → Porto (1 giorno)");
  });

  // A route offered with a city gone read "Florence, then Pisa" and nothing more: the traveller pressed the button
  // and lost Bologna. The route as it is stands beside the new one.
  it("says the route as it is beside the new one, so a city the new one leaves out is in sight", () => {
    const now = [{ name: "Florence", days: 1 }, { name: "Bologna", days: 1 }];
    const next = [
      { name: "Florence", country: "Italia", days: 1 },
      { name: "Pisa", country: "Italia", days: 1 },
    ];
    expect(routeOfferReply("en", next, now)).toBe(
      "Your route now: Florence (1 day) → Bologna (1 day). New route: Florence (1 day) → Pisa (1 day). Tap the button below and I'll plan the whole trip that way, for the same dates.",
    );
    expect(routeOfferReply("it", next, now)).toContain("Il tuo percorso adesso: Florence (1 giorno) → Bologna (1 giorno). Nuovo percorso: Florence (1 giorno) → Pisa (1 giorno).");
    expect(routeOfferReply("es", next, now)).toContain("Tu ruta ahora: Florence (1 día) → Bologna (1 día). Nueva ruta: Florence (1 día) → Pisa (1 día).");
    expect(routeOfferReply("pt", next, now)).toContain("Seu roteiro agora: Florence (1 dia) → Bologna (1 dia). Novo roteiro: Florence (1 dia) → Pisa (1 dia).");
  });

  it("keeps the short offer when the plan's days name no city", () => {
    expect(routeOfferReply("en", route, [])).toBe(routeOfferReply("en", route));
  });
});

describe("withLeavingDay", () => {
  const stops = (...days: number[]) => days.map((n, i) => ({ name: ["Rome", "Florence", "Milan"][i], days: n }));
  const days = (message: string, length: number, ...read: number[]) => withLeavingDay(stops(...read), message, length).map((s) => s.days);

  it("adds the day they leave to the last city, in each language, by digits or words", () => {
    expect(days("3 nights in rome and 4 nights in florence", 8, 3, 4)).toEqual([3, 5]);
    expect(days("Vorrei tre notti a Roma e 4 a Firenze", 8, 3, 4)).toEqual([3, 5]);
    expect(days("dos noches en Roma, dos en Florencia y 3 en Milán", 10, 2, 2, 3)).toEqual([2, 2, 4]);
    expect(days("três noites em Roma e uma em Florença", 9, 3, 1)).toEqual([3, 2]);
  });

  it("keeps days given as days, and nights that already fill the trip", () => {
    expect(days("3 days in rome and 4 days in florence", 8, 3, 4)).toEqual([3, 4]);
    expect(days("8 days: 3 nights in rome and 4 in florence", 8, 3, 4)).toEqual([3, 4]);
    expect(days("3 nights in rome and 4 nights in florence", 7, 3, 4)).toEqual([3, 4]);
  });

  it("keeps stops that aren't the nights the message gives", () => {
    // The day they leave already counted, a night for one of the cities only, the same count once for two cities.
    expect(days("3 nights in rome and 4 nights in florence", 8, 3, 5)).toEqual([3, 5]);
    expect(days("one night less in rome", 8, 3, 4)).toEqual([3, 4]);
    expect(days("3 nights in rome", 8, 3, 3)).toEqual([3, 3]);
    expect(days("3 nights in rome", 8, 3)).toEqual([3]);
    // Numbers with neither word: nights or days, nobody said.
    expect(days("3 in rome and 4 in florence", 8, 3, 4)).toEqual([3, 4]);
  });
});

describe("a route told on a trip in one place", () => {
  const oneCity = Array.from({ length: 5 }, (_, i) => ({ day_number: i + 1, date: "", city: "India", activities: [] }));
  const told = (message: string) => askForRoute({ message, days: oneCity });

  it("may leave the place out when the message names two of its stops", async () => {
    generateContent.mockResolvedValue(answer(["Delhi, India", "Delhi, India", "Agra, India", "Agra, India", "Jaipur, India"]));
    expect((await told("we start in Delhi, then Agra and Jaipur")).route.map((s) => s.name)).toEqual(["Delhi", "Agra", "Jaipur"]);
    expect((await told("we'd like the Golden Triangle from Delhi")).route).toEqual([]);
  });
});
