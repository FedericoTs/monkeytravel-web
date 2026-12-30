import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { fitTravelDays, isTravelDay, outsideTravel, travelDaysFit, travelHeldLog } from "./travel-days";

/**
 * Whether a plan's first and last day fit when they arrive and leave: the stops before they can be there, and after
 * they must be gone. The journey itself never counts.
 */

const stop = (start_time: string, name: string, type = "attraction", duration_minutes = 90) =>
  ({ start_time, name, type, duration_minutes }) as unknown as ItineraryDay["activities"][number];
const days = [
  { day_number: 1, date: "2027-04-10", activities: [stop("09:00", "Colosseum"), stop("19:00", "Airport transfer to the hotel", "transport", 60), stop("19:45", "Trattoria Da Enzo", "restaurant")] },
  { day_number: 2, date: "2027-04-11", activities: [stop("09:00", "Vatican Museums")] },
  { day_number: 3, date: "2027-04-12", activities: [stop("08:30", "Breakfast at Roscioli", "cafe", 45), stop("10:00", "Trevi Fountain", "landmark", 30), stop("11:00", "Check-out", "accommodation", 15)] },
] as unknown as ItineraryDay[];

describe("a day of travel", () => {
  const travel = { arrival: { when: "evening", date: "2027-04-10" }, departure: { when: "morning", date: "2027-04-12" } } as const;

  it("is the day they arrive or leave, when they said when", () => {
    expect(days.map((day) => isTravelDay(day, travel))).toEqual([true, false, true]);
    expect(days.map((day) => isTravelDay(day, { departure: travel.departure }))).toEqual([false, false, true]);
    expect(isTravelDay(days[0], {})).toBe(false);
    expect(isTravelDay({}, {})).toBe(false);
  });

  it("counts its stops before they arrive and after they leave together", () => {
    expect(days.map((day) => outsideTravel(day, travel))).toEqual([1, 0, 1]);
    expect(outsideTravel(days[0], {})).toBe(0);
  });
});

describe("travelDaysFit", () => {
  it("counts the first day's stops before they can be there, never the journey", () => {
    expect(travelDaysFit(days, { arrival: { when: "evening", date: "2027-04-10" } })).toEqual({ arrival: "evening", early: 1, late: 0 });
    expect(travelDaysFit(days, { arrival: { when: "morning", date: "2027-04-10" } })).toEqual({ arrival: "morning", early: 1, late: 0 });
    // Late at night, the whole day is the journey: dinner counts too.
    expect(travelDaysFit(days, { arrival: { when: "night", date: "2027-04-10" } })).toEqual({ arrival: "night", early: 2, late: 0 });
  });

  it("counts the last day's stops still going after they must be gone, never the way out", () => {
    // Breakfast ends 09:15: inside a morning departure. The fountain ends 10:30: after it.
    expect(travelDaysFit(days, { departure: { when: "morning", date: "2027-04-12" } })).toEqual({ departure: "morning", early: 0, late: 1 });
    expect(travelDaysFit(days, { departure: { when: "afternoon", date: "2027-04-12" } })).toEqual({ departure: "afternoon", early: 0, late: 0 });
  });

  it("counts a visit that starts in time but runs past the leaving", () => {
    const lastDay = [{ day_number: 3, date: "2027-04-12", activities: [stop("12:00", "Pantheon", "landmark", 90)] }] as unknown as ItineraryDay[];
    expect(travelDaysFit(lastDay, { departure: { when: "afternoon", date: "2027-04-12" } })?.late).toBe(1);
    const shorter = [{ day_number: 3, date: "2027-04-12", activities: [stop("12:00", "Pantheon", "landmark", 45)] }] as unknown as ItineraryDay[];
    expect(travelDaysFit(shorter, { departure: { when: "afternoon", date: "2027-04-12" } })?.late).toBe(0);
  });

  it("leaves nothing but the arrival on a night arrival, even a late dinner", () => {
    const night = [{ day_number: 1, date: "2027-04-10", activities: [stop("21:30", "Late supper", "restaurant", 60)] }] as unknown as ItineraryDay[];
    expect(travelDaysFit(night, { arrival: { when: "night", date: "2027-04-10" } })?.early).toBe(1);
    expect(travelDaysFit(night, { arrival: { when: "evening", date: "2027-04-10" } })?.early).toBe(0);
  });

  it("allows a quarter of an hour either side", () => {
    const tight = [{ day_number: 1, date: "2027-04-10", activities: [stop("19:15", "Trattoria Da Enzo", "restaurant")] }] as unknown as ItineraryDay[];
    expect(travelDaysFit(tight, { arrival: { when: "evening", date: "2027-04-10" } })?.early).toBe(0);
    const tighter = [{ day_number: 1, date: "2027-04-10", activities: [stop("19:14", "Trattoria Da Enzo", "restaurant")] }] as unknown as ItineraryDay[];
    expect(travelDaysFit(tighter, { arrival: { when: "evening", date: "2027-04-10" } })?.early).toBe(1);
  });

  it("counts nothing for a day the plan doesn't hold, and is null when neither was asked", () => {
    expect(travelDaysFit(days, { arrival: { when: "evening", date: "2027-05-01" } })).toEqual({ arrival: "evening", early: 0, late: 0 });
    expect(travelDaysFit(days, {})).toBeNull();
  });
});

