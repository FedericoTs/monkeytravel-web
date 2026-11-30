import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity, GeneratedItinerary, TripAnchor, TripCreationParams } from "@/types";

/**
 * A trip around fixed plans is the same place on the days between them. Its
 * stretches are written one after another, each told the places the ones
 * before it hold, so the trip names a place once; the fixed plans stay where
 * the traveller put them.
 */

/** What each stretch was asked, in the order asked. */
const asks: Array<{ startDate: string; endDate: string; mustDos?: string[]; anchors?: unknown; brief: string }> = [];
/** A stretch's stops for each of its days, by the stretch's first date: [name, type?, time slot?]. */
let stopsBy: Record<string, Array<Array<[string, string?, Activity["time_slot"]?]>>> = {};
/** A stretch, by its first date, whose answer waits until the test lets it go. */
let waiting: Record<string, Promise<void>> = {};
/** Stretches, by first date, that come back without their days. */
let withoutDays: string[] = [];

const dayAfter = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

vi.mock("@/lib/gemini", () => ({
  generateItinerary: async (p: TripCreationParams, options: { anchorBrief?: string }): Promise<GeneratedItinerary> => {
    asks.push({ startDate: p.startDate, endDate: p.endDate, mustDos: p.mustDos, anchors: p.anchors, brief: options.anchorBrief ?? "" });
    await waiting[p.startDate];
    const days = withoutDays.includes(p.startDate) ? 0 : (Date.parse(p.endDate) - Date.parse(p.startDate)) / 864e5 + 1;
    return {
      destination: { name: p.destination, country: "Italy", description: "", best_for: [], weather_note: "" },
      days: days === 0 ? (undefined as unknown as GeneratedItinerary["days"]) : Array.from({ length: days }, (_, i) => ({
        day_number: i + 1,
        date: dayAfter(p.startDate, i),
        theme: "t",
        activities: (stopsBy[p.startDate]?.[i] ?? []).map(([name, type = "attraction", time_slot = "morning"]) => ({
          name,
          type,
          time_slot,
          start_time: time_slot === "evening" ? "19:30" : "10:00",
          duration_minutes: 90,
          description: "",
          location: "",
          estimated_cost: { amount: 10, currency: "EUR", tier: "budget" as const },
          tips: [],
          booking_required: false,
        })),
      })),
      trip_summary: { total_estimated_cost: 100, currency: "EUR", highlights: [], packing_suggestions: [] },
    };
  },
}));

const { generateAnchoredItinerary } = await import("./anchored");

const START = "2027-05-10";
const wedding: TripAnchor = { id: "wedding", date: "2027-05-12", type: "event", title: "Wedding", location: "Trieste" };
const trieste = (anchors: TripAnchor[], more: Partial<TripCreationParams> = {}) =>
  ({
    destination: "Trieste, Italy",
    startDate: START,
    endDate: "2027-05-14",
    budgetTier: "balanced",
    pace: "moderate",
    vibes: ["cultural"],
    interests: [],
    ...more,
    anchors,
  }) as TripCreationParams & { anchors: TripAnchor[] };

/** The stretch before the wedding, as the model wrote it. */
const FIRST_DAYS: Array<Array<[string, string?, Activity["time_slot"]?]>> = [
  [["Piazza Unità d'Italia", "landmark"], ["Caffè Tommaseo", "cafe"], ["Buffet da Pepi", "restaurant", "evening"]],
  [["Bus to Grignano", "transport"], ["Castello di Miramare"], ["Hotel Savoia Excelsior", "accommodation", "evening"]],
];

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  asks.length = 0;
  stopsBy = {};
  waiting = {};
  withoutDays = [];
});

