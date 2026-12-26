/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { buildPrompt } from "./edit-prompt";
import { listedHoursLines, type HoursDay } from "./listed-hours";

/**
 * Asked for a place at sunset, a reply planned the visit after the place's last entry: the model had no hours to plan
 * by. The prompt now gives the hours we list for the places the message names, on the trip's days.
 */

const HEADER =
  "Opening hours we list for places this message names, in local time: a visit there starts by the last entry and ends by closing, and none is on a day it is closed.";

/** A Tuesday to a Thursday in winter. */
const ROME: HoursDay[] = [
  { day: 1, place: "Rome, Italy", date: "2026-12-15" },
  { day: 2, place: "Rome, Italy", date: "2026-12-16" },
  { day: 3, place: "Rome, Italy", date: "2026-12-17" },
];

describe("listedHoursLines", () => {
  it("gives the winter hours and last entry of a place the message names, in the words it used", () => {
    expect(listedHoursLines("On day 2 add the Colosseum for the sunset", ROME)).toBe(
      `${HEADER}\n- "Colosseum" (Rome, Italy): every day of the trip: 08:30 to 16:30, last entry 15:30.\n`,
    );
  });

  it("says nothing of a last entry for a place that has none", () => {
    expect(listedHoursLines("visit St Peter's Basilica on day 1", ROME)).toBe(
      `${HEADER}\n- "St Peter's Basilica" (Rome, Italy): every day of the trip: 07:00 to 19:00.\n`,
    );
  });

  it("says which days it is shut, and gives a day's own hours", () => {
    // Shut on Mondays.
    const fromMonday: HoursDay[] = [
      { day: 1, place: "Rome, Italy", date: "2026-12-14" },
      { day: 2, place: "Rome, Italy", date: "2026-12-15" },
      { day: 3, place: "Rome, Italy", date: "2026-12-16" },
    ];
    expect(listedHoursLines("add the Galleria Borghese", fromMonday)).toBe(
      `${HEADER}\n- "Galleria Borghese" (Rome, Italy): Day 1: closed; Days 2, 3: 09:00 to 19:00, last entry 17:45.\n`,
    );
    // Shorter hours on Christmas Eve, shut on Christmas Day.
    const christmas: HoursDay[] = [
      { day: 1, place: "Rome, Italy", date: "2026-12-23" },
      { day: 2, place: "Rome, Italy", date: "2026-12-24" },
      { day: 3, place: "Rome, Italy", date: "2026-12-25" },
    ];
    expect(listedHoursLines("which day for the Capitoline Museums?", christmas)).toBe(
      `${HEADER}\n- "Capitoline Museums" (Rome, Italy): Day 1: 09:30 to 19:30, last entry 18:30; Day 2: 09:30 to 14:00, last entry 13:00; Day 3: closed.\n`,
    );
  });

  it("gives only the days spent in the place's city, and never every day when one isn't dated", () => {
    const withFlorence: HoursDay[] = [
      { day: 1, place: "Rome", date: "2026-12-15" },
      { day: 2, place: "Rome", date: "2026-12-16" },
      { day: 3, place: "Florence", date: "2026-12-17" },
    ];
    expect(listedHoursLines("add the Colosseum", withFlorence)).toBe(
      `${HEADER}\n- "Colosseum" (Rome): Days 1, 2: 08:30 to 16:30, last entry 15:30.\n`,
    );
    const lastUndated: HoursDay[] = [...ROME.slice(0, 2), { day: 3, place: "Rome, Italy", date: null }];
    expect(listedHoursLines("add the Colosseum", lastUndated)).toBe(
      `${HEADER}\n- "Colosseum" (Rome, Italy): Days 1, 2: 08:30 to 16:30, last entry 15:30.\n`,
    );
  });

  it("gives nothing for a place in another city, a name another place shares, or a message naming none", () => {
    const paris: HoursDay[] = [{ day: 1, place: "Paris, France", date: "2026-12-15" }];
    expect(listedHoursLines("add the Colosseum", paris)).toBe("");
    expect(listedHoursLines("add the Colosseo Quadrato on day 2", ROME)).toBe("");
    expect(listedHoursLines("add a gelato stop on day 2", ROME)).toBe("");
  });

  it("gives nothing on a trip with no dates, or for a place we list only the days it is shut", () => {
    const undated: HoursDay[] = ROME.map((d) => ({ ...d, date: null }));
    expect(listedHoursLines("add the Colosseum", undated)).toBe("");
    // Shut on Fridays, with no clock hours: day 2 is a Friday.
    const agra: HoursDay[] = [
      { day: 1, place: "Agra", date: "2026-12-17" },
      { day: 2, place: "Agra", date: "2026-12-18" },
    ];
    expect(listedHoursLines("add the Taj Mahal on day 2", agra)).toBe("");
  });

  it("gives six places at most", () => {
    const lines = listedHoursLines(
      "Add the Colosseum, the Pantheon, the Vatican Museums, the Galleria Borghese, the Capitoline Museums, Castel Sant'Angelo and St Peter's Basilica",
      ROME,
    )
      .split("\n")
      .filter((line) => line.startsWith("- "));
    expect(lines).toHaveLength(6);
    expect(lines.join("\n")).not.toContain("St Peter's Basilica");
  });
});

describe("the assistant's prompt", () => {
  const day = (day_number: number, city?: string) => ({ day_number, ...(city ? { city } : {}), activities: [] });
  const input = {
    message: "On day 2 add the Colosseum for the sunset",
    destination: "Rome, Italy",
    tripTitle: "Rome",
    days: [day(1), day(2), day(3)] as unknown as ItineraryDay[],
    startDate: "2026-12-15",
    locale: "en",
  };

  it("gives the hours under the traveller's message, dated from the trip's start", () => {
    expect(buildPrompt(input)).toContain(
      `Traveller's new message: "On day 2 add the Colosseum for the sunset"\n${HEADER}\n- "Colosseum" (Rome, Italy): every day of the trip: 08:30 to 16:30, last entry 15:30.\n\nFirst work out what the traveller actually wants`,
    );
  });

  it("reads each day's city on a trip to more than one", () => {
    const days = [day(1, "Rome"), day(2, "Rome"), day(3, "Florence")] as unknown as ItineraryDay[];
    expect(buildPrompt({ ...input, destination: "Rome and Florence", days })).toContain(
      `\n- "Colosseum" (Rome): Days 1, 2: 08:30 to 16:30, last entry 15:30.\n\nFirst work out`,
    );
  });

  it("is as it was when the message names no listed place", () => {
    expect(buildPrompt({ ...input, message: "add a gelato stop on day 2" })).toContain(
      `Traveller's new message: "add a gelato stop on day 2"\n\nFirst work out what the traveller actually wants`,
    );
  });
});
