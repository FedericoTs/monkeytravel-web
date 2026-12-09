import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { sunTimes } from "@/lib/sky/sun";
import { sunsetOnEdits } from "./sunset-edits";

/**
 * A changed day's stop for the sunset goes to that day's sunset, on the date the plan gives the day (or counted from
 * the trip's start); a day without a date, or one they travel on, stays as the reply wrote it.
 */

const FORUM = { lat: 41.8925, lng: 12.4853 };
const PANTHEON = { lat: 41.8986, lng: 12.4769 };
const PINCIO = { lat: 41.9112, lng: 12.4797 };

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const round5 = (minutes: number) => Math.round(minutes / 5) * 5;
const sunsetAt = (date: string, at: { lat: number; lng: number }) => Math.round(sunTimes(date, at.lat, at.lng, "Europe/Rome").sunset as number);

const stop = (name: string, type: string, start_time: string, duration_minutes: number, coordinates: { lat: number; lng: number }, description = "") =>
  ({ name, type, start_time, duration_minutes, coordinates, description, time_slot: "morning" }) as unknown as ItineraryDay["activities"][number];

/** A December day in Rome whose reply put the sunset an hour and more after it. */
const sunsetDay = (day_number: number, start = "18:30") => ({
  day_number,
  summary: "Sunset from the Pincio",
  theme: "Ancient Rome",
  activities: [
    stop("Roman Forum", "landmark", "10:00", 120, FORUM),
    stop("Pantheon", "landmark", "13:30", 60, PANTHEON),
    stop("Terrazza del Pincio", "attraction", start, 60, PINCIO, "Watch the sunset over the domes of Rome."),
  ],
});
const plainDay = (day_number: number) => ({ day_number, summary: "", activities: [stop("Pantheon", "landmark", "10:00", 60, PANTHEON)] });
const names = (edit: { activities: { name: string; start_time: string }[] }) => edit.activities.map((a) => `${a.start_time} ${a.name}`);

const dated = (dates: (string | undefined)[]) => dates.map((date, i) => ({ day_number: i + 1, date, activities: [] }) as unknown as ItineraryDay);
const plan = { destination: "Rome, Italy", startDate: "2026-12-15", days: dated(["2026-12-15", "2026-12-16"]) };

describe("a changed day's stop for the sunset", () => {
  it("goes to that day's sunset, and says what moved and when the sun sets", () => {
    const set = sunsetAt("2026-12-16", PINCIO);
    const edit = sunsetDay(2);
    const out = sunsetOnEdits([edit], plan);
    expect(names(out.days[0])).toEqual(["10:00 Roman Forum", "13:30 Pantheon", `${clock(round5(set - 45))} Terrazza del Pincio`]);
    expect(out.moves).toEqual([{ day: 2, name: "Terrazza del Pincio", sunset: clock(set), start: clock(round5(set - 45)) }]);
    expect(out).toMatchObject({ found: 1, onTime: 0, moved: 1 });
    // The day keeps what else it says, and gets no date of its own.
    expect(out.days[0]).toMatchObject({ day_number: 2, summary: "Sunset from the Pincio", theme: "Ancient Rome" });
    expect(out.days[0]).not.toHaveProperty("date");
  });

  it("names the day by its number, not by its place among the changed days", () => {
    const out = sunsetOnEdits([plainDay(1), sunsetDay(3)], { ...plan, days: dated(["2026-12-15", "2026-12-16", "2026-12-17"]) });
    expect(out.moves).toMatchObject([{ day: 3, name: "Terrazza del Pincio", sunset: clock(sunsetAt("2026-12-17", PINCIO)) }]);
  });

  it("counts a day's date from the trip's start when the plan gives none, as on a new day", () => {
    const set = sunsetAt("2026-12-17", PINCIO);
    const out = sunsetOnEdits([sunsetDay(3)], plan);
    expect(out.moves).toEqual([{ day: 3, name: "Terrazza del Pincio", sunset: clock(set), start: clock(round5(set - 45)) }]);
  });

  it("takes the day's own date over one counted from the start", () => {
    // Day 2 of this plan is on the 20th, not the 16th the start would give.
    const set = sunsetAt("2026-12-20", PINCIO);
    const out = sunsetOnEdits([sunsetDay(2)], { ...plan, days: dated(["2026-12-15", "2026-12-20"]) });
    expect(out.moves[0]).toMatchObject({ sunset: clock(set), start: clock(round5(set - 45)) });
  });

  it("leaves a day with no date as the reply wrote it", () => {
    const edit = sunsetDay(2);
    const out = sunsetOnEdits([edit], { destination: "Rome, Italy", days: dated([undefined, undefined]) });
    expect(out.days[0]).toBe(edit);
    expect(out).toMatchObject({ found: 0, moved: 0, moves: [] });
  });

  it("leaves a day they travel on as the reply wrote it: the times they gave hold it", () => {
    const edit = sunsetDay(2);
    const out = sunsetOnEdits([edit], plan, [2]);
    expect(out.days[0]).toBe(edit);
    expect(out).toMatchObject({ found: 0, moved: 0, moves: [] });
    // Another day still goes to its sunset.
    expect(sunsetOnEdits([sunsetDay(2)], plan, [1]).moved).toBe(1);
  });

  it("keeps a day whose stop is already at the sunset as the same day", () => {
    const set = sunsetAt("2026-12-16", PINCIO);
    const edit = sunsetDay(2, clock(set - 40));
    const out = sunsetOnEdits([edit], plan);
    expect(out.days[0]).toBe(edit);
    expect(out).toMatchObject({ found: 1, onTime: 1, moved: 0, moves: [] });
  });
});
