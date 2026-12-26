import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { daylightFor } from "@/lib/ai/daylight";
import { hoursOnEdits, visitHoursLog } from "./hours-edits";

/**
 * A changed day's visits to places of known hours go inside them, as the plan's own do: a visit waits for its opening,
 * swaps times with another sight of its day, or is cut to end at closing, and one that can't be fitted is named. Each
 * says what was done; a stop meant for the sunset at a place that shuts first says when the sun sets. The Colosseum,
 * the Pantheon and the Galleria Borghese keep their listed winter hours (lib/ai/known-closings.ts).
 */

const COLOSSEUM = { lat: 41.8902, lng: 12.4922 };
const PANTHEON = { lat: 41.8986, lng: 12.4769 };
const TREVI = { lat: 41.9009, lng: 12.4833 };
const BORGHESE = { lat: 41.9142, lng: 12.4923 };

const stop = (name: string, type: string, start_time: string, duration_minutes: number, coordinates: { lat: number; lng: number }, description = "") =>
  ({ name, type, start_time, duration_minutes, coordinates, description, time_slot: "morning" }) as unknown as ItineraryDay["activities"][number];
const day = (day_number: number, activities: ItineraryDay["activities"]) => ({ day_number, summary: "Ancient Rome", theme: "Rome", activities });
const names = (edit: { activities: { name: string; start_time: string; duration_minutes?: number }[] }) =>
  edit.activities.map((a) => `${a.start_time} ${a.name} ${a.duration_minutes}`);

const dated = (dates: (string | undefined)[]) => dates.map((date, i) => ({ day_number: i + 1, date, activities: [] }) as unknown as ItineraryDay);
// A Tuesday and a Wednesday in winter: the Colosseum is open 08:30-16:30, last in at 15:30.
const plan = { destination: "Rome, Italy", startDate: "2026-12-15", days: dated(["2026-12-15", "2026-12-16"]) };
const sunsetOn = (date: string, at: { lat: number; lng: number }) => daylightFor(at, date, date)!.first.sunset;

/** The reply's day: the Colosseum "for the sunset" at 17:30, an hour after it shuts. */
const colosseumAtDusk = (day_number = 2) =>
  day(day_number, [
    stop("Pantheon", "landmark", "10:00", 60, PANTHEON),
    stop("Trevi Fountain", "landmark", "12:00", 45, TREVI),
    stop("Colosseum", "landmark", "17:30", 90, COLOSSEUM, "Watch the sunset over the Colosseum."),
  ]);

