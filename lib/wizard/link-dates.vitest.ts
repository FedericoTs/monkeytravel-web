import { describe, expect, it } from "vitest";
import { linkDates, linkDatesChosen, linkTripDates } from "./link-dates";

/**
 * A link can carry the trip's own dates (?start=YYYY-MM-DD&end=YYYY-MM-DD): an event's guide sends the days the event
 * is on. The planner takes them only as a trip it would plan, and only while they are still ahead.
 */

describe("linkDates", () => {
  it("reads the days a link plans for", () => {
    expect(linkDates("2027-02-06", "2027-02-09")).toEqual({ start: "2027-02-06", end: "2027-02-09" });
  });

  it("takes a one-day trip, the start and the end the same day", () => {
    expect(linkDates("2027-01-06", "2027-01-06")).toEqual({ start: "2027-01-06", end: "2027-01-06" });
  });

  it("takes a trip as long as one destination's, and no longer", () => {
    expect(linkDates("2027-04-07", "2027-04-20")).toEqual({ start: "2027-04-07", end: "2027-04-20" });
    expect(linkDates("2027-04-07", "2027-04-21")).toBeNull();
  });

  it("counts the days across a month's end and a leap day", () => {
    expect(linkDates("2028-02-20", "2028-03-04")).toEqual({ start: "2028-02-20", end: "2028-03-04" });
    expect(linkDates("2028-02-20", "2028-03-05")).toBeNull();
  });

  it("is null when the end comes before the start", () => {
    expect(linkDates("2027-02-09", "2027-02-06")).toBeNull();
  });

  it("is null without both days", () => {
    expect(linkDates("2027-02-06", undefined)).toBeNull();
    expect(linkDates(undefined, "2027-02-09")).toBeNull();
    expect(linkDates("", "")).toBeNull();
  });

  it("is null for a day that isn't one", () => {
    expect(linkDates("2027-02-30", "2027-03-01")).toBeNull();
    expect(linkDates("2027-02-27", "2027-02-29")).toBeNull();
    expect(linkDates("2027-13-01", "2027-13-02")).toBeNull();
    expect(linkDates("2027-2-6", "2027-2-9")).toBeNull();
    expect(linkDates("06/02/2027", "09/02/2027")).toBeNull();
    expect(linkDates("2027-02-06T00:00", "2027-02-09")).toBeNull();
    expect(linkDates(" 2027-02-06", "2027-02-09")).toBeNull();
  });
});

describe("linkTripDates", () => {
  const event = { start: "2027-02-06", end: "2027-02-09" };

  it("opens the planner on the link's own dates while they are ahead", () => {
    expect(linkTripDates({ dates: event, days: null, month: null }, "2026-12-07")).toEqual(event);
  });

  it("still takes them on their first day", () => {
    expect(linkTripDates({ dates: event, days: null, month: null }, "2027-02-06")).toEqual(event);
  });

  it("lets the dates beat a length or a month the link also names", () => {
    expect(linkTripDates({ dates: event, days: 3, month: 3 }, "2026-12-07")).toEqual(event);
  });

  it("drops dates that have begun, and pencils the length or month instead", () => {
    expect(linkTripDates({ dates: event, days: null, month: null }, "2027-02-07")).toBeNull();
    expect(linkTripDates({ dates: event, days: 3, month: null }, "2027-02-07")).toEqual({ start: "2027-02-28", end: "2027-03-02" });
    expect(linkTripDates({ dates: event, days: null, month: 3 }, "2027-02-07")).toEqual({ start: "2027-03-15", end: "2027-03-19" });
  });

  it("pencils a length or a month as before when the link has no dates", () => {
    expect(linkTripDates({ dates: null, days: 4, month: null }, "2026-12-07")).toEqual({ start: "2026-12-28", end: "2026-12-31" });
    expect(linkTripDates({ dates: null, days: null, month: 3 }, "2026-12-07")).toEqual({ start: "2027-03-15", end: "2027-03-19" });
  });

  it("is null when the link names no time at all", () => {
    expect(linkTripDates({ dates: null, days: null, month: null }, "2026-12-07")).toBeNull();
  });
});

describe("linkDatesChosen", () => {
  const run = { start: "2027-06-02", end: "2027-06-06" };

  it("takes a long-weekend page's days as the reader's own when the planner opens on them", () => {
    expect(linkDatesChosen("bridge", run, { ...run })).toBe(true);
  });

  it("leaves an event's days, and any other link's, pencilled", () => {
    for (const from of [null, undefined, "", "article", "planner", "trip", "Bridge"]) {
      expect(linkDatesChosen(from, run, { ...run }), String(from)).toBe(false);
    }
  });

  it("leaves them pencilled when the planner opened on other days", () => {
    expect(linkDatesChosen("bridge", run, { start: "2027-06-03", end: "2027-06-06" })).toBe(false);
    expect(linkDatesChosen("bridge", run, { start: "2027-06-02", end: "2027-06-05" })).toBe(false);
    expect(linkDatesChosen("bridge", run, null)).toBe(false);
    expect(linkDatesChosen("bridge", null, { ...run })).toBe(false);
    expect(linkDatesChosen("bridge", null, null)).toBe(false);
  });
});
