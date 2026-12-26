import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { buildPrompt } from "./edit-prompt";
import { writtenDays, writtenDaysLines } from "./written-days";

const days = Array.from({ length: 6 }, (_, i) => ({ day_number: i + 1, date: `2027-04-0${i + 3}`, activities: [] })) as unknown as ItineraryDay[];
const read = (message: string) => writtenDays({ message, days }).map((w) => w.day);

describe("the days of a plan they wrote", () => {
  it.each([
    ["by day, one to a line", "Day 1: Colosseum\nDay 2: Vatican\nDay 3: Trastevere", [1, 2, 3]],
    ["by day, run together", "Day 1 - Colosseum, Forum Day 2 - Vatican Day 4 - Tivoli", [1, 2, 4]],
    ["by date", "Here's my plan Apr 3 - Colosseum Apr 4 - Vatican Apr 5 - Tivoli Apr 6 - Ostia", [1, 2, 3, 4]],
    ["with the weekday", "Day 1 (Saturday): Colosseum Day 2 (Sunday): Vatican Day 3 (Monday): Tivoli", [1, 2, 3]],
    ["in Italian", "Giorno 1: Colosseo Giorno 2: Vaticano Giorno 3: Tivoli", [1, 2, 3]],
    ["in Spanish", "Día 3: Tivoli Día 1: Coliseo Día 2: Vaticano Día 1: cena", [1, 2, 3]],
  ])("are read %s", (_, message, wanted) => {
    expect(read(message)).toEqual(wanted);
  });

  it.each([
    ["two days' changes", "Day 1: add a gelato. Day 2: start later"],
    ["days named in passing", "move the Vatican from day 1 to day 2 and keep day 3 free"],
    ["spans", "Apr 3 - Apr 4 in the centre, Apr 5 - 6 by the sea, day 5 - day 6 in Tivoli"],
    ["days the trip doesn't have", "Day 7: Pompeii Day 8: Capri Day 9: Naples"],
    ["no days", "make it less packed"],
    ["headings with nothing under them", "Day 1: Colosseum Day 2: Vatican Day 3:"],
  ])("are none in %s", (_, message) => {
    expect(read(message)).toEqual([]);
  });

  it("go to the model by the trip's days, each with what they wrote on it", () => {
    const message = "Apr 5 - Tivoli,  Ostia Apr 3 - Colosseum Apr 4 - Castel Sant'Angelo Apr 3 - dinner in Trastevere";
    const lines = [
      "",
      "(It is a plan of their own. By the trip's days:",
      "Day 1: colosseum dinner in trastevere",
      "Day 2: castel sant angelo",
      "Day 3: tivoli, ostia",
      "Put each day's places on that day.)",
    ].join("\n");
    expect(writtenDaysLines(writtenDays({ message, days }))).toBe(lines);
    expect(writtenDaysLines([])).toBe("");
    const prompt = buildPrompt({ message, days, destination: "Rome, Italy", tripTitle: "Rome", startDate: "2027-04-03", locale: "en" });
    expect(prompt).toContain(`in Trastevere"${lines}\n`);
  });
});
