import { describe, expect, it, vi } from "vitest";
import { tripPrefillForPost, tripsNewHrefForPost } from "./trip-prefill";

/**
 * An event's days say both how long and when, so a guide with them sends no length or month beside them. No event
 * guide's name holds a month today; this pretends a month's guide is one, so the rule holds when one does.
 */
vi.mock("./event-dates", () => ({
  EVENT_GUIDES: ["where-to-go-in-march"],
  eventDates: (slug: string, today: string) => ({
    all: slug === "where-to-go-in-march" && "2027-03-20" >= today ? { start: "2027-03-20", end: "2027-03-23" } : null,
    ranked: new Map(),
  }),
}));

describe("an event's guide whose name holds a month", () => {
  it("sends the event's days and no month", () => {
    const prefill = tripPrefillForPost("where-to-go-in-march", "2026-12-01");
    expect(prefill.dates).toEqual({ start: "2027-03-20", end: "2027-03-23" });
    expect(prefill.month).toBeUndefined();
    expect(prefill.days).toBeUndefined();
    expect(tripsNewHrefForPost("where-to-go-in-march", null, "2026-12-01")).toBe(
      "/trips/new?start=2027-03-20&end=2027-03-23",
    );
  });

  it("sends the month once the event has begun", () => {
    expect(tripPrefillForPost("where-to-go-in-march", "2027-03-21").month).toBe(3);
  });
});
