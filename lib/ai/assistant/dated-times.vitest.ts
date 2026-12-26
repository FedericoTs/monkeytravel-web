import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { datedTimes, datedTimesLine } from "./dated-times";
import { buildPrompt } from "./edit-prompt";

const days = [16, 17, 18, 19].map((d, i) => ({ day_number: i + 1, date: `2027-05-${d}`, activities: [] })) as unknown as ItineraryDay[];
const read = (message: string) => datedTimes(message, days).map((t) => `Day ${t.day} ${t.time}`);

describe("times told with a date of the trip", () => {
  it.each([
    ["opera at 20 on 16th and 19 at 17th", ["Day 1 20:00", "Day 2 19:00"]],
    ["concert 17th at 7pm and another one the 19th at 6.30 pm", ["Day 2 19:00", "Day 4 18:30"]],
    ["theatre 18th at 20 and a tour 19 on 16th", ["Day 3 20:00", "Day 1 19:00"]],
    ["dinner at 8 p.m. on the 18th", ["Day 3 20:00"]],
    ["a tour at 12 am on 16th", ["Day 1 00:00"]],
    ["teatro il 16 alle 19 e il 17 alle ore 18", ["Day 1 19:00", "Day 2 18:00"]],
    ["teatro el 16 a las 19:30", ["Day 1 19:30"]],
    ["teatro no dia 18 às 21", ["Day 3 21:00"]],
  ])("reads %j", (message, wanted) => {
    expect(read(message)).toEqual(wanted);
  });

  it("leaves an hour that could be morning or evening as said", () => {
    expect(read("theatre at 7 on 17th")).toEqual(["Day 2 7"]);
    expect(read("theatre at 7.30 on 17th")).toEqual(["Day 2 7:30"]);
  });

  it.each([
    ["a date outside the trip", "opera at 20 on 25th"],
    ["a street", "dinner at 19 on 17th street"],
    ["a price", "tickets for €19 on 17th"],
    ["no time", "opera on the 17th"],
    ["no such hour", "room 25 on 17th"],
    ["no such minute", "19:75 on 17th"],
    ["no such half", "19 pm on 17th"],
    ["two numbers and no date", "19 or 20 at the opera"],
  ])("reads nothing in %s", (_, message) => {
    expect(read(message)).toEqual([]);
  });

  it("counts from the trip's first date when the days have none, and leaves out a date on two days", () => {
    const undated = days.map(({ day_number }) => ({ day_number, activities: [] })) as unknown as ItineraryDay[];
    expect(datedTimes("opera at 20 on 17th", undated, "2027-05-16")).toEqual([{ said: "20 on 17th", day: 2, time: "20:00" }]);
    expect(datedTimes("opera at 20 on 17th", undated)).toEqual([]);
    const twice = [...days, { day_number: 5, date: "2027-06-17", activities: [] }] as unknown as ItineraryDay[];
    expect(datedTimes("opera at 20 on 17th", twice)).toEqual([]);
  });

  it("stands under the message the model gets", () => {
    const input = { message: "opera at 20 on 16th and 19 at 17th", destination: "Prague, Czechia", tripTitle: "Prague", days, startDate: "2027-05-16", locale: "en" };
    expect(buildPrompt(input)).toContain(`and 19 at 17th"\n(In it, "20 on 16th" is 20:00 on Day 1, "19 at 17th" is 19:00 on Day 2.)\n`);
  });

  it("says the reading in one line, or nothing", () => {
    expect(datedTimesLine(datedTimes("opera at 20 on 16th and 7 at 17th", days))).toBe(`\n(In it, "20 on 16th" is 20:00 on Day 1, "7 at 17th" is 7 o'clock on Day 2.)`);
    expect(datedTimesLine([])).toBe("");
  });
});
