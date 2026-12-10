import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { leavingDay } from "./leaving-day";

const stop = (name: string, start_time: string, type = "attraction") => ({ name, start_time, type, duration_minutes: 90 });
const day = (n: number, stops: Array<ReturnType<typeof stop>>) =>
  ({ day_number: n, date: `2027-05-${String(n).padStart(2, "0")}`, activities: stops }) as unknown as ItineraryDay;
const full = (n: number) =>
  day(n, [stop("Belém Tower", "10:00"), stop("Time Out Market", "13:00", "restaurant"), stop("Alfama", "15:00"), stop("Taberna da Rua das Flores", "19:30", "restaurant")]);
const light = (n: number) => day(n, [stop("Sintra", "10:00")]);
// Planned as the day they leave: a morning, lunch, and the way to the airport.
const out = (n: number) =>
  day(n, [stop("LX Factory", "09:00"), stop("A Brasileira", "12:00", "restaurant"), stop("Transfer to the airport", "14:00", "transport")]);

describe("the day a trip was planned to leave on", () => {
  it("is the last day when it has no dinner and most days between the first and it have one", () => {
    expect(leavingDay([full(1), full(2), full(3), out(4)])).toBe(4);
    // Most, not all: a day out walking with no dinner still leaves the last day told apart.
    expect(leavingDay([full(1), full(2), light(3), full(4), out(5)])).toBe(5);
    // A free day, with nothing planned, counts neither way.
    expect(leavingDay([full(1), full(2), day(3, []), day(4, []), out(5)])).toBe(5);
  });

  it("is none when the last day has its dinner, a night market or a food hall from 17:00", () => {
    expect(leavingDay([full(1), full(2), full(3)])).toBeNull();
    expect(leavingDay([full(1), full(2), day(3, [stop("Longshan Temple", "10:00"), stop("Raohe Night Market", "18:30", "market")])])).toBeNull();
    // A lunch is no dinner, and a Christmas market isn't where dinner is had.
    expect(leavingDay([full(1), full(2), day(3, [stop("Temple", "10:00"), stop("Lunch spot", "12:30", "restaurant")])])).toBe(3);
    expect(leavingDay([full(1), full(2), day(3, [stop("Temple", "10:00"), stop("Christmas Night Market", "18:00", "market")])])).toBe(3);
  });

  it("is none when the days before it have no dinner as often as not, or there are none to tell by", () => {
    expect(leavingDay([full(1), light(2), full(3), out(4)])).toBeNull();
    expect(leavingDay([full(1), light(2), light(3), full(4), out(5)])).toBeNull();
    expect(leavingDay([full(1), out(2)])).toBeNull();
    // An empty last day is a free day, not a way out.
    expect(leavingDay([full(1), full(2), full(3), day(4, [])])).toBeNull();
    expect(leavingDay([])).toBeNull();
  });
});
