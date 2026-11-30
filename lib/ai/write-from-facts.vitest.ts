/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OutlineDay } from "@/lib/ai/trip-outline";
import type { TripCreationParams } from "@/types";

const generateContent = vi.fn();
vi.mock("@/lib/ai/gemini-call", () => ({
  genAI: { getGenerativeModel: () => ({ generateContent: (q: unknown) => generateContent(q) }) },
  withTimeout: <T,>(p: Promise<T>) => p,
}));
vi.mock("@/lib/ai/gemini-cost", () => ({ geminiCostUsd: () => 0.001 }));

const { writeFromFacts } = await import("./write-from-facts");
const { PartsError } = await import("./plan-in-parts");

// The trip starts on a Monday.
const params = (over: Partial<TripCreationParams> = {}) =>
  ({ destination: "Rome, Italy", startDate: "2027-04-12", endDate: "2027-04-14", budgetTier: "balanced", pace: "moderate", vibes: ["cultural"], interests: [], ...over }) as TripCreationParams;
const outline: OutlineDay[] = [
  { day_number: 1, theme: "Ancient Rome", area: "Monti", places: ["Colosseum", "Roman Forum"], lunch: "La Taverna dei Fori Imperiali", dinner: "Ai Tre Scalini" },
  { day_number: 2, theme: "Museums", area: "Prati", places: ["Museo Chiuso", "Castel Sant'Angelo"], lunch: "Da Vito e Dina", dinner: "Il Sorpasso" },
  { day_number: 3, theme: "Old town", area: "Centro Storico", places: ["Pantheon"], lunch: "Armando al Pantheon", dinner: "Da Enzo al 29" },
];
const pins: Record<string, [number, number]> = {
  Colosseum: [41.8902, 12.4922],
  "Roman Forum": [41.8925, 12.4853],
  "La Taverna dei Fori Imperiali": [41.8938, 12.4876],
  "Ai Tre Scalini": [41.8952, 12.4924],
  "Museo Chiuso": [41.9029, 12.4581],
  "Castel Sant'Angelo": [41.9031, 12.4663],
  "Da Vito e Dina": [41.9065, 12.4589],
  "Il Sorpasso": [41.9089, 12.4627],
  Pantheon: [41.8986, 12.4769],
  "Armando al Pantheon": [41.8984, 12.4766],
  "Da Enzo al 29": [41.8889, 12.4766],
};
const fact = (name: string, over: Record<string, unknown> = {}) => {
  const eats = /taverna|scalini|vito|sorpasso|armando|enzo/i.test(name);
  return {
    name, spare: false, kind: eats ? "restaurant" : "sight", lat: pins[name]?.[0] ?? 41.9, lng: pins[name]?.[1] ?? 12.48, minutes: eats ? 75 : 60,
    opens: "09:00", closes: eats ? "23:00" : "19:00", shut_weekdays: [], serves: eats ? "both" : "neither", price: eats ? 30 : 12, currency: "EUR",
    booking: false, address: "", description: `${name}.`, tip: "", ...over,
  };
};
/** The model's answer to a day's question, read from the question itself. */
const answerFor = (question: string, change: (dayNumber: number, places: Array<Record<string, unknown>>) => Array<Record<string, unknown>> = (_, p) => p) => {
  const dayNumber = Number(/for day (\d+) of a trip/.exec(question)?.[1]);
  const day = outline.find((d) => d.day_number === dayNumber)!;
  const places = change(dayNumber, [...day.places, day.lunch!, day.dinner!].map((n) => fact(n)));
  return {
    response: {
      text: () => JSON.stringify({ places, ...(dayNumber === 1 ? { trip: { description: "The eternal city.", best_for: ["history"], weather_note: "Mild spring days.", highlights: ["The Colosseum at opening"], packing: ["Walking shoes"] } } : {}) }),
      usageMetadata: {},
    },
  };
};
const run = async (p = params()) => {
  const events: Array<{ type: string; [k: string]: unknown }> = [];
  for await (const event of writeFromFacts(p, 3, outline, { language: "en" })) events.push(event as never);
  return events;
};

beforeEach(() => {
  generateContent.mockReset();
});

