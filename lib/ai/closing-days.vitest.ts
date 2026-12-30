import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Plans sent people to sights on the day they close: Seville's fine-arts
 * museum on a Monday, the Uffizi on a Monday, Topkapı on a Tuesday. Asked about
 * one place at a time the model knows these days; writing a whole plan it
 * doesn't. So the plan's places are asked about after it is written, and its
 * days reordered around their closing days. Holidays close sights whatever
 * their weekday (the Louvre on Christmas Day), so the plan's holiday dates are
 * asked about too.
 */

let answer: (question: string) => Promise<{ response: { text: () => string; usageMetadata?: object } }>;
const generateContent = vi.fn((question: string) => answer(question));
let modelConfig: { model?: string; generationConfig?: { responseSchema?: unknown } } | undefined;
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: {
    getGenerativeModel: (config: typeof modelConfig) => {
      modelConfig = config;
      return { generateContent };
    },
  },
}));

import {
  askClosingDays,
  holidayDatesToAsk,
  keepOffClosingDays,
  keepOffClosingDaysByCity,
  keepVisitsInHours,
  moveShutStops,
  orderAroundClosings,
  placesToAsk,
  shutStops,
  stopsStillShut,
  whyLeft,
  type Closings,
  type StuckStop,
  type ShutDates,
} from "./closing-days";
import type { Move, WordDay } from "./moved-day-words";
import { geminiCostUsd } from "./gemini-cost";

type Stop = [name: string, type: string];
const day = (n: number, date: string, stops: Stop[]) => ({
  day_number: n,
  date,
  theme: `theme ${n}`,
  activities: stops.map(([name, type]) => ({ name, type })),
});
const closings = (entries: Array<[string, string[]]>): Closings =>
  new Map(entries.map(([name, days]) => [name.toLowerCase(), days as never]));
const shutDates = (entries: Array<[string, string[]]>): ShutDates => new Map(entries.map(([name, dates]) => [name.toLowerCase(), dates]));
const names = (days: Array<{ activities: Array<{ name: string }> }>) => days.map((d) => d.activities.map((a) => a.name).join("+"));

// Saturday 28 November to Monday 30 November 2026.
const seville = () => [
  day(1, "2026-11-28", [["Real Alcázar", "attraction"], ["Bar El Comercio", "restaurant"]]),
  day(2, "2026-11-29", [["Plaza de España", "landmark"]]),
  day(3, "2026-11-30", [["Museo de Bellas Artes", "museum"]]),
];

afterEach(() => {
  vi.unstubAllEnvs();
  generateContent.mockClear();
});

/** The model's answer alone, without the checked list (lib/ai/known-closings.ts has its own tests). */
const modelOnly = <A extends { closings: Map<string, unknown>; shutDates: Map<string, string[]> }>(answer: A) =>
  ({ closings: answer.closings, shutDates: answer.shutDates, known: 0 }) as never;

describe("ordering the days around closing days", () => {
  it("moves a day whose sight is shut on its weekday to a day it is open, each date keeping its place", () => {
    const days = orderAroundClosings(seville(), closings([["Museo de Bellas Artes", ["Monday"]]]));
    expect(names(days)).toEqual(["Real Alcázar+Bar El Comercio", "Museo de Bellas Artes", "Plaza de España"]);
    expect(days.map((d) => [d.day_number, d.date])).toEqual([
      [1, "2026-11-28"],
      [2, "2026-11-29"],
      [3, "2026-11-30"],
    ]);
    expect(days[1].theme).toBe("theme 3");
  });

  // Saturday 28 November to Tuesday 1 December.
  const fourDays = () => [
    day(1, "2026-11-28", [["Real Alcázar", "attraction"]]),
    day(2, "2026-11-29", [["Plaza de España", "landmark"]]),
    day(3, "2026-11-30", [["Museo de Bellas Artes", "museum"]]),
    day(4, "2026-12-01", [["Casa de Pilatos", "attraction"]]),
  ];

  it("keeps the first and last days in place when another order is as good", () => {
    // The museum could go to Sunday or to the last day, Tuesday.
    const days = orderAroundClosings(fourDays(), closings([["Museo de Bellas Artes", ["Monday"]]]));
    expect(names(days)).toEqual(["Real Alcázar", "Museo de Bellas Artes", "Plaza de España", "Casa de Pilatos"]);
  });

  it("moves as few days as it can", () => {
    // Sunday's square and Monday's museum are both shut on Sunday, so those two can't simply trade places.
    const days = fourDays();
    const shut = closings([["Plaza de España", ["Sunday"]], ["Museo de Bellas Artes", ["Sunday"]]]);
    const ordered = orderAroundClosings(days, shut);
    expect(shutStops(ordered, shut)).toBe(0);
    expect(ordered.filter((d, i) => d.theme !== days[i].theme)).toHaveLength(2);
  });

  it("leaves the days as they are when no order does better", () => {
    // Sunday to Tuesday in Florence, and each day is built around a museum shut on Monday.
    const days = [
      day(1, "2026-11-29", [["Uffizi Gallery", "museum"]]),
      day(2, "2026-11-30", [["Galleria dell'Accademia", "museum"]]),
      day(3, "2026-12-01", [["Palazzo Pitti", "museum"]]),
    ];
    const shut = closings([["Uffizi Gallery", ["Monday"]], ["Galleria dell'Accademia", ["Monday"]], ["Palazzo Pitti", ["Monday"]]]);
    expect(orderAroundClosings(days, shut)).toBe(days);
  });

  it("leaves a day with a dated event on its date", () => {
    const days = seville();
    days[1].activities = [{ name: "Flamenco night", type: "event" }];
    const ordered = orderAroundClosings(days, closings([["Museo de Bellas Artes", ["Monday"]]]));
    expect(names(ordered)).toEqual(["Museo de Bellas Artes", "Flamenco night", "Real Alcázar+Bar El Comercio"]);
  });

  it("fixes a longer trip by swapping days", () => {
    // Nine days from Monday 30 November: both Mondays start with a museum shut on Mondays.
    const date = (i: number) => new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10);
    const days = Array.from({ length: 9 }, (_, i) => day(i + 1, date(i), [[`Sight ${i + 1}`, "attraction"]]));
    days[0].activities = [{ name: "Uffizi Gallery", type: "museum" }];
    days[7].activities = [{ name: "Galleria dell'Accademia", type: "museum" }];
    const shut = closings([["Uffizi Gallery", ["Monday"]], ["Galleria dell'Accademia", ["Monday"]]]);
    expect(shutStops(days, shut)).toBe(2);
    const ordered = orderAroundClosings(days, shut);
    expect(shutStops(ordered, shut)).toBe(0);
    expect(ordered.map((d) => d.date)).toEqual(days.map((d) => d.date));
    expect(names(ordered).sort()).toEqual(names(days).sort());
  });
});