// Told in words, the model still often planned the first day before they get there, or the last after they've gone
// (a "morning" departure with a full last day). Held in code instead, as the assistant's edits are
// (lib/ai/assistant/travel-times.ts fitTravelTimes).
describe("fitTravelDays", () => {
  const at = (plan: ItineraryDay[], n: number) => plan[n - 1].activities.map((a) => `${a.start_time} ${a.name}`);

  it("moves the first day's stops to when they can be there, or leaves them out, and the journey keeps its time", () => {
    const plan = [
      {
        day_number: 1,
        date: "2027-04-10",
        activities: [stop("09:00", "Colosseum", "attraction", 120), stop("12:30", "Pizzeria da Baffetto", "restaurant", 60), stop("14:00", "Airport transfer to the hotel", "transport", 60)],
      },
      ...days.slice(1),
    ] as ItineraryDay[];
    const held = fitTravelDays(plan, { arrival: { when: "afternoon", date: "2027-04-10" } })!;
    expect(travelDaysFit(held.days, { arrival: { when: "afternoon", date: "2027-04-10" } })?.early).toBe(0);
    expect(at(held.days, 1)).toContain("14:00 Airport transfer to the hotel");
    expect(held.moved).toEqual(["Colosseum"]);
    expect(held.left).toEqual(["Pizzeria da Baffetto"]);
    expect(held.days[1]).toBe(plan[1]);
  });

  it("ends the last day's visits when they must be gone, or leaves them out, and the way out keeps its time", () => {
    const morning = fitTravelDays(days, { departure: { when: "morning", date: "2027-04-12" } })!;
    expect(at(morning.days, 3)).toEqual(["08:30 Breakfast at Roscioli", "11:00 Check-out"]);
    expect(morning.left).toEqual(["Trevi Fountain"]);
    // An hour or more of it, and half, still fits: it ends then.
    const museum = [...days.slice(0, 2), { day_number: 3, date: "2027-04-12", activities: [stop("11:00", "Galleria Borghese", "museum", 120)] }] as ItineraryDay[];
    const afternoon = fitTravelDays(museum, { departure: { when: "afternoon", date: "2027-04-12" } })!;
    expect(afternoon.days[2].activities[0]).toMatchObject({ start_time: "11:00", duration_minutes: 90 });
    expect(afternoon.shortened).toEqual(["Galleria Borghese"]);
  });

  it("keeps only the journey on a night arrival", () => {
    const night = [{ day_number: 1, date: "2027-04-10", activities: [stop("18:00", "Trastevere walk"), stop("21:30", "Da Enzo", "restaurant"), stop("22:30", "Hotel check-in", "accommodation", 30)] }, ...days.slice(1)] as ItineraryDay[];
    const held = fitTravelDays(night, { arrival: { when: "night", date: "2027-04-10" } })!;
    expect(at(held.days, 1)).toEqual(["22:30 Hotel check-in"]);
    expect(held.left).toEqual(["Trastevere walk", "Da Enzo"]);
  });

  it("leaves a plan that fits as it is, and is null when neither was asked", () => {
    const held = fitTravelDays(days, { departure: { when: "afternoon", date: "2027-04-12" } })!;
    expect(held.days).toEqual(days);
    expect(held.days[2]).toBe(days[2]);
    expect(held).toMatchObject({ moved: [], shortened: [], left: [] });
    expect(fitTravelDays(days, {})).toBeNull();
  });

  it("logs the counts of what it changed, and nothing when it changed nothing", () => {
    expect(travelHeldLog({ days, moved: ["a"], shortened: [], left: ["b", "c"] })).toEqual({ held: { moved: 1, shortened: 0, left: 2 } });
    expect(travelHeldLog({ days, moved: [], shortened: [], left: [] })).toEqual({});
    expect(travelHeldLog(null)).toEqual({});
  });
});
