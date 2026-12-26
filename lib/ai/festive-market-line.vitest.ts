import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { buildPrompt } from "@/lib/ai/assistant/edit-prompt";
import { festiveMarketLine } from "./festive-markets";

const days = (...dates: string[]) => dates.map((date, i) => ({ day_number: i + 1, date, activities: [] })) as unknown as ItineraryDay[];
const ask = "Add a Christmas market";

describe("what the assistant is told about the season when a Christmas market is asked for", () => {
  it.each([
    ["in the middle of January", ["2027-01-16", "2027-01-17"]],
    ["the day after Epiphany", ["2027-01-07"]],
    ["in summer", ["2027-07-01", "2027-07-02"]],
    ["before the first ones open", ["2027-11-13"]],
  ])("none is open %s", (_, dates) => {
    expect(festiveMarketLine(ask, days(...dates))).toMatch(/^\n\(No Christmas market is open on this trip's dates: .* add none, and don't offer another market or food hall as one\.\)$/);
  });

  it.each([
    ["after Christmas", ["2026-12-28", "2026-12-29"], "Days 1, 2"],
    ["up to Epiphany", ["2027-01-06", "2027-01-07"], "Day 1"],
    ["in mid-November", ["2027-11-13", "2027-11-14"], "Day 2"],
  ])("a few are open %s, and only the best-known one is added", (_, dates, on) => {
    expect(festiveMarketLine(ask, days(...dates))).toContain(`Add one only on ${on}, and only the city's best-known market that stays open that late`);
  });

  it("names the days of the season when only some are in it", () => {
    expect(festiveMarketLine(ask, days("2026-12-21", "2026-12-22", "2026-12-23"))).toBe("\n(Christmas markets are open on Days 1, 2 of this trip. On the other days most are closed.)");
  });

  it.each([
    ["the whole trip is in season", ask, days("2026-12-12", "2026-12-13")],
    ["they speak of something else", "Add a food market", days("2027-01-16")],
    ["the trip has no dates", ask, [{ day_number: 1, activities: [] }] as unknown as ItineraryDay[]],
    ["one day has no date", ask, [...days("2027-01-16"), { day_number: 2, activities: [] } as unknown as ItineraryDay]],
  ])("is nothing when %s", (_, message, trip) => {
    expect(festiveMarketLine(message, trip)).toBe("");
  });

  it("reads the ask in the other languages", () => {
    for (const said of ["aggiungi un mercatino di Natale", "añade un mercado de Navidad", "adicione um mercado de Natal"]) {
      expect(festiveMarketLine(said, days("2027-01-16"))).toContain("No Christmas market is open");
    }
  });

  it("goes with the trip's dates in the instructions", () => {
    const input = { message: ask, days: days("2027-01-16"), destination: "Rome, Italy", tripTitle: "Rome", startDate: "2027-01-16", locale: "en" };
    expect(buildPrompt(input)).toContain("No Christmas market is open on this trip's dates");
    expect(buildPrompt({ ...input, message: "make it less packed" })).not.toContain("Christmas market");
  });
});