describe("holiday dates", () => {
  // Thursday 24 to Sunday 27 December 2026.
  const paris = () => [
    day(1, "2026-12-24", [["Sainte-Chapelle", "landmark"]]),
    day(2, "2026-12-25", [["Louvre Museum", "museum"], ["Café Marly", "restaurant"]]),
    day(3, "2026-12-26", [["Musée d'Orsay", "museum"]]),
    day(4, "2026-12-27", [["Montmartre", "landmark"]]),
  ];

  it("are the plan's dates from Christmas Eve to Epiphany, the first of May, Easter Sunday and Thanksgiving", () => {
    const span = (from: string, n: number) =>
      Array.from({ length: n }, (_, i) => day(i + 1, new Date(Date.parse(`${from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10), []));
    expect(holidayDatesToAsk(span("2026-12-22", 4))).toEqual(["2026-12-24", "2026-12-25"]);
    expect(holidayDatesToAsk(span("2027-01-05", 3))).toEqual(["2027-01-05", "2027-01-06"]);
    // Easter Sunday moves: the Western one is 28 March 2027, the Orthodox one 2 May 2027, the day after May Day.
    expect(holidayDatesToAsk(span("2027-04-29", 5))).toEqual(["2027-05-01", "2027-05-02"]);
    expect(holidayDatesToAsk(span("2027-03-26", 4))).toEqual(["2027-03-28"]);
    expect(holidayDatesToAsk(span("2026-04-04", 10))).toEqual(["2026-04-05", "2026-04-12"]);
    // Thanksgiving is the fourth Thursday of November: the 26th in 2026, the 25th in 2027.
    expect(holidayDatesToAsk(span("2026-11-18", 10))).toEqual(["2026-11-26"]);
    expect(holidayDatesToAsk(span("2027-11-24", 3))).toEqual(["2027-11-25"]);
    expect(holidayDatesToAsk(seville())).toEqual([]);
    expect(holidayDatesToAsk([{ day_number: 1, activities: [] }])).toEqual([]);
  });

  it("move a sight off the date it is shut, each date keeping its place", () => {
    const days = orderAroundClosings(paris(), new Map(), shutDates([["Louvre Museum", ["2026-12-25"]]]));
    expect(names(days)).toEqual(["Sainte-Chapelle", "Musée d'Orsay", "Louvre Museum+Café Marly", "Montmartre"]);
    expect(days.map((d) => d.date)).toEqual(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
  });

  it("shut a place on that date only, not on the same weekday", () => {
    // Friday 25 December and Friday 1 January.
    const days = [day(1, "2026-12-25", [["Louvre Museum", "museum"]]), day(2, "2027-01-01", [["Louvre Museum", "museum"]])];
    expect(shutStops(days, new Map(), shutDates([["Louvre Museum", ["2026-12-25"]]]))).toBe(1);
    expect(shutStops(days, new Map())).toBe(0);
  });

  it("count with the weekly closing days", () => {
    // Wednesday 25 to Saturday 28 November 2026: the Met is shut on Wednesdays and on Thanksgiving, the statue on Thanksgiving.
    const days = [
      day(1, "2026-11-25", [["Whitney Museum", "museum"]]),
      day(2, "2026-11-26", [["Statue of Liberty", "landmark"]]),
      day(3, "2026-11-27", [["The Met", "museum"]]),
      day(4, "2026-11-28", [["Brooklyn Bridge Park", "landmark"]]),
    ];
    const weekly = closings([["The Met", ["Wednesday"]]]);
    const dated = shutDates([["Statue of Liberty", ["2026-11-26"]], ["The Met", ["2026-11-26"]]]);
    expect(shutStops(days, weekly, dated)).toBe(1);
    const ordered = orderAroundClosings(days, weekly, dated);
    expect(shutStops(ordered, weekly, dated)).toBe(0);
    expect(ordered.map((d) => d.date)).toEqual(days.map((d) => d.date));
    // The weekly closing days alone leave the statue on Thanksgiving.
    expect(shutStops(orderAroundClosings(days, weekly), weekly, dated)).toBe(1);
  });
});

describe("a stop still shut after the reorder", () => {
  type Timed = { name: string; type: string; start_time: string; duration_minutes: number; time_slot?: string };
  const stop = (name: string, type: string, start_time: string, duration_minutes: number): Timed => ({
    name,
    type,
    start_time,
    duration_minutes,
  });
  const timed = (days: Array<{ activities?: Array<{ name?: string; start_time?: string }> }>) =>
    days.map((d) => (d.activities ?? []).map((a) => `${a.start_time} ${a.name}`).join(" | "));
  // Thursday 24 to Saturday 26 December 2026: the Capitoline Museums on Christmas Day, when they are shut.
  const rome = () => [
    { day_number: 1, date: "2026-12-24", activities: [stop("Colosseum", "landmark", "09:00", 180), stop("Trattoria Luzzi", "restaurant", "13:00", 60)] },
    { day_number: 2, date: "2026-12-25", activities: [stop("Capitoline Museums", "museum", "10:00", 120), stop("Pizzeria Remo", "restaurant", "13:00", 60)] },
    { day_number: 3, date: "2026-12-26", activities: [stop("Borghese Gallery", "museum", "10:00", 120)] },
  ];
  const capitolineShut = shutDates([["Capitoline Museums", ["2026-12-25"]]]);

  it("moves to the day with the least planned that it is open on, after the stop ahead of it ends", () => {
    const { days, moved } = moveShutStops(rome(), new Map(), capitolineShut);
    expect(moved).toBe(1);
    expect(timed(days)).toEqual([
      "09:00 Colosseum | 13:00 Trattoria Luzzi",
      "13:00 Pizzeria Remo",
      "10:00 Borghese Gallery | 12:20 Capitoline Museums",
    ]);
    expect((days[2].activities[1] as Timed).time_slot).toBe("afternoon");
    expect(days.map((d) => d.date)).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"]);
    expect(shutStops(days, new Map(), capitolineShut)).toBe(0);
  });

  it("keeps its own time where it is free, moving later stops only as far as they must", () => {
    const days = rome();
    days[2].activities = [stop("Borghese Gallery", "museum", "15:00", 120), stop("Galleria Doria", "museum", "18:00", 60)];
    const moved = moveShutStops(days, new Map(), capitolineShut).days;
    expect(timed(moved)[2]).toBe("10:00 Capitoline Museums | 15:00 Borghese Gallery | 18:00 Galleria Doria");

    days[2].activities = [stop("Borghese Gallery", "museum", "11:00", 120), stop("Galleria Doria", "museum", "17:00", 60)];
    expect(timed(moveShutStops(days, new Map(), capitolineShut).days)[2]).toBe(
      "10:00 Capitoline Museums | 12:20 Borghese Gallery | 17:00 Galleria Doria"
    );
  });

  it("leaves the rest of the day as it was, and counts a stop with no length as an hour and a half", () => {
    const days = rome();
    // Galleria Doria already starts before the gallery ends: not this check's to change.
    days[2].activities = [stop("Borghese Gallery", "museum", "15:00", 120), stop("Galleria Doria", "museum", "16:00", 60)];
    expect(timed(moveShutStops(days, new Map(), capitolineShut).days)[2]).toBe(
      "10:00 Capitoline Museums | 15:00 Borghese Gallery | 16:00 Galleria Doria"
    );
    days[2].activities = [{ name: "Borghese Gallery", type: "museum", start_time: "10:00" } as Timed];
    expect(timed(moveShutStops(days, new Map(), capitolineShut).days)[2]).toBe("10:00 Borghese Gallery | 11:50 Capitoline Museums");
  });

  it("takes the nearest of two days with as much planned", () => {
    // Thursday 24 to Sunday 27 December: the gallery is shut on the 26th; the 24th and the 27th hold as much.
    const days = [
      { day_number: 1, date: "2026-12-24", activities: [stop("Colosseum", "landmark", "09:00", 120)] },
      { day_number: 2, date: "2026-12-25", activities: [stop("Vatican Gardens", "landmark", "09:00", 300)] },
      { day_number: 3, date: "2026-12-26", activities: [stop("Borghese Gallery", "museum", "15:00", 120)] },
      { day_number: 4, date: "2026-12-27", activities: [stop("Pantheon", "landmark", "09:00", 120)] },
    ];
    const moved = moveShutStops(days, new Map(), shutDates([["Borghese Gallery", ["2026-12-26"]]])).days;
    expect(timed(moved)).toEqual(["09:00 Colosseum", "09:00 Vatican Gardens", "", "09:00 Pantheon | 15:00 Borghese Gallery"]);
  });

  it("goes to the next day with room when the lightest one would run past the evening", () => {
    // An evening visit: on the 26th it would start after the gallery ends, past ten at night.
    const days = rome();
    days[1].activities = [stop("Pizzeria Remo", "restaurant", "13:00", 60), stop("Capitoline Museums", "museum", "21:00", 60)];
    days[2].activities = [stop("Borghese Gallery", "museum", "20:30", 120)];
    expect(timed(moveShutStops(days, new Map(), capitolineShut).days)).toEqual([
      "09:00 Colosseum | 13:00 Trattoria Luzzi | 21:00 Capitoline Museums",
      "13:00 Pizzeria Remo",
      "20:30 Borghese Gallery",
    ]);
  });

  // Both other days are full until the late afternoon: put in at 14:20 or 13:20, the museum would push the sight
  // after it past half past four, when it would be shut.
  const fullDays = () => {
    const days = rome();
    days[0].activities = [stop("Colosseum", "landmark", "09:00", 240), stop("Trattoria Luzzi", "restaurant", "13:30", 60), stop("Roman Forum", "attraction", "15:00", 120)];
    days[2].activities = [stop("Borghese Gallery", "museum", "10:00", 240), stop("Villa Giulia", "museum", "15:00", 120)];
    return days;
  };

  it("trades days with a sight of a full day, rather than push a sight into the evening", () => {
    const full = fullDays();
    (full[1].activities[0] as Timed).time_slot = "morning";
    (full[2].activities[1] as Timed).time_slot = "afternoon";
    const { days, moved } = moveShutStops(full, new Map(), capitolineShut);
    expect(moved).toBe(1);
    // The 26th's last sight takes the museum's morning on Christmas Day, where it is open, and the museum its afternoon.
    expect(timed(days)).toEqual([
      "09:00 Colosseum | 13:30 Trattoria Luzzi | 15:00 Roman Forum",
      "10:00 Villa Giulia | 13:00 Pizzeria Remo",
      "10:00 Borghese Gallery | 15:00 Capitoline Museums",
    ]);
    expect((days[1].activities[0] as Timed).time_slot).toBe("morning");
    expect((days[2].activities[1] as Timed).time_slot).toBe("afternoon");
    expect(shutStops(days, new Map(), capitolineShut)).toBe(0);
    // With the afternoon free on the 26th, it moves there with no trade, as before.
    const free = fullDays();
    free[2].activities = [stop("Borghese Gallery", "museum", "10:00", 240)];
    expect(timed(moveShutStops(free, new Map(), capitolineShut).days).slice(1)).toEqual(["13:00 Pizzeria Remo", "10:00 Borghese Gallery | 14:20 Capitoline Museums"]);
  });

  it("trades with the latest sight that is open on its day, never a meal, a fixed plan or a ride", () => {
    // Villa Giulia is shut on Christmas Day too: the gallery before it goes instead.
    const bothShut = shutDates([["Capitoline Museums", ["2026-12-25"]], ["Villa Giulia", ["2026-12-25"]]]);
    expect(timed(moveShutStops(fullDays(), new Map(), bothShut).days).slice(1)).toEqual([
      "10:00 Borghese Gallery | 14:20 Pizzeria Remo",
      "10:00 Capitoline Museums | 15:00 Villa Giulia",
    ]);
    // The latest that makes room, that is: with either afternoon sight gone, the other would still start past half
    // past four. The morning's gallery goes.
    const afternoons = fullDays();
    afternoons[2].activities = [stop("Borghese Gallery", "museum", "10:00", 240), stop("Villa Giulia", "museum", "14:30", 90), stop("MAXXI", "museum", "16:15", 45)];
    expect(timed(moveShutStops(afternoons, new Map(), capitolineShut).days).slice(1)).toEqual([
      "10:00 Borghese Gallery | 14:20 Pizzeria Remo",
      "10:00 Capitoline Museums | 14:30 Villa Giulia | 16:15 MAXXI",
    ]);
    // Days whose only other stops are booked visits, a day out by train and meals have nothing to trade: the booked
    // tour would fit the museum's morning, and stays.
    const fixed = fullDays();
    fixed[0].activities = [
      { ...stop("Vatican tour", "tour", "09:00", 150), locked: true } as Timed,
      stop("Trattoria Luzzi", "restaurant", "12:00", 60),
      { ...stop("St Peter's dome climb", "landmark", "14:00", 180), locked: true } as Timed,
    ];
    fixed[2].activities = [stop("Train to Orvieto and back", "transport", "09:00", 460), stop("Dinner at Roscioli", "restaurant", "19:00", 90)];
    const { days: after, moved } = moveShutStops(fixed, new Map(), capitolineShut);
    expect(moved).toBe(0);
    expect(after).toBe(fixed);
  });

  it("trades with the sight whose going moves the fewest other stops, the nearest in time among equals", () => {
    // Open on the 26th alone, where the afternoon would run into the concert.
    const shut = shutDates([["Capitoline Museums", ["2026-12-24", "2026-12-25"]]]);
    const days = rome();
    days[2].activities = [
      stop("Borghese Gallery", "museum", "10:00", 120),
      stop("Villa Giulia", "museum", "12:30", 120),
      stop("Villa Borghese gardens", "park", "15:00", 90),
      stop("Christmas concert", "event", "17:00", 90),
    ];
    // Either museum could go with nothing else moved: the one at the Capitoline's own hour does, so both keep their morning.
    expect(timed(moveShutStops(days, new Map(), shut).days).slice(1)).toEqual([
      "10:00 Borghese Gallery | 13:00 Pizzeria Remo",
      "10:00 Capitoline Museums | 12:30 Villa Giulia | 15:00 Villa Borghese gardens | 17:00 Christmas concert",
    ]);
    // A longer morning gallery would push lunch on its new day: the afternoon's museum goes instead, and nothing else moves.
    days[2].activities = [
      stop("Borghese Gallery", "museum", "10:00", 240),
      stop("Villa Giulia", "museum", "14:30", 120),
      stop("Gianicolo at sunset", "attraction", "17:00", 60),
      stop("Christmas concert", "event", "18:30", 90),
    ];
    expect(timed(moveShutStops(days, new Map(), shut).days).slice(1)).toEqual([
      "10:00 Villa Giulia | 13:00 Pizzeria Remo",
      "10:00 Borghese Gallery | 14:30 Capitoline Museums | 17:00 Gianicolo at sunset | 18:30 Christmas concert",
    ]);
  });

  it("trades a sight of the day at a time of the day: an evening stop and a morning one never change places", () => {
    // Open on the 26th alone, where both museums are shut on Christmas Day too: only the sunset could give its place.
    const shut = shutDates([
      ["Capitoline Museums", ["2026-12-24", "2026-12-25"]],
      ["Borghese Gallery", ["2026-12-25"]],
      ["Villa Giulia", ["2026-12-25"]],
    ]);
    const days = rome();
    days[2].activities = [
      stop("Borghese Gallery", "museum", "10:00", 120),
      stop("Villa Giulia", "museum", "13:00", 180),
      stop("Gianicolo at sunset", "attraction", "17:00", 60),
      stop("Christmas concert", "event", "18:30", 90),
    ];
    // It stays in its evening, and the museum where it is.
    expect(moveShutStops(days, new Map(), shut)).toEqual({ days, moved: 0 });
    // Nor does a long visit take a slot it would overrun: five hours from half past three end at half past eight.
    const overrun = rome();
    overrun[1].activities = [stop("Pizzeria Remo", "restaurant", "13:00", 60), stop("Capitoline Museums", "museum", "15:30", 60)];
    overrun[2].activities = [stop("Borghese Gallery", "museum", "10:00", 300), stop("Villa Giulia", "museum", "15:30", 120)];
    const longShut = shutDates([["Capitoline Museums", ["2026-12-24", "2026-12-25"]], ["Villa Giulia", ["2026-12-25"]]]);
    expect(moveShutStops(overrun, new Map(), longShut).moved).toBe(0);
    // An evening opening that is shut: the gallery won't take its seven o'clock.
    const evening = rome();
    evening[1].activities = [stop("Pizzeria Remo", "restaurant", "13:00", 60), stop("Capitoline Museums", "museum", "19:00", 40)];
    evening[2].activities = [stop("Borghese Gallery", "museum", "14:00", 300), stop("Christmas concert", "event", "20:00", 90)];
    const { days: after, moved } = moveShutStops(evening, new Map(), longShut);
    expect(moved).toBe(0);
    expect(after).toBe(evening);
  });

  it("never pushes a sight of the day it goes to into the evening", () => {
    // The gallery is shut on Christmas Day too. In the next sight's slot the museum would start the last one at 17:40.
    const shut = shutDates([["Capitoline Museums", ["2026-12-24", "2026-12-25"]], ["Borghese Gallery", ["2026-12-25"]]]);
    const days = rome();
    days[2].activities = [stop("Borghese Gallery", "museum", "10:00", 300), stop("MAXXI", "museum", "15:10", 60), stop("Villa Giulia", "museum", "16:20", 60)];
    expect(moveShutStops(days, new Map(), shut)).toEqual({ days, moved: 0 });
  });

  it("stays, to be swapped where it is, when no sight of an open day can take its place", () => {
    // Every other sight of the trip is shut on Christmas Day as well.
    const allShut = shutDates(
      ["Capitoline Museums", "Colosseum", "Roman Forum", "Borghese Gallery", "Villa Giulia"].map((name) => [name, ["2026-12-25"]] as [string, string[]])
    );
    const days = fullDays();
    const { days: after, moved } = moveShutStops(days, new Map(), allShut);
    expect(moved).toBe(0);
    expect(after).toBe(days);
    expect(stopsStillShut(after, new Map(), allShut).map((s) => s.name)).toEqual(["Capitoline Museums"]);
    // Or the one sight that could is so long that its new day's afternoon walk would start in the evening.
    const long = rome();
    long[1].activities = [stop("Capitoline Museums", "museum", "10:00", 120), stop("Pizzeria Remo", "restaurant", "13:00", 60), stop("Trastevere walk", "attraction", "14:30", 90)];
    long[2].activities = [stop("Vatican Museums", "museum", "09:00", 440)];
    expect(moveShutStops(long, new Map(), shutDates([["Capitoline Museums", ["2026-12-24", "2026-12-25"]]])).moved).toBe(0);
  });

  // London over Christmas: the Tower and the V&A, both asked for by name, are open on the 27th alone, and so is
  // everything else the plan holds.
  const london = () => [
    {
      day_number: 1,
      date: "2026-12-24",
      activities: [stop("Tower of London", "landmark", "10:00", 180), stop("Lunch at Borough", "restaurant", "13:30", 60), stop("Tower Bridge", "landmark", "15:15", 60)],
    },
    {
      day_number: 2,
      date: "2026-12-25",
      activities: [
        stop("Victoria and Albert Museum", "museum", "10:00", 150),
        stop("Christmas lunch", "restaurant", "13:00", 90),
        stop("Natural History Museum", "museum", "15:00", 120),
      ],
    },
    {
      day_number: 3,
      date: "2026-12-27",
      activities: [
        stop("National Gallery", "museum", "10:00", 150),
        stop("Lunch in Soho", "restaurant", "12:30", 60),
        stop("Old Royal Naval College", "landmark", "14:30", 120),
        stop("A play at the Globe", "entertainment", "19:30", 150),
      ],
    },
  ];
  const overChristmas = shutDates(
    ["Tower of London", "Tower Bridge", "Victoria and Albert Museum", "Natural History Museum", "National Gallery", "Old Royal Naval College"].map(
      (name) => [name, ["2026-12-24", "2026-12-25"]] as [string, string[]]
    )
  );
  const askedFor = (s: { name?: string }) => /tower of london|victoria and albert/i.test(s.name ?? "");

  it("gives a sight the traveller asked for the one day it is open, in place of a sight they didn't", () => {
    const { days, moved } = moveShutStops(london(), new Map(), overChristmas, askedFor);
    expect(moved).toBe(2);
    expect(timed(days)).toEqual([
      // What gave its place stands where the asked-for sight was, to be swapped for somewhere open.
      "10:00 Old Royal Naval College | 13:30 Lunch at Borough | 15:15 Tower Bridge",
      "10:00 National Gallery | 13:00 Christmas lunch | 15:00 Natural History Museum",
      // Each asked-for sight in the slot of the one that left: the day keeps its shape.
      "10:00 Victoria and Albert Museum | 12:50 Lunch in Soho | 14:30 Tower of London | 19:30 A play at the Globe",
    ]);
    expect(stopsStillShut(days, new Map(), overChristmas).map((s) => s.name)).toEqual([
      "Old Royal Naval College",
      "Tower Bridge",
      "National Gallery",
      "Natural History Museum",
    ]);
  });

  it("cuts a sight the traveller asked for to the slot it takes when no slot holds its whole visit", () => {
    // The 27th is the V&A's one open day. Its morning holds the Tower, asked for too; in either afternoon slot the
    // whole visit would push Tower Bridge past half past four, or run past six.
    const days = london();
    days[0].activities = [stop("Borough Market", "market", "10:00", 120)];
    days[2].activities = [
      stop("Tower of London", "landmark", "09:30", 150),
      stop("Lunch in Wapping", "restaurant", "12:20", 60),
      stop("Royal Observatory", "museum", "14:00", 90),
      stop("Tower Bridge", "landmark", "15:50", 60),
      stop("Dinner at the Grapes", "restaurant", "18:00", 90),
    ];
    const shut = shutDates(
      ["Tower of London", "Victoria and Albert Museum", "Natural History Museum", "Royal Observatory", "Tower Bridge", "Borough Market"].map(
        (name) => [name, ["2026-12-24", "2026-12-25"]] as [string, string[]]
      )
    );
    const { days: after, moved } = moveShutStops(days, new Map(), shut, askedFor);
    expect(moved).toBe(1);
    expect(timed(after)[2]).toBe("09:30 Tower of London | 12:20 Lunch in Wapping | 14:00 Victoria and Albert Museum | 15:50 Tower Bridge | 18:00 Dinner at the Grapes");
    // An hour and a half, ending a short walk before the bridge.
    expect(after[2].activities[2].duration_minutes).toBe(90);
    // The observatory stands in its place on Christmas Day, to be swapped.
    expect(timed(after)[1]).toBe("10:00 Royal Observatory | 13:00 Christmas lunch | 15:00 Natural History Museum");
    // A sight nobody named is never cut: told nothing, the step leaves the V&A where it is.
    expect(moveShutStops(days, new Map(), shut)).toEqual({ days, moved: 0 });
    // Shutting at three, the observatory's slot leaves it under an hour: last of all, the observatory, which nobody asked
    // for, makes way, and the V&A goes in after lunch until its closing, an hour and twenty minutes, never past it.
    const shutsAtThree = (stop: { name?: string }) => (/victoria and albert/i.test(stop.name ?? "") ? { open: 600, close: 900 } : null);
    const cleared = moveShutStops(days, new Map(), shut, askedFor, shutsAtThree).days;
    expect(timed(cleared)[2]).toBe("09:30 Tower of London | 12:20 Lunch in Wapping | 13:40 Victoria and Albert Museum | 15:50 Tower Bridge | 18:00 Dinner at the Grapes");
    expect(cleared[2].activities[2].duration_minutes).toBe(80);
    // Shutting at a quarter past three, the visit is cut to end at its closing.
    const quarterPast = (stop: { name?: string }) => (/victoria and albert/i.test(stop.name ?? "") ? { open: 600, close: 915 } : null);
    const cut = moveShutStops(days, new Map(), shut, askedFor, quarterPast).days;
    expect(cut[2].activities[2]).toMatchObject({ name: "Victoria and Albert Museum", start_time: "14:00", duration_minutes: 75 });
  });

  it("starts a named sight at its opening when the only slot for it begins earlier, cut to fit", () => {
    // A real London plan: the Tower, asked for, is shut on the 24th; the 27th, a winter Sunday, holds the V&A (asked
    // for too) at ten to twelve after an observatory at half past nine. The Tower opens at ten on Sundays.
    const days = [
      { day_number: 1, date: "2026-12-24", activities: [stop("Tower of London", "landmark", "10:00", 180), stop("Lunch at Borough", "restaurant", "13:30", 60)] },
      {
        day_number: 2,
        date: "2026-12-27",
        activities: [
          stop("Royal Observatory", "museum", "09:30", 120),
          stop("Victoria and Albert Museum", "museum", "11:50", 85),
          stop("Lunch at the Grapes", "restaurant", "13:35", 75),
          stop("National Gallery", "museum", "15:30", 120),
          stop("Drinks at the Chandos", "bar", "18:30", 90),
        ],
      },
    ];
    const towerShut = shutDates([["Tower of London", ["2026-12-24"]], ["National Gallery", ["2026-12-24"]]]);
    // Ten on a Sunday, nine on a weekday, as its winter hours go: the day it goes to is the one that counts.
    const towerOpensAtTen = (stop: { name?: string }, date?: string) =>
      /tower of london/i.test(stop.name ?? "") ? { open: date === "2026-12-27" ? 600 : 540, close: 990, lastEntry: 960 } : null;
    const { days: after, moved } = moveShutStops(days, new Map(), towerShut, askedFor, towerOpensAtTen);
    expect(moved).toBe(1);
    expect(timed(after)[1]).toBe(
      "10:00 Tower of London | 11:50 Victoria and Albert Museum | 13:35 Lunch at the Grapes | 15:30 National Gallery | 18:30 Drinks at the Chandos"
    );
    // From its opening to a short walk before the V&A: an hour and a half, half its visit.
    expect(after[1].activities[0]).toMatchObject({ duration_minutes: 90, time_slot: "morning" });
    // The observatory takes the Tower's morning on the 24th.
    expect(timed(after)[0]).toBe("10:00 Royal Observatory | 13:30 Lunch at Borough");
  });

  it("waits for the opening when it moves to a day with room, keeping its own time otherwise", () => {
    // Christmas Day shut, the 27th free: the museum keeps its quarter to ten there unless its place opens later.
    const days = [
      { day_number: 1, date: "2026-12-25", activities: [stop("Victoria and Albert Museum", "museum", "09:45", 150)] },
      { day_number: 2, date: "2026-12-27", activities: [stop("Lunch in Soho", "restaurant", "13:00", 60)] },
    ];
    const vaShut = shutDates([["Victoria and Albert Museum", ["2026-12-25"]]]);
    const opensAtTen = (stop: { name?: string }, date?: string) =>
      /victoria and albert/i.test(stop.name ?? "") && date === "2026-12-27" ? { open: 600, close: 1065 } : null;
    const after = moveShutStops(days, new Map(), vaShut, undefined, opensAtTen).days;
    expect(timed(after)[1]).toBe("10:00 Victoria and Albert Museum | 13:00 Lunch in Soho");
    expect(after[1].activities[0]).toMatchObject({ time_slot: "morning", duration_minutes: 150 });
    // Hours not known: its own time.
    expect(timed(moveShutStops(days, new Map(), vaShut).days)[1]).toBe("09:45 Victoria and Albert Museum | 13:00 Lunch in Soho");
  });

  describe("a museum the plan had late in the day", () => {
    // Shut on Boxing Day, the V&A would go in on the 27th at its own twenty past three, for two and a half hours,
    // and push the Observatory from a quarter to five to ten past six, after it shuts.
    const vaOnBoxingDay = { day_number: 1, date: "2026-12-26", activities: [stop("Victoria and Albert Museum", "museum", "15:20", 150)] };
    const observatory = stop("Royal Observatory Greenwich", "museum", "16:45", 60);
    const vaShut = shutDates([["Victoria and Albert Museum", ["2026-12-26"]]]);
    const vaNamed = (s: { name?: string }) => /victoria and albert/i.test(s.name ?? "");
    // Lunch at half past one leaves the V&A no other slot on the 27th, whole or cut.
    const full27th = () => [
      vaOnBoxingDay,
      {
        day_number: 2,
        date: "2026-12-27",
        activities: [
          stop("Shakespeare's Globe", "attraction", "12:15", 60),
          stop("The Anchor Bankside", "restaurant", "13:30", 90),
          observatory,
          stop("The Grapes", "restaurant", "19:30", 120),
        ],
      },
    ];

    it("isn't pushed into the evening to make room: the closed sight stays for the swap", () => {
      expect(timed(moveShutStops(full27th(), new Map(), vaShut).days)).toEqual([
        "15:20 Victoria and Albert Museum",
        "12:15 Shakespeare's Globe | 13:30 The Anchor Bankside | 16:45 Royal Observatory Greenwich | 19:30 The Grapes",
      ]);
    });

    it("is pushed on, last of all, for a sight the traveller named", () => {
      expect(timed(moveShutStops(full27th(), new Map(), vaShut, vaNamed).days)).toEqual([
        "",
        "12:15 Shakespeare's Globe | 13:30 The Anchor Bankside | 15:20 Victoria and Albert Museum | 18:10 Royal Observatory Greenwich | 19:30 The Grapes",
      ]);
    });

    it("is the only stop pushed for it: a sight the plan has in the day still never goes past it", () => {
      // The Natural History Museum at four would start at ten past six, when it is shut, and dinner at half past five
      // leaves the V&A no slot to trade into, whole or cut. Last of all the museum, which nobody asked for, makes way:
      // the V&A goes in after lunch, cut to end a short walk before dinner, rather than be swapped away.
      const days = [
        vaOnBoxingDay,
        {
          day_number: 2,
          date: "2026-12-27",
          activities: [
            stop("Shakespeare's Globe", "attraction", "12:15", 60),
            stop("The Anchor Bankside", "restaurant", "13:30", 90),
            stop("Natural History Museum", "museum", "16:00", 90),
            stop("The Grapes", "restaurant", "17:30", 90),
          ],
        },
      ];
      const after = moveShutStops(days, new Map(), vaShut, vaNamed).days;
      expect(timed(after)).toEqual(["", "12:15 Shakespeare's Globe | 13:30 The Anchor Bankside | 15:20 Victoria and Albert Museum | 17:30 The Grapes"]);
      expect(after[1].activities[2].duration_minutes).toBe(110);
    });

    it("stays where it is when a trade gets the named sight in", () => {
      const morning27th = (globeShut: boolean) => ({
        days: [vaOnBoxingDay, { day_number: 2, date: "2026-12-27", activities: [stop("Shakespeare's Globe", "attraction", "10:00", 60), observatory] }],
        shut: globeShut ? shutDates([["Victoria and Albert Museum", ["2026-12-26"]], ["Shakespeare's Globe", ["2026-12-26"]]]) : vaShut,
      });
      // The Globe, open on Boxing Day, trades places with it.
      const open = morning27th(false);
      expect(timed(moveShutStops(open.days, new Map(), open.shut, vaNamed).days)).toEqual([
        "15:20 Shakespeare's Globe",
        "10:00 Victoria and Albert Museum | 16:45 Royal Observatory Greenwich",
      ]);
      // Shut then too, the Globe still gives its place to the sight they named, then finds room after it.
      const shut = morning27th(true);
      expect(timed(moveShutStops(shut.days, new Map(), shut.shut, vaNamed).days)).toEqual([
        "",
        "10:00 Victoria and Albert Museum | 15:20 Shakespeare's Globe | 16:45 Royal Observatory Greenwich",
      ]);
    });
  });

  it("starts the sight that leaves at its own opening too", () => {
    // The gallery, open on the 24th, takes the Tower's slot at nine; it opens at ten.
    const days = [
      { day_number: 1, date: "2026-12-24", activities: [stop("Tower of London", "landmark", "09:00", 150), stop("Lunch at Borough", "restaurant", "13:00", 60)] },
      { day_number: 2, date: "2026-12-27", activities: [stop("National Gallery", "museum", "10:00", 150), stop("Tate Modern", "museum", "14:00", 240)] },
    ];
    const towerShut = shutDates([["Tower of London", ["2026-12-24"]], ["Tate Modern", ["2026-12-24"]]]);
    // At ten on the day it goes to, at nine on its own day.
    const galleryAtTen = (stop: { name?: string }, date?: string) =>
      /national gallery/i.test(stop.name ?? "") ? { open: date === "2026-12-24" ? 600 : 540, close: 1080 } : null;
    const { days: after } = moveShutStops(days, new Map(), towerShut, undefined, galleryAtTen);
    expect(timed(after)).toEqual(["10:00 National Gallery | 13:00 Lunch at Borough", "10:00 Tower of London | 14:00 Tate Modern"]);
  });

  it("never trades a sight into a slot outside the hours its place keeps that day", () => {
    // The gallery, open on the 24th, could take the Tower's morning and give it the 14:30 slot: the Tower closes at 16:30
    // in winter, so that slot would run past it. With the Tower's hours known, no trade.
    const days = [
      { day_number: 1, date: "2026-12-24", activities: [stop("Tower of London", "landmark", "10:00", 150), stop("Lunch at Borough", "restaurant", "13:00", 60)] },
      { day_number: 2, date: "2026-12-27", activities: [stop("Tate Modern", "museum", "10:00", 240), stop("National Gallery", "museum", "14:30", 150)] },
    ];
    // The Tate is shut on the 24th too, so only the gallery's afternoon slot is on offer. The hours that count are those
    // of the day the Tower would go to, the 27th, not of the day it leaves.
    const towerShut = shutDates([["Tower of London", ["2026-12-24"]], ["Tate Modern", ["2026-12-24"]]]);
    const towerHours = (stop: { name?: string }, date?: string) =>
      /tower of london/i.test(stop.name ?? "") ? (date === "2026-12-27" ? { open: 540, close: 990, lastEntry: 960 } : { open: 540, close: 1080 }) : null;
    expect(moveShutStops(days, new Map(), towerShut, undefined, towerHours).moved).toBe(0);
    // Hours not known, it trades as before.
    expect(timed(moveShutStops(days, new Map(), towerShut).days)).toEqual(["10:00 National Gallery | 13:00 Lunch at Borough", "10:00 Tate Modern | 14:30 Tower of London"]);
    // Nor does the sight that leaves land outside its own: the gallery shutting at noon can't take the Tower's morning.
    const galleryNoon = (stop: { name?: string }) => (/national gallery/i.test(stop.name ?? "") ? { open: 600, close: 720 } : null);
    expect(moveShutStops(days, new Map(), towerShut, undefined, galleryNoon).moved).toBe(0);
  });

  it("gives a named sight its whole visit when a slot takes it, pushing what must move a little", () => {
    // The first London case: the V&A could be cut into the gallery's slot, but whole it only moves lunch on.
    const { days } = moveShutStops(london(), new Map(), overChristmas, askedFor);
    const va = days[2].activities.find((a) => a.name === "Victoria and Albert Museum");
    expect(va?.duration_minutes).toBe(150);
  });

  it("keeps a trade inside the hours the checked list knows, through the whole step", async () => {
    // London over Christmas with the real list: the Tower of London shut 24-26 December and closing at half past four
    // in winter, the V&A shut 24-26 December and closing at a quarter to six.
    // The model says the prison museum is shut on the 26th; the list decides the Tower.
    const ask = async () => ({ closings: new Map(), shutDates: shutDates([["Clink Prison Museum", ["2026-12-26"]]]), costUsd: 0 });
    const words = (async (days: unknown[]) => ({ days, costUsd: 0, reworded: 0 })) as never;
    const plan = {
      days: [
        { day_number: 1, date: "2026-12-26", activities: [stop("Tower of London", "landmark", "10:00", 90), stop("Lunch at Borough", "restaurant", "13:30", 60)] },
        {
          day_number: 2,
          date: "2026-12-27",
          // A booked pantomime keeps this day on its date: only the stops can move. It is too full for one more.
          activities: [
            stop("St Dunstan in the East", "attraction", "10:00", 60),
            stop("Lunch in Wapping", "restaurant", "11:20", 60),
            stop("Clink Prison Museum", "museum", "12:40", 150),
            stop("Postal Museum", "museum", "15:30", 60),
            stop("Christmas pantomime", "event", "19:00", 120),
          ],
        },
      ],
    };
    // The museum's afternoon slot would move nothing, but the Tower shuts at half past four on a winter Sunday: it
    // takes the ruined church garden's morning, and the stops after it start a little later.
    const result = await keepOffClosingDays(plan, "London", ask, words, undefined, undefined, askedFor);
    expect(timed(result.itinerary.days)).toEqual([
      "10:00 St Dunstan in the East | 13:30 Lunch at Borough",
      "10:00 Tower of London | 11:50 Lunch in Wapping | 13:10 Clink Prison Museum | 16:00 Postal Museum | 19:00 Christmas pantomime",
    ]);
  });

  it("is told what was asked for by name through the whole step, on one city and on several", async () => {
    const ask = async () => ({ closings: new Map(), shutDates: overChristmas, costUsd: 0 });
    const words = (async (days: unknown[]) => ({ days, costUsd: 0, reworded: 0 })) as never;
    // Through the whole step the list's hours count: the Tower shuts at half past four on a winter Sunday, so it takes
    // the gallery's morning, and the V&A the college's afternoon.
    const day27 = "10:00 Tower of London | 13:20 Lunch in Soho | 14:40 Victoria and Albert Museum | 19:30 A play at the Globe";
    const one = await keepOffClosingDays({ days: london() }, "London", ask, words, undefined, modelOnly, askedFor);
    expect(timed(one.itinerary.days)[2]).toBe(day27);
    expect(one.stopsMoved).toBe(2);
    const inOneCity = london().map((d) => ({ ...d, city: "London" }));
    const several = await keepOffClosingDaysByCity({ days: inOneCity }, "London", ask, words, undefined, modelOnly, askedFor);
    expect(timed(several.itinerary.days)[2]).toBe(day27);
    // Told nothing, the step moves nothing.
    expect((await keepOffClosingDays({ days: london() }, "London", ask, words, undefined, modelOnly)).stopsMoved).toBe(0);
    expect((await keepOffClosingDaysByCity({ days: inOneCity }, "London", ask, words, undefined, modelOnly)).stopsMoved).toBe(0);
  });

  it("leaves every day as it is when nothing was asked for by name: none of them deserves the day more", () => {
    const days = london();
    const { days: after, moved } = moveShutStops(days, new Map(), overChristmas);
    expect(moved).toBe(0);
    expect(after).toBe(days);
  });

  it("never takes the place of a sight that was asked for too", () => {
    const towerShut = shutDates([["Tower of London", ["2026-12-24", "2026-12-25"]]]);
    const days = [
      { day_number: 1, date: "2026-12-24", activities: [stop("Tower of London", "landmark", "10:00", 180), stop("Lunch at Borough", "restaurant", "13:30", 60)] },
      { day_number: 2, date: "2026-12-27", activities: [stop("National Gallery", "museum", "10:00", 240), stop("Old Royal Naval College", "landmark", "15:20", 60)] },
    ];
    // Not asked for, the gallery, open on the 24th, trades places with the Tower.
    const { days: traded, moved } = moveShutStops(days, new Map(), towerShut, (s) => /tower of london/i.test(s.name ?? ""));
    expect(moved).toBe(1);
    expect(timed(traded)).toEqual(["10:00 National Gallery | 14:20 Lunch at Borough", "10:00 Tower of London | 15:20 Old Royal Naval College"]);
    // Asked for as well, the gallery keeps its morning: the Tower takes the college's late slot, cut to end by six.
    const both = (s: { name?: string }) => /tower of london|national gallery/i.test(s.name ?? "");
    const cut = moveShutStops(days, new Map(), towerShut, both).days;
    expect(timed(cut)[1]).toBe("10:00 National Gallery | 15:20 Tower of London");
    expect(cut[1].activities[1].duration_minutes).toBe(160);
    // With the Tower's winter hours known (shut at half past four), that slot can't hold it, nor can a trade: last of all
    // the college, which nobody asked for, makes way, and the Tower goes in after the gallery until its closing.
    const towerHours = (stop: { name?: string }) => (/tower of london/i.test(stop.name ?? "") ? { open: 540, close: 990, lastEntry: 960 } : null);
    const cleared = moveShutStops(days, new Map(), towerShut, both, towerHours).days;
    expect(timed(cleared)[1]).toBe("10:00 National Gallery | 14:20 Tower of London");
    expect(cleared[1].activities[1].duration_minutes).toBe(130);
  });

  it("never moves a dated event to make room", () => {
    const days = rome();
    days[0].activities = [stop("Christmas concert", "event", "10:30", 90)];
    days[2].activities = [stop("Borghese Gallery", "museum", "10:00", 120), stop("Opera", "event", "12:00", 150)];
    const { days: after, moved } = moveShutStops(days, new Map(), capitolineShut);
    expect(moved).toBe(0);
    expect(after).toBe(days);
  });

  it("stays when it is shut on every day of the trip, and moves on a weekly closing too", () => {
    const allShut = shutDates([["Capitoline Museums", ["2026-12-24", "2026-12-25", "2026-12-26"]]]);
    const days = rome();
    expect(moveShutStops(days, new Map(), allShut)).toEqual({ days, moved: 0 });
    // Friday 25 December: shut every Friday.
    expect(moveShutStops(rome(), closings([["Capitoline Museums", ["Friday"]]]), new Map()).moved).toBe(1);
  });

  it("is reported by the plan check, with nothing left shut", async () => {
    // Every day has a sight shut on Christmas Day, so no order of the days avoids one.
    const plan = { days: rome() };
    const allOn25 = shutDates([
      ["Capitoline Museums", ["2026-12-25"]],
      ["Colosseum", ["2026-12-25"]],
      ["Borghese Gallery", ["2026-12-25"]],
    ]);
    const ask = vi.fn(async () => ({ closings: new Map(), shutDates: allOn25, costUsd: 0 }));
    const result = await keepOffClosingDays(plan, "Rome", ask, undefined, undefined, modelOnly);
    expect(result).toMatchObject({ shutBefore: 1, shutAfter: 0, stopsMoved: 1 });
    expect(timed(result.itinerary.days)[1]).toBe("13:00 Pizzeria Remo");
  });
  it("gives a sight they named the room the stops nobody asked for take, when nothing else gets it in", () => {
    // Read live: the Tower shut 24 to 26 December and the 27th the only day it opens, holding the V&A (named too) at the
    // Tower's own hour; the afternoon runs past the Tower's winter closing unless the bookshop and the Natural History
    // Museum, which nobody asked for, make way. The meals and the V&A stay.
    const days = [
      { day_number: 1, date: "2026-12-26", activities: [stop("Tower of London", "landmark", "10:00", 180), stop("Borough Market lunch", "restaurant", "13:30", 60)] },
      {
        day_number: 2,
        date: "2026-12-27",
        activities: [
          stop("Peggy Porschen Cakes", "cafe", "08:30", 60),
          stop("Victoria and Albert Museum", "museum", "10:00", 180),
          stop("Daunt Books", "shopping", "13:30", 90),
          stop("Natural History Museum", "museum", "15:30", 120),
          stop("Dishoom Kensington", "restaurant", "18:30", 120),
        ],
      },
    ];
    const holidays = ["2026-12-24", "2026-12-25", "2026-12-26"];
    const shut = shutDates([["Tower of London", holidays], ["Victoria and Albert Museum", holidays], ["Natural History Museum", holidays]]);
    const named = (s: { name?: string }) => /tower of london|victoria and albert/i.test(s.name ?? "");
    const towerHours = (s: { name?: string }) => (/tower of london/i.test(s.name ?? "") ? { open: 540, close: 990 } : null);
    const { days: after, moved } = moveShutStops(days, new Map(), shut, named, towerHours);
    expect(moved).toBe(1);
    expect(timed(after)).toEqual([
      "13:30 Borough Market lunch",
      "08:30 Peggy Porschen Cakes | 10:00 Victoria and Albert Museum | 13:20 Tower of London | 18:30 Dishoom Kensington",
    ]);
    expect((after[1].activities[2] as Timed).duration_minutes).toBe(180);
    // Not named, nothing makes way for it: it stays for the swap.
    expect(moveShutStops(days, new Map(), shut, undefined, towerHours).moved).toBe(0);
    // A day with no room even then (a dated event all afternoon): it stays.
    const busy = structuredClone(days);
    busy[1].activities[2] = stop("Christmas concert", "event", "13:30", 240);
    expect(moveShutStops(busy, new Map(), shut, named, towerHours).moved).toBe(0);
    // Nor does a meal ever make way: afternoon tea at 14:30 leaves too little room before it and after it.
    const tea = structuredClone(days);
    tea[1].activities[3] = stop("Afternoon tea at Fortnum's", "restaurant", "14:30", 90);
    expect(moveShutStops(tea, new Map(), shut, named, towerHours).moved).toBe(0);
  });

  it("cuts the visit to the gap it makes, never under an hour or half of it, and keeps what is out of its way", () => {
    // The day the Tower is shut, and the 27th as read live, with a walk in Hyde Park late in the afternoon.
    const days = [
      { day_number: 1, date: "2026-12-26", activities: [stop("Tower of London", "landmark", "10:00", 180)] },
      {
        day_number: 2,
        date: "2026-12-27",
        activities: [
          stop("Peggy Porschen Cakes", "cafe", "08:30", 60),
          stop("Victoria and Albert Museum", "museum", "10:00", 180),
          stop("Daunt Books", "shopping", "13:30", 90),
          stop("Natural History Museum", "museum", "15:30", 120),
          stop("Hyde Park", "park", "16:45", 60),
          stop("Dishoom Kensington", "restaurant", "18:30", 120),
        ],
      },
    ];
    const holidays = ["2026-12-24", "2026-12-25", "2026-12-26"];
    const shut = shutDates([["Tower of London", holidays], ["Natural History Museum", holidays]]);
    const named = (s: { name?: string }) => /tower of london|victoria and albert/i.test(s.name ?? "");
    // Shut at half past three: from 13:20, 130 minutes of the 180. The park, out of its way, stays.
    const halfPastThree = (s: { name?: string }) => (/tower of london/i.test(s.name ?? "") ? { open: 540, close: 930 } : null);
    const { days: after } = moveShutStops(days, new Map(), shut, named, halfPastThree);
    expect(timed(after)[1]).toBe("08:30 Peggy Porschen Cakes | 10:00 Victoria and Albert Museum | 13:20 Tower of London | 16:45 Hyde Park | 18:30 Dishoom Kensington");
    expect((after[1].activities[2] as Timed).duration_minutes).toBe(130);
    // Shut at twenty to three, 80 minutes would be left: an hour, but under half the visit, so it stays.
    const twentyToThree = (s: { name?: string }) => (/tower of london/i.test(s.name ?? "") ? { open: 540, close: 880 } : null);
    expect(moveShutStops(days, new Map(), shut, named, twentyToThree).moved).toBe(0);
  });
});

describe("a stop shut for the season", () => {
  type Timed = { name: string; type: string; start_time: string; duration_minutes: number };
  const stop = (name: string, type: string, start_time: string, duration_minutes: number): Timed => ({ name, type, start_time, duration_minutes });
  // Kashmir, 17 and 18 December 2026: the pass is shut by snow all winter.
  const kashmir = () => [
    { day_number: 1, date: "2026-12-17", activities: [stop("Thajiwas Glacier", "attraction", "09:30", 150), stop("Sonamarg Café", "restaurant", "12:30", 60)] },
    { day_number: 2, date: "2026-12-18", activities: [stop("Zoji La Pass", "attraction", "09:30", 120), stop("Baltal Restaurant", "restaurant", "12:00", 60)] },
  ];
  const openEveryDay = async () => ({ closings: new Map(), shutDates: new Map(), costUsd: 0.0004 });
  const passShut = async (_destination: string, places: string[], _dates: string[]) => ({
    shut: new Set(places.filter((place) => /zoji la/i.test(place)).map((place) => place.toLowerCase())),
    costUsd: 0.0001,
  });

  it("is shut on every date of the trip, swapped, and counted apart from the closing days", async () => {
    const swap = vi.fn(async (days: WordDay[], _stuck: StuckStop[]) => ({
      days: days.map((d, i) => (i === 1 ? { ...d, activities: [{ name: "Sonamarg Snow Point", type: "nature" }, ...(d.activities ?? []).slice(1)] } : d)),
      swapped: 1,
      costUsd: 0.0003,
    }));
    const result = await keepOffClosingDays({ days: kashmir() }, "Kashmir, India", openEveryDay, undefined, swap, undefined, undefined, passShut);
    expect(swap.mock.calls[0][1]).toEqual([{ day: 2, date: "2026-12-18", name: "Zoji La Pass", start_time: "09:30", duration_minutes: 120 }]);
    expect(result).toMatchObject({ shutBefore: 0, seasonal: 1, shutAfter: 0, swapped: 1, stopsMoved: 0 });
    expect(result.costUsd).toBeCloseTo(0.0008, 10);
  });

  it("asks about the trip's places and dates, its meals left out", async () => {
    const askSeason = vi.fn(passShut);
    await keepOffClosingDays({ days: kashmir() }, "Kashmir, India", openEveryDay, undefined, undefined, undefined, undefined, askSeason);
    expect(askSeason).toHaveBeenCalledWith("Kashmir, India", ["Thajiwas Glacier", "Zoji La Pass"], ["2026-12-17", "2026-12-18"]);
  });

  it("is never swapped when they named it: it stays, named in the log", async () => {
    const swap = vi.fn(async (days: WordDay[], _stuck: StuckStop[]) => ({ days, swapped: 0, costUsd: 0 }));
    const named = (s: { name?: string }) => /zoji la/i.test(s.name ?? "");
    const result = await keepOffClosingDays({ days: kashmir() }, "Kashmir, India", openEveryDay, undefined, swap, undefined, named, passShut);
    expect(swap).not.toHaveBeenCalled();
    expect(result).toMatchObject({ seasonal: 1, shutAfter: 1, swapped: 0 });
    expect(result.leftShut).toEqual(["Zoji La Pass (2026-12-18)"]);
  });

  it("keeps a Christmas market on its December weekend, whatever the questions say", async () => {
    // Vienna, Saturday 5 and Sunday 6 December 2026: the markets are open every day of their season.
    const vienna = () => [
      { day_number: 1, date: "2026-12-05", activities: [stop("Albertina", "museum", "10:00", 120), stop("Wiener Christkindlmarkt", "market", "17:00", 120)] },
      { day_number: 2, date: "2026-12-06", activities: [stop("Mercatini natalizi", "market", "16:00", 120), stop("Belvedere", "museum", "10:00", 120)] },
    ];
    const marketsShut = async () => ({
      closings: new Map([["mercatini natalizi", ["Sunday" as const]]]),
      shutDates: new Map([["wiener christkindlmarkt", ["2026-12-05"]]]),
      costUsd: 0.0004,
    });
    const marketsOutOfSeason = async (_destination: string, places: string[]) => ({
      shut: new Set(places.filter((place) => /christkindl|natalizi/i.test(place)).map((place) => place.toLowerCase())),
      costUsd: 0.0001,
    });
    const swap = vi.fn(async (days: WordDay[], _stuck: StuckStop[]) => ({ days, swapped: 0, costUsd: 0 }));
    const result = await keepOffClosingDays({ days: vienna() }, "Vienna, Austria", marketsShut, undefined, swap, undefined, undefined, marketsOutOfSeason);
    expect(swap).not.toHaveBeenCalled();
    expect(result).toMatchObject({ shutBefore: 0, seasonal: 0, shutAfter: 0, stopsMoved: 0, swapped: 0 });
    expect(result.itinerary.days.map((d) => d.activities.map((a) => a.name))).toEqual(vienna().map((d) => d.activities.map((a) => a.name)));
    const byCity = await keepOffClosingDaysByCity({ days: vienna() }, "Vienna, Austria", marketsShut, undefined, () => swap, undefined, undefined, marketsOutOfSeason);
    expect(byCity).toMatchObject({ shutBefore: 0, seasonal: 0, shutAfter: 0 });
  });

  it("stays where it is without a swap, named in the log", async () => {
    const result = await keepOffClosingDays({ days: kashmir() }, "Kashmir, India", openEveryDay, undefined, undefined, undefined, undefined, passShut);
    expect(result).toMatchObject({ shutBefore: 0, seasonal: 1, shutAfter: 1 });
    expect(result.leftShut).toEqual(["Zoji La Pass (2026-12-18)"]);
  });

  it("is asked about once on a trip through several cities, and swapped in its own city", async () => {
    const askSeason = vi.fn(passShut);
    const days = kashmir().map((d, i) => ({ ...d, city: i === 0 ? "Sonamarg" : "Baltal" }));
    const swap = vi.fn(async (cityDays: WordDay[], _stuck: StuckStop[]) => ({
      days: cityDays.map((d) => ({ ...d, activities: [{ name: "Sonamarg Snow Point", type: "nature" }, ...(d.activities ?? []).slice(1)] })),
      swapped: 1,
      costUsd: 0.0003,
    }));
    const swapIn = vi.fn((_city: string) => swap);
    const result = await keepOffClosingDaysByCity({ days }, "Kashmir, India", openEveryDay, undefined, swapIn, undefined, undefined, askSeason);
    expect(askSeason).toHaveBeenCalledTimes(1);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(swap.mock.calls[0][1]).toEqual([{ day: 2, date: "2026-12-18", name: "Zoji La Pass", start_time: "09:30", duration_minutes: 120 }]);
    expect(result).toMatchObject({ shutBefore: 0, seasonal: 1, shutAfter: 0, swapped: 1 });
    expect(result.costUsd).toBeCloseTo(0.0008, 10);
  });
});

describe("a stop shut on every date it could go to", () => {
  type Timed = { name: string; type: string; start_time: string; duration_minutes: number };
  const stop = (name: string, type: string, start_time: string, duration_minutes: number): Timed => ({ name, type, start_time, duration_minutes });
  // Wednesday 29 December 2027 to Saturday 1 January 2028 in Tokyo.
  const tokyo = () => [
    { day_number: 1, date: "2027-12-29", activities: [stop("Tokyo National Museum", "museum", "09:30", 150), stop("Ueno Seiyoken", "restaurant", "12:30", 90)] },
    { day_number: 2, date: "2027-12-30", activities: [stop("teamLab Planets", "attraction", "10:00", 150)] },
    { day_number: 3, date: "2027-12-31", activities: [stop("Yoyogi Park", "nature", "14:15", 120)] },
    { day_number: 4, date: "2028-01-01", activities: [stop("Meiji Jingu", "landmark", "08:30", 120)] },
  ];
  const newYear = shutDates([["Tokyo National Museum", ["2027-12-29", "2027-12-30", "2027-12-31", "2028-01-01"]]]);
  const ask = async () => ({ closings: new Map(), shutDates: newYear, costUsd: 0.0004 });

  it("is found where it is, with its day, date and time", () => {
    expect(stopsStillShut(tokyo(), new Map(), newYear)).toEqual([
      { day: 1, date: "2027-12-29", name: "Tokyo National Museum", start_time: "09:30", duration_minutes: 150 },
    ]);
    expect(stopsStillShut(tokyo(), closings([["Meiji Jingu", ["Saturday"]]]), new Map())).toEqual([
      { day: 4, date: "2028-01-01", name: "Meiji Jingu", start_time: "08:30", duration_minutes: 120 },
    ]);
    expect(stopsStillShut(tokyo(), new Map(), new Map())).toEqual([]);
  });

  it("is handed to the swap, which the plan check then reports", async () => {
    const swap = vi.fn(async (days: WordDay[], _stuck: StuckStop[]) => ({
      days: days.map((d, i) => (i === 0 ? { ...d, activities: [{ name: "Mori Art Museum", type: "museum" }, ...(d.activities ?? []).slice(1)] } : d)),
      swapped: 1,
      costUsd: 0.0003,
    }));
    const result = await keepOffClosingDays({ days: tokyo() }, "Tokyo", ask, undefined, swap);
    expect(swap).toHaveBeenCalledTimes(1);
    expect(swap.mock.calls[0][1]).toEqual([{ day: 1, date: "2027-12-29", name: "Tokyo National Museum", start_time: "09:30", duration_minutes: 150 }]);
    expect(names(result.itinerary.days as Array<{ activities: Array<{ name: string }> }>)[0]).toBe("Mori Art Museum+Ueno Seiyoken");
    expect(result).toMatchObject({ shutBefore: 1, shutAfter: 0, stopsMoved: 0, swapped: 1 });
    expect(result.costUsd).toBeCloseTo(0.0007, 10);
  });

  it("is not swapped without a swap, or when nothing is stuck", async () => {
    const without = await keepOffClosingDays({ days: tokyo() }, "Tokyo", ask);
    expect(without).toMatchObject({ shutAfter: 1, swapped: 0 });
    // The one left shut, by name and date, for the log.
    expect(without.leftShut).toEqual(["Tokyo National Museum (2027-12-29)"]);
    const swap = vi.fn();
    const open = await keepOffClosingDays({ days: tokyo() }, "Tokyo", async () => ({ closings: new Map(), shutDates: new Map(), costUsd: 0 }), undefined, swap);
    expect(swap).not.toHaveBeenCalled();
    expect(open.swapped).toBe(0);
    expect(open.leftShut).toEqual([]);
  });

  it("says why a stop still shut stayed: a sight they named, or what the swap found for it", async () => {
    const none = { unoffered: 0, offersShut: 0, offersHeld: 0 };
    const nothingOpen = vi.fn(async (days: WordDay[], _stuck: StuckStop[]) => ({ days, swapped: 0, costUsd: 0, missed: { ...none, offersShut: 1 } }));
    // Named, the museum is never handed to the swap: it keeps its day.
    const named = (stop: { name?: string }) => stop.name === "Tokyo National Museum";
    const kept = await keepOffClosingDays({ days: tokyo() }, "Tokyo", ask, undefined, nothingOpen, undefined, named);
    expect(nothingOpen).not.toHaveBeenCalled();
    expect(kept).toMatchObject({ leftShut: ["Tokyo National Museum (2027-12-29)"], namedLeft: 1, missed: none });
    // Not named, it is handed to the swap, which says why it stayed.
    const left = await keepOffClosingDays({ days: tokyo() }, "Tokyo", ask, undefined, nothingOpen);
    expect(left).toMatchObject({ leftShut: ["Tokyo National Museum (2027-12-29)"], namedLeft: 0, missed: { ...none, offersShut: 1 } });
  });
});

describe("whyLeft", () => {
  it("gives the log why the stops still shut stayed, when some did", () => {
    const missed = { unoffered: 1, offersShut: 0, offersHeld: 2 };
    const leftShut = ["A (2027-12-29)", "B (2027-12-29)", "C (2027-12-30)", "D (2027-12-30)"];
    expect(whyLeft({ leftShut, namedLeft: 1, missed })).toEqual({ why_left: { named: 1, unoffered: 1, offers_shut: 0, offers_held: 2 } });
    expect(whyLeft({ leftShut: [], namedLeft: 0, missed: { unoffered: 0, offersShut: 0, offersHeld: 0 } })).toEqual({});
  });
});

describe("the places asked about", () => {
  it("are the plan's sights and markets, each once, not its meals", () => {
    const days = seville();
    days[2].activities.push({ name: "Real Alcázar ", type: "attraction" }, { name: "El Rinconcillo", type: "restaurant" });
    expect(placesToAsk(days)).toEqual(["Real Alcázar", "Plaza de España", "Museo de Bellas Artes"]);
  });

  // A botanical garden shut on Christmas Day and a department store shut on New Year's Day stayed on those days:
  // gardens and shops were never asked about. A beach, a hike or a viewpoint walk is open whatever the date.
  it("are its parks, gardens and shops too, not its nature stops", () => {
    const days = [
      {
        day_number: 1,
        date: "2026-12-25",
        activities: [
          { name: "Royal Botanic Garden", type: "park" },
          { name: "Grand Department Store", type: "shopping" },
          { name: "Cliff Path Walk", type: "nature" },
          { name: "Old Town Beach", type: "beach" },
        ],
      },
    ];
    expect(placesToAsk(days)).toEqual(["Royal Botanic Garden", "Grand Department Store"]);
  });

  // A botanical garden typed as a nature stop stayed on Christmas Day: the name says it has gates and holidays.
  it("are a garden, zoo or aquarium typed as a nature stop, by its name in any language", () => {
    const stops = [
      "Jardín Botánico Municipal",
      "City Zoo",
      "Zoológico del Valle",
      "Harbour Aquarium",
      "Acquario Civico",
      "Schlossgarten",
      "Orto Botanico",
      "Hillside Arboretum",
      "Rose Gardens",
      "Palace Gyoen",
      "Jardins du Musée",
      "Glasshouse Conservatory",
      "Hortus Medicus",
      "Giardino Pubblico",
      "Jardim da Cidade",
      // Open whatever the date, or a garden only inside another word.
      "Cliff Path Walk",
      "Waterfall Trail",
      "Zoom Point Lookout",
      "Gardena Valley Hike",
    ];
    // A café, a station or a hotel named after a garden or a zoo is not one.
    const named = [
      { name: "Garden Terrace Café", type: "cafe" },
      { name: "Zoo Station", type: "transport" },
      { name: "Hotel Jardín", type: "accommodation" },
    ];
    const days = [{ day_number: 1, date: "2026-12-25", activities: [...stops.map((name) => ({ name, type: "nature" })), ...named] }];
    expect(placesToAsk(days)).toEqual(stops.slice(0, 15));
  });
});

describe("the question", () => {
  it("reads each place's closing days by its number, weekdays only", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async () => ({
      response: {
        text: () =>
          JSON.stringify({
            places: [
              { n: 1, closed: ["Monday"] },
              { n: 2, closed: [] },
              { n: 3, closed: ["Sunday", "Someday"] },
              { n: 9, closed: ["Tuesday"] },
            ],
          }),
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40 },
      },
    });
    const { closings: found, costUsd } = await askClosingDays("Seville", ["Museo de Bellas Artes", "Plaza de España", "Mercado de Triana"]);
    expect([...found]).toEqual([
      ["museo de bellas artes", ["Monday"]],
      ["mercado de triana", ["Sunday"]],
    ]);
    expect(costUsd).toBeGreaterThan(0);
    expect(generateContent.mock.calls[0][0]).toContain("1. Museo de Bellas Artes\n2. Plaza de España\n3. Mercado de Triana");
    expect(generateContent.mock.calls[0][0]).not.toContain("shutOn");
    expect(JSON.stringify(modelConfig?.generationConfig?.responseSchema)).not.toContain("shutOn");
  });

  it("asks about the holiday dates, by date, weekday and holiday, and keeps only the dates it asked about", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async () => ({
      response: {
        text: () =>
          JSON.stringify({
            places: [
              { n: 1, closed: ["Tuesday"], shutOn: ["2026-12-25", "2026-12-31"] },
              { n: 2, closed: [], shutOn: [] },
              { n: 3, closed: [], shutOn: ["2026-12-26"] },
            ],
          }),
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40 },
      },
    });
    const dates = ["2026-12-25", "2026-12-26"];
    const found = await askClosingDays("Paris", ["Louvre Museum", "Eiffel Tower", "Musée d'Orsay"], dates);
    expect([...found.closings]).toEqual([["louvre museum", ["Tuesday"]]]);
    expect([...found.shutDates]).toEqual([
      ["louvre museum", ["2026-12-25"]],
      ["musée d'orsay", ["2026-12-26"]],
    ]);
    expect(generateContent.mock.calls[0][0]).toContain("2026-12-25 (Friday, Christmas Day), 2026-12-26 (Saturday, St Stephen's Day)");
    const schema = JSON.stringify(modelConfig?.generationConfig?.responseSchema);
    expect(schema).toContain('"shutOn"');
    expect(schema).toContain('"enum":["2026-12-25","2026-12-26"]');
  });

  it("names each holiday it asks about, and only the days that are one", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async () => ({
      response: { text: () => JSON.stringify({ places: [] }), usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 4 } },
    });
    const dates = ["2026-11-26", "2026-12-24", "2026-12-28", "2026-12-31", "2027-01-01", "2027-01-06", "2027-03-28", "2027-05-01", "2027-05-02"];
    await askClosingDays("Athens", ["Acropolis Museum"], dates);
    expect(generateContent.mock.calls[0][0]).toContain(
      [
        "2026-11-26 (Thursday, Thanksgiving Day in the United States)",
        "2026-12-24 (Thursday, Christmas Eve)",
        "2026-12-28 (Monday)",
        "2026-12-31 (Thursday, New Year's Eve)",
        "2027-01-01 (Friday, New Year's Day)",
        "2027-01-06 (Wednesday, Epiphany)",
        "2027-03-28 (Sunday, Easter Sunday)",
        "2027-05-01 (Saturday, May Day)",
        "2027-05-02 (Sunday, Orthodox Easter Sunday)",
      ].join(", ")
    );
  });

  it("is not asked without a key, and a failed one changes nothing", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect((await askClosingDays("Seville", ["Museo de Bellas Artes"])).closings.size).toBe(0);
    expect(generateContent).not.toHaveBeenCalled();

    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async () => {
      throw new Error("503");
    };
    expect(await askClosingDays("Seville", ["Museo de Bellas Artes"], ["2026-12-25"])).toEqual({
      closings: new Map(),
      shutDates: new Map(),
      costUsd: 0,
    });
  });

  // Asked a whole plan's places in one question, the stronger model answered too slowly for the plan to wait.
  const paris = ["Louvre Museum", "Musée d'Orsay", "Sainte-Chapelle", "Musée Rodin", "Musée de l'Orangerie", "Centre Pompidou", "Petit Palais"];
  const usage = { promptTokenCount: 100, candidatesTokenCount: 40 };
  const answered = (places: unknown[]) => ({ response: { text: () => JSON.stringify({ places }), usageMetadata: usage } });

  it("asks about dates on the stronger model, five places to a question, each answer read by its own question's numbers", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    // The second question holds two places: its 1 is the Centre Pompidou, and a 3 there is no place at all.
    answer = async (question) =>
      question.includes("Centre Pompidou")
        ? answered([
            { n: 1, closed: ["Tuesday"], shutOn: ["2026-12-25"] },
            { n: 3, closed: ["Monday"], shutOn: ["2026-12-25"] },
          ])
        : answered([
            { n: 1, closed: ["Tuesday"], shutOn: ["2026-12-25"] },
            { n: 5, closed: ["Monday"], shutOn: [] },
          ]);
    const found = await askClosingDays("Paris", paris, ["2026-12-25", "2027-01-01"]);
    expect(modelConfig?.model).toBe("gemini-3.6-flash");
    const questions = generateContent.mock.calls.map(([question]) => question);
    expect(questions).toHaveLength(2);
    expect(questions[0]).toContain("1. Louvre Museum\n2. Musée d'Orsay\n3. Sainte-Chapelle\n4. Musée Rodin\n5. Musée de l'Orangerie");
    expect(questions[0]).not.toContain("Centre Pompidou");
    expect(questions[1]).toContain("1. Centre Pompidou\n2. Petit Palais");
    expect(questions[1]).not.toContain("Louvre");
    expect([...found.closings]).toEqual([
      ["louvre museum", ["Tuesday"]],
      ["musée de l'orangerie", ["Monday"]],
      ["centre pompidou", ["Tuesday"]],
    ]);
    expect([...found.shutDates]).toEqual([
      ["louvre museum", ["2026-12-25"]],
      ["centre pompidou", ["2026-12-25"]],
    ]);
    // Both questions' cost.
    expect(found.costUsd).toBeCloseTo(2 * geminiCostUsd("gemini-3.6-flash", usage), 12);
  });

  it("leaves only a failed question's own places unchecked", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async (question) => {
      if (question.includes("Centre Pompidou")) throw new Error("503");
      return answered([{ n: 1, closed: [], shutOn: ["2026-12-25"] }]);
    };
    const found = await askClosingDays("Paris", paris, ["2026-12-25"]);
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect([...found.shutDates]).toEqual([["louvre museum", ["2026-12-25"]]]);
    expect(found.costUsd).toBeCloseTo(geminiCostUsd("gemini-3.6-flash", usage), 12);
  });

  it("waits longer for a question with dates, the stronger model's, than for one without", async () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
      // Six seconds: past the limit of a question without dates, inside that of one with them.
      answer = () =>
        new Promise((resolve) => setTimeout(() => resolve(answered([{ n: 1, closed: ["Monday"], shutOn: ["2026-12-25"] }])), 6000));
      const dated = askClosingDays("Paris", ["Louvre Museum"], ["2026-12-25"]);
      const undated = askClosingDays("Paris", ["Louvre Museum"]);
      await vi.advanceTimersByTimeAsync(6000);
      expect([...(await dated).shutDates]).toEqual([["louvre museum", ["2026-12-25"]]]);
      expect((await undated).closings.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads past an entry of an answer that is not a place", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async () => answered([null, 7, { n: 1, closed: ["Monday"] }]);
    expect([...(await askClosingDays("Seville", ["Museo de Bellas Artes"])).closings]).toEqual([["museo de bellas artes", ["Monday"]]]);
  });

  it("asks a question without dates as before: all its places at once, on the plans' model", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    answer = async () => answered([{ n: 7, closed: ["Monday"] }]);
    const found = await askClosingDays("Paris", paris);
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(modelConfig?.model).toBe("gemini-3.5-flash-lite");
    expect([...found.closings]).toEqual([["petit palais", ["Monday"]]]);
  });
});

describe("a plan kept off its closing days", () => {
  it("comes back reordered, with what was asked and found", async () => {
    const plan = { destination: { name: "Seville" }, days: seville() };
    const ask = vi.fn(async () => ({
      closings: closings([["Museo de Bellas Artes", ["Monday"]]]),
      shutDates: new Map(),
      costUsd: 0.0004,
    }));
    const result = await keepOffClosingDays(plan, "Seville", ask);
    expect(ask).toHaveBeenCalledWith("Seville", ["Real Alcázar", "Plaza de España", "Museo de Bellas Artes"], []);
    expect(names(result.itinerary.days)[1]).toBe("Museo de Bellas Artes");
    expect(result).toMatchObject({ costUsd: 0.0004, asked: 3, holidays: 0, shutBefore: 1, shutAfter: 0 });
    expect(result.itinerary.destination).toBe(plan.destination);
  });

  it("is the same plan when nothing is shut", async () => {
    const plan = { days: seville() };
    const result = await keepOffClosingDays(plan, "Seville", async () => ({ closings: new Map(), shutDates: new Map(), costUsd: 0 }));
    expect(result.itinerary).toBe(plan);
  });

  it("asks about its holiday dates and keeps its places off them", async () => {
    // Thursday 24 to Sunday 27 December 2026, the Louvre on Christmas Day.
    const plan = {
      days: [
        day(1, "2026-12-24", [["Sainte-Chapelle", "landmark"]]),
        day(2, "2026-12-25", [["Louvre Museum", "museum"]]),
        day(3, "2026-12-26", [["Musée d'Orsay", "museum"]]),
        day(4, "2026-12-27", [["Montmartre", "landmark"]]),
      ],
    };
    const ask = vi.fn(async () => ({ closings: new Map(), shutDates: shutDates([["Louvre Museum", ["2026-12-25"]]]), costUsd: 0 }));
    const result = await keepOffClosingDays(plan, "Paris", ask, undefined, undefined, modelOnly);
    expect(ask).toHaveBeenCalledWith(
      "Paris",
      ["Sainte-Chapelle", "Louvre Museum", "Musée d'Orsay", "Montmartre"],
      ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]
    );
    expect(names(result.itinerary.days)[1]).toBe("Musée d'Orsay");
    // The model's word alone: nothing the checked list stands behind.
    // Four holiday dates: the log tells this plan from the rest by them.
    expect(result).toMatchObject({ holidays: 4, shutBefore: 1, shutListed: 0, shutAfter: 0 });
  });

  it("hands the days it moved to be re-worded, with the dates they were written for", async () => {
    const plan = {
      days: [
        day(1, "2026-12-24", [["Sainte-Chapelle", "landmark"]]),
        day(2, "2026-12-25", [["Louvre Museum", "museum"]]),
        day(3, "2026-12-26", [["Musée d'Orsay", "museum"]]),
        day(4, "2026-12-27", [["Montmartre", "landmark"]]),
      ],
    };
    const ask = vi.fn(async () => ({ closings: new Map(), shutDates: shutDates([["Louvre Museum", ["2026-12-25"]]]), costUsd: 0.0004 }));
    const reword = vi.fn(async <T extends WordDay>(days: T[], _moves: Move[], _destination: string) => ({
      days: days.map((d) => ({ ...d, theme: `${d.theme} again` }) as T),
      costUsd: 0.0002,
      reworded: 1,
    }));
    // A mock of a generic function is not assignable to it as typed: the cast is for the type checker only.
    const result = await keepOffClosingDays(plan, "Paris", ask, reword as unknown as NonNullable<Parameters<typeof keepOffClosingDays>[3]>, undefined, modelOnly);
    expect(reword).toHaveBeenCalledTimes(1);
    expect(reword.mock.calls[0][1]).toEqual([
      { slot: 1, from: "2026-12-26" },
      { slot: 2, from: "2026-12-25" },
    ]);
    expect(reword.mock.calls[0][2]).toBe("Paris");
    expect(names(reword.mock.calls[0][0] as typeof plan.days)).toEqual(["Sainte-Chapelle", "Musée d'Orsay", "Louvre Museum", "Montmartre"]);
    expect(result.itinerary.days.map((d) => d.theme)).toEqual(["theme 1 again", "theme 3 again", "theme 2 again", "theme 4 again"]);
    expect(result.costUsd).toBeCloseTo(0.0006, 10);
    expect(result).toMatchObject({ reworded: 1, shutBefore: 1, shutAfter: 0 });
  });

  it("asks for no re-wording when no day moves", async () => {
    const reword = vi.fn();
    const plan = { days: seville() };
    const result = await keepOffClosingDays(plan, "Seville", async () => ({ closings: new Map(), shutDates: new Map(), costUsd: 0 }), reword);
    expect(reword).not.toHaveBeenCalled();
    expect(result.itinerary).toBe(plan);
    expect(result.reworded).toBe(0);
  });
});

// Trips through several cities skipped the step, since their days follow the route, so their sights could stay on
// days they shut. Each city's own days are settled now, the route kept.
describe("the day they arrive or leave, when they said when", () => {
  type Timed = { name: string; type: string; start_time: string; duration_minutes: number };
  const at = (name: string, type: string, start_time: string, duration_minutes: number): Timed => ({ name, type, start_time, duration_minutes });
  const timed = (days: Array<{ activities?: Array<{ name?: string; start_time?: string }> }>) =>
    days.map((d) => (d.activities ?? []).map((a) => `${a.start_time} ${a.name}`).join(" | "));
  const leaves = (when: "morning" | "afternoon" | "evening", date: string) => ({ departure: { when, date } });
  const arrives = (when: "morning" | "afternoon" | "evening" | "night", date: string) => ({ arrival: { when, date } });
  const sameWords = (async (days: unknown) => ({ days, costUsd: 0, reworded: 0 })) as never;

  it("keeps its date when only the other days could change places", () => {
    // The museum of the last day is shut that Monday, and open on both days before.
    const shut = closings([["Museo de Bellas Artes", ["Monday"]]]);
    const days = seville();
    expect(orderAroundClosings(days, shut, new Map(), leaves("morning", "2026-11-30"))).toBe(days);
    // The first day's sight, shut that Saturday.
    const first = closings([["Real Alcázar", ["Saturday"]]]);
    expect(orderAroundClosings(days, first, new Map(), arrives("evening", "2026-11-28"))).toBe(days);
    // A time given for one end holds that end only.
    expect(names(orderAroundClosings(days, first, new Map(), leaves("morning", "2026-11-30")))[0]).toBe("Plaza de España");
  });

  it("keeps its date on a longer trip too, the days between changing places", () => {
    // Nine days from Monday 30 November, a museum shut on Mondays on each Monday.
    const date = (i: number) => new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10);
    const days = Array.from({ length: 9 }, (_, i) => day(i + 1, date(i), [[`Sight ${i + 1}`, "attraction"]]));
    days[0].activities = [{ name: "Uffizi Gallery", type: "museum" }];
    days[7].activities = [{ name: "Galleria dell'Accademia", type: "museum" }];
    const shut = closings([["Uffizi Gallery", ["Monday"]], ["Galleria dell'Accademia", ["Monday"]]]);
    const ordered = orderAroundClosings(days, shut, new Map(), arrives("afternoon", date(0)));
    expect(names(ordered)[0]).toBe("Uffizi Gallery");
    expect(names(ordered)[7]).not.toBe("Galleria dell'Accademia");
  });

  // Thursday 24 to Saturday 26 December 2026: the museums are shut on Christmas Day.
  const christmas = (lastDay: Timed[]) => [
    { day_number: 1, date: "2026-12-24", activities: [at("Colosseum", "landmark", "09:00", 120), at("Trattoria Luzzi", "restaurant", "13:00", 60)] },
    { day_number: 2, date: "2026-12-25", activities: [at("Capitoline Museums", "museum", "14:30", 120)] },
    { day_number: 3, date: "2026-12-26", activities: lastDay },
  ];
  const capitolineShut = shutDates([["Capitoline Museums", ["2026-12-25"]]]);
  const move = (days: ReturnType<typeof christmas>, travel: Parameters<typeof moveShutStops>[6], named?: Parameters<typeof moveShutStops>[3]) =>
    moveShutStops(days, new Map(), capitolineShut, named, undefined, undefined, travel);

  it("takes no stop after they leave: it goes to another day it is open", () => {
    const days = christmas([at("Pantheon", "landmark", "08:30", 45)]);
    // Without a time, the lightest day takes it.
    expect(timed(move(days, {}).days)[2]).toBe("08:30 Pantheon | 14:30 Capitoline Museums");
    expect(timed(move(days, leaves("morning", "2026-12-26")).days)).toEqual([
      "09:00 Colosseum | 13:00 Trattoria Luzzi | 14:30 Capitoline Museums",
      "",
      "08:30 Pantheon",
    ]);
  });

  it("takes a stop inside the hours they are there", () => {
    const days = christmas([at("Pantheon", "landmark", "08:30", 45)]);
    days[1].activities[0].start_time = "10:00";
    expect(timed(move(days, leaves("evening", "2026-12-26")).days)[2]).toBe("08:30 Pantheon | 10:00 Capitoline Museums");
  });

  it("takes no stop before they arrive", () => {
    const days = christmas([at("Pantheon", "landmark", "09:00", 300), at("Da Enzo", "restaurant", "13:00", 60)]);
    days[0].activities = [at("Da Enzo", "restaurant", "20:00", 90)];
    days[1].activities[0].start_time = "10:00";
    expect(timed(move(days, {}).days)[0]).toBe("10:00 Capitoline Museums | 20:00 Da Enzo");
    expect(timed(move(days, arrives("evening", "2026-12-24")).days)[0]).toBe("20:00 Da Enzo");
  });

  it("takes no stop that pushes another past the leaving", () => {
    // They must be gone by 12:30: the square ends at noon, and would end after two with the museum before it.
    const days = christmas([at("Piazza Navona", "landmark", "11:00", 60)]);
    days[0].activities = [at("Vatican Museums", "museum", "09:00", 480), at("Da Enzo", "restaurant", "20:00", 90)];
    days[1].activities[0].start_time = "10:00";
    expect(timed(move(days, {}).days)[2]).toBe("10:00 Capitoline Museums | 12:20 Piazza Navona");
    expect(timed(move(days, leaves("afternoon", "2026-12-26")).days)[2]).toBe("11:00 Piazza Navona");
  });

  it("takes no stop after the leaving, even in the place of one the plan had there", () => {
    const days = christmas([at("Pantheon", "landmark", "14:00", 90)]).slice(1);
    const out = move(days as ReturnType<typeof christmas>, leaves("morning", "2026-12-26"));
    expect(timed(out.days)).toEqual(["14:30 Capitoline Museums", "14:00 Pantheon"]);
  });

  it("takes no longer visit in a trade that would run past the leaving", () => {
    // Only the last day could take it, in the place of its short morning visit.
    const days = christmas([at("Pantheon", "landmark", "09:00", 30)]).slice(1);
    days[0].activities = [at("Capitoline Museums", "museum", "09:00", 180), at("Lunch", "restaurant", "13:00", 60)];
    const named = (stop: { name?: string }) => stop.name === "Capitoline Museums";
    for (const asked of [undefined, named]) {
      const out = move(days as ReturnType<typeof christmas>, leaves("morning", "2026-12-26"), asked);
      expect(timed(out.days)).toEqual(["09:00 Capitoline Museums | 13:00 Lunch", "09:00 Pantheon"]);
      expect(out.moved).toBe(0);
    }
  });

  it("gives a stop away in a trade only for one that ends before they leave", () => {
    // Shut on the day they leave, the gallery could only trade with a visit too long for that morning.
    const galleryShut = shutDates([["Borghese Gallery", ["2026-12-26"]]]);
    const days = (visit: number) => [
      { day_number: 1, date: "2026-12-25", activities: [at("Vatican Museums", "museum", "09:00", visit), at("Lunch", "restaurant", "13:15", 60), at("Appian Way", "event", "14:30", 240)] },
      { day_number: 2, date: "2026-12-26", activities: [at("Borghese Gallery", "museum", "09:30", 150)] },
    ];
    const out = (visit: number, travel = {}) => timed(moveShutStops(days(visit), new Map(), galleryShut, undefined, undefined, undefined, travel).days)[1];
    expect(out(240)).toBe("09:30 Vatican Museums");
    expect(out(240, leaves("afternoon", "2026-12-26"))).toBe("09:30 Borghese Gallery");
    expect(out(170, leaves("afternoon", "2026-12-26"))).toBe("09:30 Vatican Museums");
  });

  it("holds through the whole step, on one city, on several, and when a visit is moved for its hours", async () => {
    const shut = async () => ({ closings: closings([["Museo de Bellas Artes", ["Monday"]]]), shutDates: new Map(), costUsd: 0 });
    const noSeason = (async () => ({ shut: new Set(), costUsd: 0 })) as never;
    const travel = leaves("morning", "2026-11-30");
    const steps = [keepOffClosingDays, keepOffClosingDaysByCity] as Array<typeof keepOffClosingDays>;
    for (const step of steps) {
      // The last day keeps its date; its museum alone goes to the day before.
      const out = await step({ days: seville() }, "Seville", shut, sameWords, undefined, modelOnly, undefined, noSeason, travel);
      expect(out.itinerary.days.map((d) => d.theme)).toEqual(["theme 1", "theme 2", "theme 3"]);
      expect(names(out.itinerary.days)[1]).toBe("Plaza de España+Museo de Bellas Artes");
      // And no stop goes to it after they leave.
      const plan = { days: christmas([at("Pantheon", "landmark", "08:30", 45)]) };
      const onChristmas = async () => ({ closings: new Map(), shutDates: capitolineShut, costUsd: 0 });
      const thereFrom = { ...arrives("morning", "2026-12-24"), ...leaves("morning", "2026-12-26") };
      const moved = await step(plan, "Rome", onChristmas, sameWords, undefined, modelOnly, undefined, noSeason, thereFrom);
      expect(timed(moved.itinerary.days).slice(1)).toEqual(["", "08:30 Pantheon"]);
    }

    // Ten in the morning is before the park opens on Sunday; on Monday they leave in the morning.
    const days = [
      { day_number: 1, date: "2026-12-06", activities: [at("Sagrada Família", "attraction", "09:30", 120), at("Park Güell", "park", "11:00", 120)] },
      { day_number: 2, date: "2026-12-07", activities: [at("Breakfast", "cafe", "08:30", 45)] },
    ];
    const hours = (name: string | undefined, _city: string, date: string) =>
      /sagrada/i.test(name ?? "") ? { open: date === "2026-12-06" ? 630 : 540, close: 1080 } : null;
    const nothing = { closings: new Map(), shutDates: new Map() };
    expect(keepVisitsInHours(days, "Barcelona, Spain", nothing, hours).movedDays).toBe(1);
    expect(keepVisitsInHours(days, "Barcelona, Spain", nothing, hours, leaves("morning", "2026-12-07")).movedDays).toBe(0);
  });
});

describe("a trip through several cities", () => {
  type Stop = { name: string; type: string; start_time?: string; duration_minutes?: number; transport_mode?: string };
  const cityDay = (n: number, date: string, city: string, stops: Stop[]) => ({ day_number: n, date, city, theme: `theme ${n}`, activities: stops });
  const train = (to: string): Stop => ({ name: `Train to ${to}`, type: "transport", start_time: "08:30", duration_minutes: 120, transport_mode: "train" });
  const sight = (name: string, start_time = "11:00"): Stop => ({ name, type: "museum", start_time, duration_minutes: 120 });
  const reword = vi.fn(async <T extends WordDay>(days: T[], _moves: Move[], _destination: string) => ({ days, costUsd: 0.0001, reworded: 0 }));
  const asReword = reword as unknown as NonNullable<Parameters<typeof keepOffClosingDaysByCity>[3]>;
  const closedOn = (entries: Array<[string, string[]]>) => vi.fn(async () => ({ closings: closings(entries), shutDates: new Map(), costUsd: 0.0004 }));
  const cities = (days: Array<{ city?: string }>) => days.map((d) => d.city);

  it("orders each city's days around their closing days, and keeps the route", async () => {
    // Seville on Sunday 29 and Monday 30 November, Granada on Tuesday 1 December.
    const plan = {
      days: [
        cityDay(1, "2026-11-29", "Seville", [sight("Plaza de España")]),
        cityDay(2, "2026-11-30", "Seville", [sight("Museo de Bellas Artes")]),
        cityDay(3, "2026-12-01", "Granada", [train("Granada"), sight("Alhambra", "12:30")]),
      ],
    };
    const ask = closedOn([["Museo de Bellas Artes", ["Monday"]]]);
    const result = await keepOffClosingDaysByCity(plan, "Seville & Granada", ask, asReword, undefined, modelOnly);
    expect(names(result.itinerary.days)).toEqual(["Museo de Bellas Artes", "Plaza de España", "Train to Granada+Alhambra"]);
    expect(cities(result.itinerary.days)).toEqual(["Seville", "Seville", "Granada"]);
    expect(result.itinerary.days.map((d) => d.date)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(result).toMatchObject({ asked: 3, shutBefore: 1, shutAfter: 0, leftShut: [] });
    // One question for the whole trip, under its name.
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]).toEqual(["Seville & Granada", ["Plaza de España", "Museo de Bellas Artes", "Alhambra"], []]);
    // Each city's moved days re-worded in that city.
    expect(reword.mock.calls.at(-1)?.[2]).toBe("Seville");
  });

  it("counts apart the stops the checked list shuts, on a trip through several cities too", async () => {
    const plan = {
      days: [
        cityDay(1, "2026-11-29", "Seville", [sight("Plaza de España")]),
        cityDay(2, "2026-11-30", "Seville", [sight("Museo de Bellas Artes")]),
        cityDay(3, "2026-12-01", "Granada", [train("Granada"), sight("Alhambra", "12:30")]),
      ],
    };
    const ask = vi.fn(async () => ({ closings: new Map(), shutDates: shutDates([["Museo de Bellas Artes", ["2026-11-30"]]]), costUsd: 0 }));
    // The model says so, the list says nothing.
    expect(await keepOffClosingDaysByCity(plan, "Seville & Granada", ask, asReword, undefined, modelOnly)).toMatchObject({ shutBefore: 1, shutListed: 0 });
    // The list says so itself.
    const listSays = <A extends { closings: Map<string, unknown>; shutDates: Map<string, string[]> }>(answer: A) => ({
      ...answer,
      shutDates: new Map([...answer.shutDates, ["plaza de españa", ["2026-11-29"]]]),
      known: 1,
    });
    expect(await keepOffClosingDaysByCity(plan, "Seville & Granada", ask, asReword, undefined, listSays as never)).toMatchObject({ shutBefore: 2, shutListed: 1 });
  });

  it("moves a place only to another day of its own city, and never moves a city's arrival day", async () => {
    // Seville on Sunday 29 November; Granada on Monday 30 (the train) and Tuesday 1 December.
    const plan = {
      days: [
        cityDay(1, "2026-11-29", "Seville", [sight("Real Alcázar")]),
        cityDay(2, "2026-11-30", "Granada", [train("Granada"), sight("Alhambra", "11:00")]),
        cityDay(3, "2026-12-01", "Granada", [sight("Albaicín", "10:00")]),
      ],
    };
    const ask = closedOn([["Alhambra", ["Monday"]], ["Real Alcázar", ["Sunday"]]]);
    const result = await keepOffClosingDaysByCity(plan, "Seville & Granada", ask, asReword, undefined, modelOnly);
    // The arrival day stays first in Granada; the Alhambra goes to Tuesday, its own city's open day.
    expect(names(result.itinerary.days)).toEqual(["Real Alcázar", "Train to Granada", "Albaicín+Alhambra"]);
    // Seville has no other day: its Sunday sight stays, and never goes to Granada.
    expect(result).toMatchObject({ shutBefore: 2, shutAfter: 1, stopsMoved: 1, leftShut: ["Real Alcázar (2026-11-29)"] });
  });

  it("swaps a place shut on every day of its city, asking in that city", async () => {
    const plan = {
      days: [
        cityDay(1, "2026-11-30", "Seville", [sight("Museo de Bellas Artes")]),
        cityDay(2, "2026-12-01", "Granada", [train("Granada"), sight("Alhambra", "12:30")]),
      ],
    };
    const swaps: string[] = [];
    const swapIn = (city: string) =>
      vi.fn(async (days: WordDay[], stuck: StuckStop[]) => {
        swaps.push(`${city}: ${stuck.map((s) => s.name).join(", ")}`);
        return { days, swapped: stuck.length, costUsd: 0.0003 };
      });
    const result = await keepOffClosingDaysByCity(plan, "Seville & Granada", closedOn([["Museo de Bellas Artes", ["Monday"]]]), asReword, swapIn, modelOnly);
    expect(swaps).toEqual(["Seville: Museo de Bellas Artes"]);
    expect(result.swapped).toBe(1);
    expect(result.costUsd).toBeCloseTo(0.0007, 10);
  });

  it("adds up why the stops still shut in each city stayed", async () => {
    const plan = {
      days: [
        cityDay(1, "2026-11-30", "Seville", [sight("Museo de Bellas Artes"), sight("Real Alcázar", "14:00")]),
        cityDay(2, "2026-12-01", "Granada", [train("Granada"), sight("Alhambra", "12:30"), sight("Generalife", "15:00")]),
      ],
    };
    const named = (stop: { name?: string }) => stop.name === "Museo de Bellas Artes";
    // Seville's swap found nothing to offer; Granada's offers were one shut that day, one already in the plan.
    const reasons: Record<string, { unoffered: number; offersShut: number; offersHeld: number }> = {
      Seville: { unoffered: 1, offersShut: 0, offersHeld: 0 },
      Granada: { unoffered: 0, offersShut: 1, offersHeld: 1 },
    };
    const handed: string[] = [];
    const swapIn = (city: string) =>
      vi.fn(async (days: WordDay[], stuck: StuckStop[]) => {
        handed.push(`${city}: ${stuck.map((s) => s.name).join(", ")}`);
        return { days, swapped: 0, costUsd: 0, missed: reasons[city] };
      });
    const shut = closedOn([
      ["Museo de Bellas Artes", ["Monday"]],
      ["Real Alcázar", ["Monday"]],
      ["Alhambra", ["Tuesday"]],
      ["Generalife", ["Tuesday"]],
    ]);
    const result = await keepOffClosingDaysByCity(plan, "Seville & Granada", shut, asReword, swapIn, modelOnly, named);
    expect(handed).toEqual(["Seville: Real Alcázar", "Granada: Alhambra, Generalife"]);
    expect(result.leftShut).toEqual([
      "Museo de Bellas Artes (2026-11-30)",
      "Real Alcázar (2026-11-30)",
      "Alhambra (2026-12-01)",
      "Generalife (2026-12-01)",
    ]);
    // The named museum and one reason for each of the other three: four, as many as were left.
    expect(result).toMatchObject({ namedLeft: 1, missed: { unoffered: 1, offersShut: 1, offersHeld: 1 } });
  });

  it("leaves a trip whose places are all open as it was", async () => {
    const plan = { days: [cityDay(1, "2026-11-29", "Seville", [sight("Plaza de España")]), cityDay(2, "2026-11-30", "Granada", [train("Granada")])] };
    const result = await keepOffClosingDaysByCity(plan, "Seville & Granada", closedOn([]), asReword, undefined, modelOnly);
    expect(result.itinerary).toBe(plan);
    expect(result).toMatchObject({ shutBefore: 0, shutAfter: 0, stopsMoved: 0, swapped: 0 });
  });
});

// A famous sight its day can't fit inside its hours: Sagrada Família at 09:30 on a Sunday (it opens at 10:30 then).
describe("a visit its day can't fit inside its hours", () => {
  type Timed = { name: string; type: string; start_time: string; duration_minutes: number };
  const at = (name: string, type: string, start_time: string, duration_minutes: number): Timed => ({ name, type, start_time, duration_minutes });
  const barcelona = () => [
    { day_number: 1, date: "2026-12-06", activities: [at("Sagrada Família", "attraction", "09:30", 120), at("Park Güell", "park", "11:00", 120)] },
    { day_number: 2, date: "2026-12-07", activities: [at("Picasso Museum", "museum", "15:00", 90)] },
  ];
  // Sundays 10:30 to 18:00, other days 09:00 to 18:00.
  const sagrada = (name: string | undefined, _city: string, date: string) =>
    /sagrada/i.test(name ?? "") ? { open: date === "2026-12-06" ? 630 : 540, close: 1080 } : null;
  const nothingShut = { closings: new Map(), shutDates: new Map() };
  const names = (days: Array<{ activities: Timed[] }>) => days.map((d) => d.activities.map((a) => `${a.name} ${a.start_time}`));

  it("moves to another day of the trip where it fits, at its own time", () => {
    const out = keepVisitsInHours(barcelona(), "Barcelona, Spain", nothingShut, sagrada);
    expect(names(out.days)).toEqual([["Park Güell 11:00"], ["Sagrada Família 09:30", "Picasso Museum 15:00"]]);
    expect(out).toMatchObject({ checked: 1, outside: 1, movedDays: 1, left: [], stuck: [] });
  });

  it("never moves to a day it is shut", () => {
    const shut = { closings: new Map([["sagrada família", ["Monday" as const]]]), shutDates: new Map() };
    const out = keepVisitsInHours(barcelona(), "Barcelona, Spain", shut, sagrada);
    expect(names(out.days)).toEqual(names(barcelona()));
    expect(out).toMatchObject({ movedDays: 0, left: ["Sagrada Família (2026-12-06 09:30)"] });
    // Shut on that date alone, a holiday say: the same.
    const onTheDate = { closings: new Map(), shutDates: new Map([["sagrada família", ["2026-12-07"]]]) };
    expect(keepVisitsInHours(barcelona(), "Barcelona, Spain", onTheDate, sagrada).movedDays).toBe(0);
  });

  it("changes no day of a trip whose days are kept as planned", () => {
    const out = keepVisitsInHours(barcelona(), "Barcelona, Spain", null, sagrada);
    expect(names(out.days)).toEqual(names(barcelona()));
    expect(out).toMatchObject({ movedDays: 0, left: ["Sagrada Família (2026-12-06 09:30)"] });
  });

  it("stays in its own city on a trip through several", () => {
    const days = barcelona().map((d, i) => ({ ...d, city: i === 0 ? "Barcelona" : "Madrid" }));
    const out = keepVisitsInHours(days, "Barcelona & Madrid", nothingShut, sagrada);
    expect(names(out.days)).toEqual(names(barcelona()));
    expect(out.movedDays).toBe(0);
  });

  it("moves only the visit outside its hours, not a stop the closing step left where it is", () => {
    const shut = { closings: new Map(), shutDates: new Map([["picasso museum", ["2026-12-07"]]]) };
    const out = keepVisitsInHours(barcelona(), "Barcelona, Spain", shut, sagrada);
    expect(names(out.days)).toEqual([["Park Güell 11:00"], ["Sagrada Família 09:30", "Picasso Museum 15:00"]]);
    expect(out.movedDays).toBe(1);
  });

  it("leaves a plan with every visit in its hours as it was", () => {
    const fine = barcelona().map((d, i) => (i === 0 ? { ...d, activities: [at("Sagrada Família", "attraction", "11:00", 120)] } : d));
    const out = keepVisitsInHours(fine, "Barcelona, Spain", nothingShut, sagrada);
    expect(out.days).toEqual(fine);
    expect(out).toMatchObject({ checked: 1, outside: 0, movedDays: 0, left: [] });
  });
});

describe("a stop moved to another day", () => {
  it("starts at its place's opening there when its own time would run past the closing", () => {
    const days = [
      { day_number: 1, date: "2026-12-06", activities: [{ name: "Royal Palace", type: "attraction", start_time: "15:00", duration_minutes: 120 }] },
      { day_number: 2, date: "2026-12-07", activities: [{ name: "Botanic Garden", type: "park", start_time: "16:00", duration_minutes: 60 }] },
    ];
    // Shut on the first date; open 10:00 to 14:00 on the second.
    const hours = (stop: { name?: string }, date: string | undefined) => (/palace/i.test(stop.name ?? "") && date === "2026-12-07" ? { open: 600, close: 840 } : null);
    const out = moveShutStops(days, new Map(), new Map([["royal palace", ["2026-12-06"]]]), undefined, hours);
    expect(out.moved).toBe(1);
    expect(out.days[1].activities.map((a) => `${a.name} ${a.start_time}`)).toEqual(["Royal Palace 10:00", "Botanic Garden 16:00"]);
  });
});