describe("a changed day's visits kept inside their places' hours", () => {
  it("swaps a visit after closing with the nearest sight that fits, and says the sun sets after the place shuts", () => {
    const out = hoursOnEdits([colosseumAtDusk()], plan);
    expect(names(out.days[0])).toEqual(["10:00 Pantheon 60", "12:00 Colosseum 90", "17:30 Trevi Fountain 45"]);
    expect(out.changes).toEqual([
      {
        day: 2,
        name: "Colosseum",
        done: "swapped",
        start: "12:00",
        open: "08:30",
        close: "16:30",
        last: "15:30",
        with: "Trevi Fountain",
        sunset: sunsetOn("2026-12-16", COLOSSEUM),
      },
    ]);
    expect(out).toMatchObject({ checked: 2, outside: 1, moved: 1, shortened: 0, left: [] });
    // The day keeps what else it says, and gets no date of its own.
    expect(out.days[0]).toMatchObject({ day_number: 2, summary: "Ancient Rome", theme: "Rome" });
    expect(out.days[0]).not.toHaveProperty("date");
  });

  it("names only the visit that was outside its hours, not a listed sight it swapped with", () => {
    const edit = day(2, [
      stop("Pantheon", "landmark", "12:00", 60, PANTHEON),
      stop("Colosseum", "landmark", "17:30", 90, COLOSSEUM),
    ]);
    const out = hoursOnEdits([edit], plan);
    // The Pantheon is open to 19:00, last in at 18:30.
    expect(names(out.days[0])).toEqual(["12:00 Colosseum 90", "17:30 Pantheon 60"]);
    expect(out.changes).toEqual([
      { day: 2, name: "Colosseum", done: "swapped", start: "12:00", open: "08:30", close: "16:30", last: "15:30", with: "Pantheon" },
    ]);
  });

  it("reads a visit with no length as the plan's step does: an hour and a half", () => {
    const edit = day(2, [
      { ...stop("Colosseum", "landmark", "15:30", 0, COLOSSEUM), duration_minutes: undefined } as unknown as ItineraryDay["activities"][number],
      stop("Da Enzo al 29", "restaurant", "19:30", 90, TREVI),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(out.changes).toEqual([{ day: 2, name: "Colosseum", done: "shortened", start: "15:30", open: "08:30", close: "16:30" }]);
  });

  it("keeps a stop for the sunset in its slot, and swaps another visit with a sight that isn't one", () => {
    const PINCIO = { lat: 41.9112, lng: 12.4797 };
    const edit = day(2, [
      stop("Trevi Fountain", "landmark", "12:00", 45, TREVI),
      stop("Terrazza del Pincio", "attraction", "16:00", 45, PINCIO, "Watch the sunset over the domes of Rome."),
      stop("Galleria Borghese", "museum", "18:30", 120, BORGHESE),
    ]);
    const out = hoursOnEdits([edit], plan);
    // The terrace's slot would fit the gallery, and is the nearer: it stays the sunset's.
    expect(names(out.days[0])).toEqual(["12:00 Galleria Borghese 120", "16:00 Terrazza del Pincio 45", "18:30 Trevi Fountain 45"]);
    expect(out.days[0].activities[1]).toBe(edit.activities[1]);
    expect(out.changes).toEqual([
      { day: 2, name: "Galleria Borghese", done: "swapped", start: "12:00", open: "09:00", close: "19:00", last: "17:45", with: "Trevi Fountain" },
    ]);
  });

  it("lets a stop for the sunset at a place that shuts first go inside its hours", () => {
    // Timed to the sunset, after the Colosseum's last entry.
    const edit = day(2, [
      stop("Trevi Fountain", "landmark", "12:00", 45, TREVI),
      stop("Colosseum", "landmark", "16:00", 60, COLOSSEUM, "Watch the sunset over the Colosseum."),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(names(out.days[0])).toEqual(["12:00 Colosseum 60", "16:00 Trevi Fountain 45"]);
    expect(out.changes).toMatchObject([{ name: "Colosseum", done: "swapped", last: "15:30", sunset: sunsetOn("2026-12-16", COLOSSEUM) }]);
  });

  it("takes the sunset out of what that stop says, once inside the hours, and keeps the rest", () => {
    const edit = day(2, [
      stop("Trevi Fountain", "landmark", "12:00", 45, TREVI, "The city's grandest fountain."),
      stop("Colosseum", "landmark", "16:00", 60, COLOSSEUM, "The amphitheatre of ancient Rome. Watch the sunset over the Colosseum."),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(out.days[0].activities.map((a) => `${a.start_time} ${a.name}: ${a.description}`)).toEqual([
      "12:00 Colosseum: The amphitheatre of ancient Rome.",
      "16:00 Trevi Fountain: The city's grandest fountain.",
    ]);
  });

  it("takes it out of one cut to end at closing too: the sun sets after the place shuts", () => {
    const edit = day(2, [stop("Colosseum", "landmark", "15:00", 120, COLOSSEUM, "Watch the sunset over the Colosseum.")]);
    const out = hoursOnEdits([edit], plan);
    expect(out.days[0].activities.map((a) => `${a.start_time} ${a.name} ${a.duration_minutes}: ${a.description}`)).toEqual(["15:00 Colosseum 90: "]);
  });

  it("leaves what a stop says when its day can't fit it inside the hours: it is still there at the sunset", () => {
    const hoursFor = (name: string | undefined) =>
      name === "Colosseum"
        ? { open: 8 * 60 + 30, close: 16 * 60 + 30, lastEntry: 15 * 60 + 30 }
        : name === "Museum"
          ? { open: 9 * 60, close: 13 * 60 }
          : null;
    const edit = day(2, [
      stop("Museum", "museum", "08:00", 60, PANTHEON),
      stop("Colosseum", "landmark", "16:00", 60, COLOSSEUM, "Watch the sunset over the Colosseum."),
    ]);
    const out = hoursOnEdits([edit], plan, [], hoursFor);
    expect(out.changes).toMatchObject([{ name: "Museum", done: "opens" }, { name: "Colosseum", done: "left" }]);
    expect(out.days[0].activities.map((a) => `${a.start_time} ${a.name}: ${a.description}`)).toEqual([
      "09:00 Museum: ",
      "16:00 Colosseum: Watch the sunset over the Colosseum.",
    ]);
  });

  it("leaves what a stop says when its place is open at sunset: cut to end at closing, it still holds the sunset", () => {
    const hoursFor = (name: string | undefined) => (name === "Tower" ? { open: 9 * 60, close: 19 * 60 + 30 } : null);
    const edit = day(2, [stop("Tower", "landmark", "16:00", 240, COLOSSEUM, "Watch the sunset from the top.")]);
    const out = hoursOnEdits([edit], plan, [], hoursFor);
    expect(out.changes).toMatchObject([{ name: "Tower", done: "shortened" }]);
    expect(out.days[0].activities.map((a) => `${a.start_time} ${a.name} ${a.duration_minutes}: ${a.description}`)).toEqual([
      "16:00 Tower 210: Watch the sunset from the top.",
    ]);
  });

  it("takes the sunset only out of the stop on the day it was moved", () => {
    const hoursFor = (name: string | undefined) =>
      name === "Colosseum"
        ? { open: 8 * 60 + 30, close: 16 * 60 + 30, lastEntry: 15 * 60 + 30 }
        : name === "Museum"
          ? { open: 9 * 60, close: 13 * 60 }
          : null;
    const one = day(1, [
      stop("Museum", "museum", "08:00", 60, PANTHEON),
      stop("Colosseum", "landmark", "14:30", 60, COLOSSEUM, "Watch the sunset over the Colosseum."),
    ]);
    const two = day(2, [
      stop("Trevi Fountain", "landmark", "12:00", 45, TREVI),
      stop("Colosseum", "landmark", "16:00", 60, COLOSSEUM, "Watch the sunset over the Colosseum."),
    ]);
    const out = hoursOnEdits([one, two], plan, [], hoursFor);
    expect(out.changes).toMatchObject([
      { day: 1, name: "Museum", done: "opens" },
      { day: 2, name: "Colosseum", done: "swapped" },
    ]);
    expect(out.days.map((d) => d.activities.find((a) => a.name === "Colosseum")!.description)).toEqual([
      "Watch the sunset over the Colosseum.",
      "",
    ]);
  });

  it("gives no sunset for a visit that isn't meant for it", () => {
    const edit = colosseumAtDusk();
    edit.activities[2] = stop("Colosseum", "landmark", "17:30", 90, COLOSSEUM, "The arena of ancient Rome.");
    const out = hoursOnEdits([edit], plan);
    expect(out.changes).toEqual([
      { day: 2, name: "Colosseum", done: "swapped", start: "12:00", open: "08:30", close: "16:30", last: "15:30", with: "Trevi Fountain" },
    ]);
  });

  it("lets a visit planned before its place opens wait for the opening", () => {
    const edit = day(2, [
      stop("Galleria Borghese", "museum", "08:00", 120, BORGHESE),
      stop("Villa Borghese", "park", "11:30", 60, BORGHESE),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(names(out.days[0])).toEqual(["09:00 Galleria Borghese 120", "11:30 Villa Borghese 60"]);
    expect(out.changes).toEqual([{ day: 2, name: "Galleria Borghese", done: "opens", start: "09:00", open: "09:00", close: "19:00" }]);
  });

  it("cuts a visit to end at closing when no sight can swap with it", () => {
    const edit = day(2, [
      stop("Colosseum", "landmark", "15:00", 120, COLOSSEUM, "Watch the sunset over the Colosseum."),
      stop("Da Enzo al 29", "restaurant", "19:30", 90, TREVI),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(names(out.days[0])).toEqual(["15:00 Colosseum 90", "19:30 Da Enzo al 29 90"]);
    expect(out.changes).toEqual([
      { day: 2, name: "Colosseum", done: "shortened", start: "15:00", open: "08:30", close: "16:30", sunset: sunsetOn("2026-12-16", COLOSSEUM) },
    ]);
    expect(out).toMatchObject({ outside: 1, moved: 0, shortened: 1 });
  });

  it("names a visit its day can't fit, and leaves the day as the reply wrote it", () => {
    const edit = day(2, [
      stop("Colosseum", "landmark", "17:30", 90, COLOSSEUM),
      stop("Da Enzo al 29", "restaurant", "19:30", 90, TREVI),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(out.days[0]).toBe(edit);
    expect(out.changes).toEqual([{ day: 2, name: "Colosseum", done: "left", start: "17:30", open: "08:30", close: "16:30", last: "15:30" }]);
    expect(out.left).toEqual(["Colosseum (2026-12-16 17:30)"]);
  });

  it("names the day by its number in the trip, and counts its date from the start when the plan gives none", () => {
    const out = hoursOnEdits([day(1, [stop("Pantheon", "landmark", "10:00", 60, PANTHEON)]), colosseumAtDusk(3)], plan);
    expect(out.changes).toMatchObject([{ day: 3, name: "Colosseum", done: "swapped", sunset: sunsetOn("2026-12-17", COLOSSEUM) }]);
  });

  it("leaves a day with no date, and one they travel on, as the reply wrote them", () => {
    const edit = colosseumAtDusk();
    const undated = hoursOnEdits([edit], { destination: "Rome, Italy", days: dated([undefined, undefined]) });
    expect(undated.days[0]).toBe(edit);
    expect(undated).toMatchObject({ checked: 0, changes: [] });
    const travelling = hoursOnEdits([edit], plan, [2]);
    expect(travelling.days[0]).toBe(edit);
    expect(travelling.changes).toEqual([]);
  });

  it("keeps a stop named for its hour, as the plan's own step does: a look from outside", () => {
    const edit = day(2, [
      stop("Trevi Fountain", "landmark", "12:00", 45, TREVI),
      stop("Colosseum at sunset", "landmark", "16:15", 60, COLOSSEUM, "Watch the sunset over the Colosseum."),
    ]);
    const out = hoursOnEdits([edit], plan);
    expect(out.days[0]).toBe(edit);
    expect(out.changes).toEqual([]);
  });

  it("leaves a day whose visits keep their hours as it came", () => {
    const edit = day(2, [stop("Colosseum", "landmark", "10:00", 120, COLOSSEUM), stop("Pantheon", "landmark", "14:00", 60, PANTHEON)]);
    const out = hoursOnEdits([edit], plan);
    expect(out.days[0]).toBe(edit);
    expect(out).toMatchObject({ checked: 2, outside: 0, changes: [] });
  });

  it("gives no sunset when the place is still open when the sun sets", () => {
    // A tower open to 19:30: the sun sets long before it shuts.
    const hoursFor = (name: string | undefined) => (name === "Tower" ? { open: 9 * 60, close: 19 * 60 + 30 } : null);
    const edit = day(2, [
      stop("Trevi Fountain", "landmark", "12:00", 45, TREVI),
      stop("Tower", "landmark", "20:00", 60, COLOSSEUM, "Watch the sunset from the top."),
    ]);
    const out = hoursOnEdits([edit], plan, [], hoursFor);
    expect(out.changes).toEqual([
      { day: 2, name: "Tower", done: "swapped", start: "12:00", open: "09:00", close: "19:30", with: "Trevi Fountain" },
    ]);
  });
});

describe("the step's line in the change's log", () => {
  it("counts what it did, as the plan's own step does, and names at most five visits it left outside their hours", () => {
    expect(visitHoursLog({ checked: 3, outside: 1, moved: 1, shortened: 0, left: [] })).toEqual({
      visit_hours: { checked: 3, outside: 1, moved: 1, shortened: 0 },
    });
    const left = ["Colosseum", "Roman Forum", "Palatine Hill", "Pantheon", "Galleria Borghese", "Vatican Museums"].map((name) => `${name} (2026-12-16 17:30)`);
    expect(visitHoursLog({ checked: 6, outside: 6, moved: 0, shortened: 0, left })).toEqual({
      visit_hours: { checked: 6, outside: 6, moved: 0, shortened: 0, left: left.slice(0, 5) },
    });
  });

  it("has none when it checked no visit", () => {
    expect(visitHoursLog({ checked: 0, outside: 0, moved: 0, shortened: 0, left: [] })).toEqual({});
  });
});