describe("a long trip written from facts", () => {
  it("asks every day at once, hands the days on in order, each put in time, then the whole plan", async () => {
    generateContent.mockImplementation(async (q: string) => answerFor(q));
    const events = await run();
    expect(generateContent).toHaveBeenCalledTimes(3);
    expect(events.map((e) => e.type)).toEqual(["day", "day", "day", "done"]);
    const days = events.filter((e) => e.type === "day").map((e) => e.day as { day_number: number; date: string; activities: Array<{ name: string; start_time: string }> });
    expect(days.map((d) => [d.day_number, d.date])).toEqual([[1, "2027-04-12"], [2, "2027-04-13"], [3, "2027-04-14"]]);
    expect(days[0].activities.map((a) => a.name)).toEqual(expect.arrayContaining(["Colosseum", "Roman Forum", "La Taverna dei Fori Imperiali", "Ai Tre Scalini"]));
    expect(days.every((d) => d.activities.every((a) => /^\d{2}:\d{2}$/.test(a.start_time)))).toBe(true);
    const done = events.at(-1) as unknown as { itinerary: { destination: Record<string, unknown>; days: unknown[]; trip_summary: Record<string, unknown> }; costUsd: number; parts: number; retries: number };
    expect(done.itinerary.destination).toEqual({ name: "Rome", country: "Italy", description: "The eternal city.", best_for: ["history"], weather_note: "Mild spring days." });
    expect(done.itinerary.days).toHaveLength(3);
    expect(done.itinerary.trip_summary).toMatchObject({ currency: "EUR", highlights: ["The Colosseum at opening"], packing_suggestions: ["Walking shoes"] });
    expect(done.itinerary.trip_summary.total_estimated_cost).toBeGreaterThan(0);
    expect(done).toMatchObject({ costUsd: 0.003, parts: 3, retries: 0 });
  });

  it("tells each day's question the other days' places, so a spare sight is never one of them", async () => {
    generateContent.mockImplementation(async (q: string) => answerFor(q));
    await run();
    const day2 = generateContent.mock.calls.map(([q]) => q as string).find((q) => q.includes("for day 2 of a trip"))!;
    expect(day2).toContain("A spare sight is never one of these, planned on the trip's other days: Colosseum; Roman Forum; La Taverna dei Fori Imperiali; Ai Tre Scalini; Pantheon;");
    expect(generateContent.mock.calls.filter(([q]) => (q as string).includes("describe the destination"))).toHaveLength(1);
  });

  it("trades a day whose place is shut on its date with a day it and that day's places are open on", async () => {
    // Tuesday is day 2. Its museum is shut then, and Castel Sant'Angelo is shut on Mondays (the checked list): the
    // museum day trades with the Wednesday, and the Wednesday's places go on the Tuesday.
    generateContent.mockImplementation(async (q: string) => answerFor(q, (_, places) => places.map((p) => (p.name === "Museo Chiuso" ? { ...p, shut_weekdays: [2] } : p))));
    const out = (await run()).filter((e) => e.type === "day").map((e) => e.day as { day_number: number; date: string; theme: string; activities: Array<{ name: string }> });
    expect(out.map((d) => `${d.day_number} ${d.date} ${d.theme}`)).toEqual(["1 2027-04-12 Ancient Rome", "2 2027-04-13 Old town", "3 2027-04-14 Museums"]);
    expect(out[2].activities.map((a) => a.name)).toEqual(expect.arrayContaining(["Museo Chiuso", "Castel Sant'Angelo"]));
  });

  // Live, a Lisbon trip from a Monday: the monuments' day fell on the Monday they are shut and they left the trip.
  // Places of our own: the checked list's hours come before the model's word for a place it knows.
  it("keeps a day's places in the trip when they are shut on its date and open on another day's", async () => {
    const own: OutlineDay[] = [
      { day_number: 1, theme: "Monuments", area: "Belem", places: ["Monastero Lunedi", "Torre Lunedi"], lunch: "", dinner: "" },
      { day_number: 2, theme: "Hills", area: "Alto", places: ["Belvedere Alto"], lunch: "", dinner: "" },
      { day_number: 3, theme: "River", area: "Riva", places: ["Passeggiata Riva"], lunch: "", dinner: "" },
    ];
    generateContent.mockImplementation(async (q: string) => {
      const day = own[Number(/for day (\d+) of a trip/.exec(q)?.[1]) - 1];
      const places = day.places.map((name) => fact(name, /Lunedi/.test(name) ? { shut_weekdays: [1] } : {}));
      return { response: { text: () => JSON.stringify({ places }), usageMetadata: {} } };
    });
    const events: Array<{ type: string; [k: string]: unknown }> = [];
    for await (const event of writeFromFacts(params(), 3, own, { language: "en" })) events.push(event as never);
    const out = events.filter((e) => e.type === "day").map((e) => e.day as { theme: string; activities: Array<{ name: string }> });
    expect(out.map((d) => d.theme)).toEqual(["Hills", "Monuments", "River"]);
    expect(out[1].activities.map((a) => a.name)).toEqual(["Monastero Lunedi", "Torre Lunedi"]);
  });

  it("asks a day again once when its answer can't be read, and counts the second try", async () => {
    let day2Tries = 0;
    generateContent.mockImplementation(async (q: string) => {
      if (q.includes("for day 2 of a trip") && day2Tries++ === 0) return { response: { text: () => "not json", usageMetadata: {} } };
      return answerFor(q);
    });
    const done = (await run()).at(-1) as unknown as { retries: number; costUsd: number };
    expect(day2Tries).toBe(2);
    expect(done.retries).toBe(1);
    expect(done.costUsd).toBeCloseTo(0.004);
  });

  it("fails the trip when a day's question fails twice, with what the answers cost", async () => {
    generateContent.mockImplementation(async (q: string) => {
      if (q.includes("for day 2 of a trip")) throw new Error("upstream 503");
      return answerFor(q);
    });
    const handed: unknown[] = [];
    let failure: unknown;
    try {
      for await (const event of writeFromFacts(params(), 3, outline, { language: "en" })) handed.push(event);
    } catch (err) {
      failure = err;
    }
    // No day goes out before every day's facts are in: days can trade dates.
    expect(handed).toHaveLength(0);
    expect(failure).toBeInstanceOf(PartsError);
    expect((failure as Error).message).toContain("day 2 facts: upstream 503");
    expect((failure as InstanceType<typeof PartsError>).costUsd).toBeCloseTo(0.002);
  });

  // Seen live on a trip starting on a Monday: day 1's lunch place was shut that day and the day kept no lunch.
  it("eats at the stand-in when the day's listed place is shut, and at the listed one when it is open", async () => {
    const standIn = { ...fact("Trattoria Monti"), spare: true, kind: "restaurant", serves: "both", closes: "23:00", lat: 41.8955, lng: 12.4935 };
    generateContent.mockImplementation(async (q: string) =>
      answerFor(q, (n, places) => [...places.map((p) => (n === 1 && p.name === "La Taverna dei Fori Imperiali" ? { ...p, shut_weekdays: [1] } : p)), standIn])
    );
    const events = await run();
    const days = events.filter((e) => e.type === "day").map((e) => (e.day as { activities: Array<{ name: string; type: string }> }).activities);
    const meals = (d: Array<{ name: string; type: string }>) => d.filter((a) => a.type === "restaurant").map((a) => a.name);
    expect(meals(days[0])).toEqual(["Trattoria Monti", "Ai Tre Scalini"]);
    expect(meals(days[1])).toEqual(["Da Vito e Dina", "Il Sorpasso"]);
    // The log row counts what became of the six meals the outline gave.
    expect(events.find((e) => e.type === "done")?.meals).toEqual({ listed: 5, stand_in: 1, lost: 0, unplaced: 0, from_places: 0 });
  });

  it("counts a meal lost when its place is shut and no stand-in serves it, and none for a day the traveller isn't there", async () => {
    generateContent.mockImplementation(async (q: string) =>
      answerFor(q, (n, places) => places.map((p) => (n === 2 && p.name === "Da Vito e Dina" ? { ...p, shut_weekdays: [2] } : p)))
    );
    expect((await run()).find((e) => e.type === "done")?.meals).toEqual({ listed: 5, stand_in: 0, lost: 1, unplaced: 0, from_places: 0 });
    // Arriving at night: day 1 has no window, and its two meals aren't counted.
    const late = await run(params({ arrival: { when: "night", date: "2027-04-12" } }));
    expect(late.find((e) => e.type === "done")?.meals).toMatchObject({ listed: 3, lost: 1 });
  });

  // The log row's count of what became of the outline's places: a day with one stop left no trace of where its other
  // places went (no facts in the answer, shut, no room).
  describe("what became of the outline's places", () => {
    const placesOf = async (change?: Parameters<typeof answerFor>[1]) => {
      generateContent.mockImplementation(async (q: string) => answerFor(q, change));
      return (await run()).find((e) => e.type === "done")?.places;
    };

    it("counts every place put in, and a full day with one sight as thin", async () => {
      expect(await placesOf()).toEqual({ listed: 5, placed: 5, no_facts: 0, shut: 0, no_room: 0, spares: 0, thin: 1 });
    });

    it("counts a place the answer has no facts for, one shut on every day it could go, and one with no room", async () => {
      expect(await placesOf((n, places) => places.filter((p) => !(n === 2 && p.name === "Castel Sant'Angelo")))).toEqual({
        listed: 5, placed: 4, no_facts: 1, shut: 0, no_room: 0, spares: 0, thin: 2,
      });
      const always = [0, 1, 2, 3, 4, 5, 6];
      expect(await placesOf((_, places) => places.map((p) => (p.name === "Museo Chiuso" ? { ...p, shut_weekdays: always } : p)))).toEqual({
        listed: 5, placed: 4, no_facts: 0, shut: 1, no_room: 0, spares: 0, thin: 2,
      });
      expect(await placesOf((_, places) => places.map((p) => (p.name === "Museo Chiuso" ? { ...p, opens: "09:00", closes: "09:30" } : p)))).toEqual({
        listed: 5, placed: 4, no_facts: 0, shut: 0, no_room: 1, spares: 0, thin: 2,
      });
    });

    it("counts the spare sights that filled free time, and a day they filled as no longer thin", async () => {
      const spare = { ...fact("Sant'Ivo alla Sapienza"), spare: true, lat: 41.8987, lng: 12.4747, minutes: 45 };
      expect(await placesOf((n, places) => (n === 3 ? [...places, spare] : places))).toEqual({
        listed: 5, placed: 5, no_facts: 0, shut: 0, no_room: 0, spares: 1, thin: 0,
      });
    });

    it("counts a place shut on its day as put in when a later day takes it", async () => {
      // Shut on Monday and Tuesday, and the leaving day can't trade: it goes on to Wednesday's morning.
      generateContent.mockImplementation(async (q: string) =>
        answerFor(q, (_, places) => places.map((p) => (p.name === "Museo Chiuso" ? { ...p, shut_weekdays: [1, 2] } : p)))
      );
      const leaving = await run(params({ departure: { when: "afternoon", date: "2027-04-14" } }));
      expect(leaving.find((e) => e.type === "done")?.places).toMatchObject({ listed: 5, placed: 5, shut: 0 });
    });

    it("counts nothing for a day the traveller isn't there", async () => {
      generateContent.mockImplementation(async (q: string) => answerFor(q));
      const late = await run(params({ arrival: { when: "night", date: "2027-04-12" } }));
      expect(late.find((e) => e.type === "done")?.places).toMatchObject({ listed: 3, placed: 3 });
    });
  });

  it("never gives a stand-in to a meal the outline left out", async () => {
    const lunchOnly: OutlineDay[] = outline.map((d) => (d.day_number === 3 ? { ...d, dinner: "" } : d));
    const dinnerOnly: OutlineDay[] = outline.map((d) => (d.day_number === 3 ? { ...d, lunch: "" } : d));
    // Two stand-ins, so one is still free for a meal the outline left out.
    const standIn = { ...fact("Trattoria Monti"), spare: true, kind: "restaurant", serves: "both", closes: "23:00" };
    const second = { ...fact("Osteria della Pace"), spare: true, kind: "restaurant", serves: "both", closes: "23:00" };
    generateContent.mockImplementation(async (q: string) =>
      answerFor(q, (n, places) => [...places.filter((p) => !(n === 3 && /Armando|Enzo/.test(String(p.name)))), standIn, second])
    );
    const lastDayMeals = async (days: OutlineDay[]) => {
      const events: Array<{ type: string; [k: string]: unknown }> = [];
      for await (const event of writeFromFacts(params(), 3, days, { language: "en" })) events.push(event as never);
      const last = (events.filter((e) => e.type === "day")[2].day as { activities: Array<{ name: string; type: string; start_time: string }> }).activities;
      return last.filter((a) => a.type === "restaurant").map((a) => `${Number(a.start_time.slice(0, 2)) < 16 ? "lunch" : "dinner"} ${a.name}`);
    };
    // The listed meal, shut, takes the stand-in; the one left out stays out.
    expect(await lastDayMeals(lunchOnly)).toEqual(["lunch Trattoria Monti"]);
    expect(await lastDayMeals(dinnerOnly)).toEqual(["dinner Trattoria Monti"]);
  });

  // Seen live on a week in Paris: a falafel shop the outline listed among a day's places went in at 11:00, and the
  // day's listed lunch at 12:30.
  it("eats at a place to eat the day lists among its places, instead of a meal on top of it", async () => {
    const roscioli = { kind: "restaurant", serves: "both", closes: "23:00", minutes: 75, lat: 41.8941, lng: 12.4729 };
    const pagliaccio = { kind: "restaurant", serves: "dinner", opens: "19:30", closes: "23:00", minutes: 90, lat: 41.8986, lng: 12.4688 };
    const lastDay = async (places: string[], over: Record<string, Record<string, unknown>>) => {
      const own: OutlineDay[] = outline.map((d) => (d.day_number === 3 ? { ...d, places } : d));
      generateContent.mockImplementation(async (q: string) => {
        const day = own[Number(/for day (\d+) of a trip/.exec(q)?.[1]) - 1];
        const facts = [...day.places, day.lunch!, day.dinner!].map((n) => fact(n, over[n] ?? {}));
        return { response: { text: () => JSON.stringify({ places: facts }), usageMetadata: {} } };
      });
      const events: Array<{ type: string; [k: string]: unknown }> = [];
      for await (const event of writeFromFacts(params(), 3, own, { language: "en" })) events.push(event as never);
      const day3 = (events.filter((e) => e.type === "day")[2].day as { activities: Array<{ name: string; type: string; start_time: string }> }).activities;
      return {
        meals: day3.filter((a) => a.type === "restaurant").map((a) => `${Number(a.start_time.slice(0, 2)) < 16 ? "lunch" : "dinner"} ${a.name}`),
        counted: events.find((e) => e.type === "done")?.meals,
      };
    };
    // The trattoria the day is built around is its lunch; the outline's own lunch place goes unused.
    const lunch = await lastDay(["Pantheon", "Roscioli"], { Roscioli: roscioli });
    expect(lunch.meals).toEqual(["lunch Roscioli", "dinner Da Enzo al 29"]);
    expect(lunch.counted).toEqual({ listed: 5, stand_in: 0, lost: 0, unplaced: 0, from_places: 1 });
    // One that serves only dinner is the dinner.
    const dinner = await lastDay(["Pantheon", "Il Pagliaccio"], { "Il Pagliaccio": pagliaccio });
    expect(dinner.meals).toEqual(["lunch Armando al Pantheon", "dinner Il Pagliaccio"]);
    // A café is a stop for coffee, not the day's lunch.
    const cafe = await lastDay(["Pantheon", "Sant'Eustachio Il Caffè"], {
      "Sant'Eustachio Il Caffè": { kind: "cafe", serves: "lunch", closes: "23:00", minutes: 30, lat: 41.8982, lng: 12.4754 },
    });
    expect(cafe.meals).toEqual(["lunch Armando al Pantheon", "dinner Da Enzo al 29"]);
  });

  it("makes a place to eat on an arriving afternoon the dinner, never a lunch the traveller isn't there for", async () => {
    const own: OutlineDay[] = outline.map((d) => (d.day_number === 1 ? { ...d, places: ["Colosseum", "Roscioli"], lunch: "" } : d));
    generateContent.mockImplementation(async (q: string) => {
      const day = own[Number(/for day (\d+) of a trip/.exec(q)?.[1]) - 1];
      const facts = [...day.places, day.lunch!, day.dinner!]
        .filter((n) => n !== "")
        .map((n) => fact(n, n === "Roscioli" ? { kind: "restaurant", serves: "both", closes: "23:00", minutes: 75, lat: 41.8941, lng: 12.4729 } : {}));
      return { response: { text: () => JSON.stringify({ places: facts }), usageMetadata: {} } };
    });
    const events: Array<{ type: string; [k: string]: unknown }> = [];
    for await (const event of writeFromFacts(params({ arrival: { when: "afternoon", date: "2027-04-12" } }), 3, own, { language: "en" })) events.push(event as never);
    const day1 = (events.filter((e) => e.type === "day")[0].day as { activities: Array<{ name: string; type: string; start_time: string }> }).activities;
    expect(day1.filter((a) => a.type === "restaurant").map((a) => `${Number(a.start_time.slice(0, 2)) < 16 ? "lunch" : "dinner"} ${a.name}`)).toEqual([
      "dinner Roscioli",
    ]);
  });

  it("plans nothing on a day the traveller isn't there for", async () => {
    generateContent.mockImplementation(async (q: string) => answerFor(q));
    const days = (await run(params({ arrival: { when: "night", date: "2027-04-12" } }))).filter((e) => e.type === "day").map((e) => (e.day as { activities: unknown[] }).activities);
    expect(days[0]).toEqual([]);
    expect(days[1].length).toBeGreaterThan(0);
  });
});
