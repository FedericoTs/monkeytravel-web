import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { asksForShorterTrip, dropsFirstDate } from "./fewer-days";

/** Seven days, 14 to 20 February. */
const days = Array.from({ length: 7 }, (_, i) => ({ day_number: i + 1, date: `2027-02-${14 + i}`, activities: [] })) as unknown as ItineraryDay[];
const ask = (message: string, last?: string) => ({ message, days, startDate: "2027-02-14", history: last ? [{ role: "assistant" as const, text: last }] : [] });
const WHICH = "February 14 to February 20 is 7 days and 6 nights, so the trip keeps all 7 days. To make it shorter, tell me which day to take out.";

describe("asksForShorterTrip", () => {
  it.each([
    "take out 16 feb",
    "Remove the 16th of February",
    "quita el 16 de febrero",
    "togli il 16 febbraio",
    "tira 16 de fevereiro",
    "we don't need day 3",
  ])("hears a day of the trip taken out, by its date too: %s", (text) => {
    expect(asksForShorterTrip(ask(text), 6)).toBe(true);
  });

  it("hears a date outside the trip as no day of it", () => {
    expect(asksForShorterTrip(ask("take out 16 march"), 6)).toBe(false);
  });

  it.each(["16 feb", "Feb 16", "the 16 feb please", "day 3", "il giorno 3"])("takes a day alone as the answer to which one: %s", (text) => {
    expect(asksForShorterTrip(ask(text, WHICH), 6)).toBe(true);
    expect(asksForShorterTrip(ask(text), 6)).toBe(false);
    expect(asksForShorterTrip(ask(text, "Your plan is ready."), 6)).toBe(false);
  });

  it("takes no change on a day as that answer", () => {
    expect(asksForShorterTrip(ask("add dinner with a view on 16 feb", WHICH), 6)).toBe(false);
  });

  it("still takes a yes to fewer days offered", () => {
    expect(asksForShorterTrip(ask("yes", "Would you like me to remove the last day?"), 6)).toBe(true);
    expect(asksForShorterTrip(ask("yes", "Would you like a museum?"), 6)).toBe(false);
  });

  it.each(["we fly home on 18 February", "volvemos el 18 de febrero", "ritorno il 18 febbraio", "voltamos em 18 de fevereiro", "we're there until Feb 18"])(
    "hears the trip's new last day, and only a trip that ends on it: %s",
    (text) => {
      expect(asksForShorterTrip(ask(text), 5)).toBe(true);
      expect(asksForShorterTrip(ask(text), 6)).toBe(false);
      expect(asksForShorterTrip(ask(text))).toBe(true);
    },
  );

  it("hears no shorter trip in the last day it already has", () => {
    expect(asksForShorterTrip(ask("we fly home on 20 February"))).toBe(false);
    expect(asksForShorterTrip(ask("count, it's 6"), 6)).toBe(false);
  });

  it("reads the dates from the trip's start when the days have none", () => {
    const undated = days.map((d) => ({ ...d, date: "" })) as unknown as ItineraryDay[];
    expect(asksForShorterTrip({ ...ask("take out 16 feb"), days: undated }, 6)).toBe(true);
    expect(asksForShorterTrip({ ...ask("take out 16 feb"), days: undated, startDate: undefined }, 6)).toBe(false);
  });
});

describe("dropsFirstDate", () => {
  it("knows the first date taken out, asked or answered", () => {
    expect(dropsFirstDate(ask("take out 14 feb"))).toBe(true);
    expect(dropsFirstDate(ask("14 feb", WHICH))).toBe(true);
  });

  it("knows no other: a later date, two dates, the first day by its number, or a plan on it", () => {
    expect(dropsFirstDate(ask("take out 16 feb"))).toBe(false);
    expect(dropsFirstDate(ask("take out 14 feb and 16 feb"))).toBe(false);
    expect(dropsFirstDate(ask("remove day 1"))).toBe(false);
    expect(dropsFirstDate(ask("14 feb"))).toBe(false);
    expect(dropsFirstDate(ask("we land at noon on 14 feb"))).toBe(false);
  });
});
