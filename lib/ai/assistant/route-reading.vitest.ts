/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";

const generateContent = vi.fn();
vi.mock("@/lib/ai/gemini-call", () => ({
  genAI: { getGenerativeModel: () => ({ generateContent: (prompt: unknown) => generateContent(prompt) }) },
  withTimeout: <T,>(p: Promise<T>) => p,
}));
vi.mock("@/lib/ai/gemini-cost", () => ({ geminiCostUsd: () => 0.0004, recordGeminiUsage: () => {} }));

const { askForRoute, planDays, routeOfferReply, routeQuestion, stopsOfDays } = await import("./route-reading");

// Lisbon days 1-7, Porto 8-14, from the trip's first date.
const trip = Array.from({ length: 14 }, (_, i) => ({
  day_number: i + 1,
  date: `2027-03-${String(10 + i).padStart(2, "0")}`,
  city: i < 7 ? "Lisboa" : "Porto",
  activities: [],
})) as unknown as ItineraryDay[];
const answer = (days: unknown) => ({ response: { text: () => JSON.stringify({ days }), usageMetadata: {} } });
const each = (...runs: Array<[string, number]>) => runs.flatMap(([city, n]) => Array.from({ length: n }, () => city));

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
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

  // "Make day 3 trip to X" on a trip through several places came back as a new route with X as a stop, and the
  // whole plan was made again.
  it("reads a trip to a place nearby on one day as a day trip, not a new route", () => {
    expect(routeQuestion("make day 3 a trip to Sintra", trip, "2027-03-10")).toContain(
      'A trip to a place nearby on one day ("make day 3 a trip to X", "trip to X on day 3", "change day 2 to a trip from the city to X") is a day trip and back: that day stays in its city.',
    );
  });

  // "Put Pisa as a stop on day 2" on Florence and Bologna came back as Florence, then Pisa. Asked which city each
  // day "is in", a day with a stop in Pisa read as a day in Pisa: the question is about where they sleep.
  it("asks where they stay, and reads a stop asked for on one day or on the way as that day's stop", () => {
    const q = routeQuestion("metti pisa come tappa nel giorno 2", trip, "2027-03-10", "it");
    expect(q).toContain("The city they stay in on each day now (where they sleep that night):");
    expect(q).toContain("Does the message change where they stay");
    expect(q).toContain(
      'A place asked for as a stop on one day, or on the way between two of the trip\'s cities ("put X as a stop on day 2", "stop in X on the way to Y", "day 2: X, then Y"), is that day\'s stop, not a new route: they sleep where they did and no city is dropped.',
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

  // The answer to "put Pisa as a stop on day 2" on Florence and Bologna, when the question still reads it as a route.
  it("offers nothing when the route it reads drops a city the traveller never named", async () => {
    const tuscany = [
      { day_number: 1, date: "2027-04-10", city: "Florence", activities: [] },
      { day_number: 2, date: "2027-04-11", city: "Bologna", activities: [] },
    ] as unknown as ItineraryDay[];
    const toPisa = answer(["Florence, Italia", "Pisa, Italia"]);
    generateContent.mockResolvedValueOnce(toPisa);
    expect((await askForRoute({ message: "Metti pisa come tappa nel giorno 2", days: tuscany })).route).toEqual([]);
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