describe("generateAnchoredItinerary", () => {
  it("asks for one stretch at a time, in the trip's order", async () => {
    let letGo = () => {};
    waiting = { [START]: new Promise<void>((resolve) => (letGo = resolve)) };
    const plan = generateAnchoredItinerary(trieste([wedding]));
    await settle();
    expect(asks.map((a) => a.startDate)).toEqual([START]);
    letGo();
    await plan;
    expect(asks.map((a) => `${a.startDate} to ${a.endDate}`)).toEqual(["2027-05-10 to 2027-05-11", "2027-05-13 to 2027-05-14"]);
  });

  it("tells a later stretch the places the earlier one holds, its rides and stays left out", async () => {
    stopsBy = { [START]: FIRST_DAYS };
    await generateAnchoredItinerary(trieste([wedding]));
    expect(asks[0].brief).not.toContain("planned already");
    expect(asks[1].brief).toContain(
      "The trip's other days are planned already and have these places: Piazza Unità d'Italia; Caffè Tommaseo; Buffet da Pepi; Castello di Miramare."
    );
    expect(asks[1].brief).not.toContain("Bus to Grignano");
    expect(asks[1].brief).not.toContain("Hotel Savoia Excelsior");
  });

  it("tells a third stretch the places of both before it, and asks it for the must-dos neither holds", async () => {
    stopsBy = { [START]: [[["Piazza Unità d'Italia"]]], "2027-05-12": [[["Castello di San Giusto"]]] };
    const fair: TripAnchor = { id: "fair", date: "2027-05-13", type: "custom", title: "Trade fair" };
    const mustDos = ["Piazza Unità", "San Giusto castle", "Faro della Vittoria"];
    await generateAnchoredItinerary(trieste([{ ...wedding, date: "2027-05-11" }, fair], { mustDos }));
    expect(asks.map((a) => a.startDate)).toEqual([START, "2027-05-12", "2027-05-14"]);
    expect(asks[1].brief).toContain("have these places: Piazza Unità d'Italia.");
    expect(asks[2].brief).toContain("have these places: Piazza Unità d'Italia; Castello di San Giusto.");
    expect(asks[1].mustDos).toEqual(["San Giusto castle", "Faro della Vittoria"]);
    expect(asks[2].mustDos).toEqual(["Faro della Vittoria"]);
  });

  it("hands the first stretch the must-dos as the traveller wrote them", async () => {
    stopsBy = { [START]: FIRST_DAYS };
    await generateAnchoredItinerary(trieste([wedding], { mustDos: ["Miramare Castle, Risiera di San Sabba"] }));
    expect(asks[0].mustDos).toEqual(["Miramare Castle, Risiera di San Sabba"]);
    expect(asks[1].mustDos).toEqual(["Risiera di San Sabba"]);
  });

  it("asks a later stretch only for the must-dos the earlier one left, and for each wish", async () => {
    stopsBy = { [START]: FIRST_DAYS };
    const mustDos = ["Miramare Castle", "Risiera di San Sabba", "eat good food"];
    await generateAnchoredItinerary(trieste([wedding], { mustDos }));
    expect(asks[0].mustDos).toEqual(mustDos);
    expect(asks[1].mustDos).toEqual(["Risiera di San Sabba", "eat good food"]);
  });

  it("asks a later stretch for no must-do when the earlier one holds them all", async () => {
    stopsBy = { [START]: FIRST_DAYS };
    await generateAnchoredItinerary(trieste([wedding], { mustDos: ["Miramare Castle"] }));
    expect(asks[1].mustDos).toEqual([]);
  });

  it("leaves must-dos out of every stretch of a trip that has none", async () => {
    await generateAnchoredItinerary(trieste([wedding]));
    expect(asks.map((a) => a.mustDos)).toEqual([undefined, undefined]);
  });

  it("keeps each fixed plan once, on its date, as the traveller wrote it", async () => {
    stopsBy = { [START]: FIRST_DAYS, "2027-05-13": [[["Castello di San Giusto"], ["Trattoria Nerodiseppia", "restaurant", "evening"]], [["Faro della Vittoria"]]] };
    const dinner: TripAnchor = { id: "dinner", date: "2027-05-13", type: "event", time_slot: "evening", start_time: "20:00", title: "Dinner with the newlyweds", location: "Buffet da Pepi" };
    const { itinerary, issues } = await generateAnchoredItinerary(trieste([wedding, dinner]));
    const fixed = itinerary.days.flatMap((d) => d.activities.filter((a) => a.locked).map((a) => `${d.date} ${a.anchor_id} ${a.name} ${a.start_time}`));
    expect(fixed).toEqual(["2027-05-12 wedding Wedding 09:00", "2027-05-13 dinner Dinner with the newlyweds 20:00"]);
    expect(itinerary.days.map((d) => d.date)).toEqual(["2027-05-10", "2027-05-11", "2027-05-12", "2027-05-13", "2027-05-14"]);
    // The wedding's day holds the wedding alone, and the evening of the booked dinner nothing else.
    expect(itinerary.days[2].activities.map((a) => a.name)).toEqual(["Wedding"]);
    expect(itinerary.days[3].activities.map((a) => a.name)).toEqual(["Castello di San Giusto", "Dinner with the newlyweds"]);
    expect(issues).toEqual(["dropped 1 generated activity overlapping anchored slots on 2027-05-13"]);
    // No stretch is handed the fixed plans as a list to plan: its brief carries them.
    expect(asks.every((a) => a.anchors === undefined)).toBe(true);
  });

  it("goes on when a stretch comes back without days: the next is asked every must-do and told of no place", async () => {
    withoutDays = [START];
    const { itinerary, issues } = await generateAnchoredItinerary(trieste([wedding], { mustDos: ["Miramare Castle"] }));
    expect(asks[1].mustDos).toEqual(["Miramare Castle"]);
    expect(asks[1].brief).not.toContain("planned already");
    expect(itinerary.days.map((d) => d.activities.map((a) => a.name))).toEqual([[], [], ["Wedding"], [], []]);
    expect(issues).toEqual([
      "segment 1 returned no day for 2027-05-10 — kept as a light day",
      "segment 1 returned no day for 2027-05-11 — kept as a light day",
    ]);
  });

  it("asks once, with nothing about other days, when the fixed plans leave one stretch", async () => {
    const dinner: TripAnchor = { id: "dinner", date: "2027-05-11", type: "event", time_slot: "evening", title: "Dinner" };
    await generateAnchoredItinerary(trieste([dinner]));
    expect(asks).toHaveLength(1);
    expect(asks[0].brief).not.toContain("planned already");
  });

  it("asks the model nothing for a trip of fixed plans only", async () => {
    const all = [0, 1, 2, 3, 4].map((n): TripAnchor => ({ id: `d${n}`, date: dayAfter(START, n), type: "custom", title: `Plan ${n}` }));
    const { itinerary } = await generateAnchoredItinerary(trieste(all));
    expect(asks).toHaveLength(0);
    expect(itinerary.days.map((d) => d.activities.map((a) => a.name))).toEqual([["Plan 0"], ["Plan 1"], ["Plan 2"], ["Plan 3"], ["Plan 4"]]);
  });
});
