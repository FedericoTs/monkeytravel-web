import { describe, expect, it } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import { dayTripsOnEdits } from "./day-trip-edits";

/**
 * Asked for more days with day trips, a reply had a day about 100 km out with a ride there and dinner back in town,
 * no way back between, and another with no ride at all. A new plan's days get theirs (lib/ai/day-trips.ts); a changed
 * day now does too.
 */

const at = (lat: number, lng: number) => ({ lat, lng });
const stop = (start_time: string, name: string, coordinates: { lat: number; lng: number }, duration_minutes = 60, type = "landmark") =>
  ({ name, type, start_time, duration_minutes, location: "Lisbon", coordinates }) as unknown as Activity;
const away = (start_time: string, name: string, coordinates: { lat: number; lng: number }, duration_minutes = 60, type = "landmark") =>
  ({ name, type, start_time, duration_minutes, location: "Évora", coordinates }) as unknown as Activity;
const ride = (start_time: string, name: string, duration_minutes: number) =>
  ({ name, type: "transport", transport_mode: "train", start_time, duration_minutes }) as unknown as Activity;
const names = (activities: Activity[]) => activities.map((a) => `${a.start_time} ${a.name}`);

const RAMIRO = stop("19:30", "Cervejaria Ramiro", at(38.7206, -9.1355), 120, "restaurant");
const days = [
  { day_number: 1, date: "2027-03-01", activities: [stop("10:00", "Belém Tower", at(38.6916, -9.216), 90), stop("12:00", "Jerónimos Monastery", at(38.6979, -9.2068), 90)] },
  { day_number: 2, date: "2027-03-02", activities: [stop("10:00", "São Jorge Castle", at(38.7139, -9.1335), 120), stop("13:00", "Time Out Market", at(38.7069, -9.1459), 60, "restaurant")] },
  { day_number: 3, date: "2027-03-03", activities: [stop("10:00", "Gulbenkian Museum", at(38.7375, -9.154), 120), stop("14:00", "LX Factory", at(38.7036, -9.1784), 120)] },
  { day_number: 4, date: "2027-03-04", activities: [stop("10:00", "Praça do Comércio", at(38.7075, -9.1364)), stop("11:30", "Lisbon Cathedral", at(38.7099, -9.1335))] },
  { day_number: 5, date: "2027-03-05", activities: [stop("10:00", "Lisbon Oceanarium", at(38.7635, -9.0937), 120), stop("13:00", "Time Out Market", at(38.7069, -9.1459), 60, "restaurant")] },
] as unknown as ItineraryDay[];
const plan = { days, destination: "Lisbon, Portugal" };
const opts = { currency: "EUR", language: "en" };

/** A day in Évora, about 110 km out: its stops, with the reply's own ride there first when it wrote one. */
const evora = (rideThere: boolean) => [
  ...(rideThere ? [ride("08:00", "Train to Évora", 95)] : []),
  away("10:00", "Roman Temple of Évora", at(38.5726, -7.9072)),
  away("11:15", "Évora Cathedral", at(38.5711, -7.9071)),
  away("12:30", "Lunch on Praça do Giraldo", at(38.5713, -7.9093), 90, "restaurant"),
  away("14:30", "Chapel of Bones", at(38.5686, -7.9086)),
  RAMIRO,
];

describe("a changed day out of town", () => {
  it("with a ride there and none back gets the ride back after its last stop out there, before dinner in town", () => {
    const edit = { day_number: 4, summary: "A day in Évora", activities: evora(true) };
    const out = dayTripsOnEdits([edit], plan, opts);
    expect(names(out.days[0].activities)).toEqual([
      "08:00 Train to Évora",
      "10:00 Roman Temple of Évora",
      "11:15 Évora Cathedral",
      "12:30 Lunch on Praça do Giraldo",
      "14:30 Chapel of Bones",
      "15:45 Train to Lisbon",
      "19:30 Cervejaria Ramiro",
    ]);
    expect(out.days[0]).toMatchObject({ day_number: 4, summary: "A day in Évora" });
    expect(out.days[0].activities[5]).toMatchObject({ type: "transport" });
    expect(out).toMatchObject({ found: 1, added: 1 });
  });

  it("on a new day of a longer trip, with no ride at all, gets its rides there and back", () => {
    const edits = [
      { day_number: 6, activities: evora(false) },
      { day_number: 7, activities: [stop("10:00", "Praça do Comércio", at(38.7075, -9.1364))] },
    ];
    const out = dayTripsOnEdits(edits, plan, { ...opts, tripLength: 7 });
    const [six] = out.days;
    expect(six.activities[0]).toMatchObject({ name: "Train to Évora", type: "transport" });
    expect(names(six.activities).slice(1, 6)).toEqual([
      "10:00 Roman Temple of Évora",
      "11:15 Évora Cathedral",
      "12:30 Lunch on Praça do Giraldo",
      "14:30 Chapel of Bones",
      "15:45 Train to Lisbon",
    ]);
    expect(out.days[1]).toBe(edits[1]);
    expect(out).toMatchObject({ found: 1, added: 1 });
  });

  it("on a longer trip whose last new day comes in a later reply: the day before it isn't the last", () => {
    const out = dayTripsOnEdits([{ day_number: 6, activities: evora(false) }], plan, { ...opts, tripLength: 7, leaving: true });
    expect(out).toMatchObject({ found: 1, added: 1 });
  });
});

describe("what stays as it came", () => {
  it("a change that goes nowhere far, and a day out of town the change didn't touch", () => {
    const inPlan = days.map((d) => (d.day_number === 3 ? { ...d, activities: evora(false) } : d));
    const edit = { day_number: 2, activities: [stop("10:00", "São Jorge Castle", at(38.7139, -9.1335), 120)] };
    const out = dayTripsOnEdits([edit], { ...plan, days: inPlan }, opts);
    expect(out.days[0]).toBe(edit);
    expect(out).toMatchObject({ found: 0, added: 0 });
  });

  it("a day they travel on: the times they gave hold it", () => {
    const edit = { day_number: 4, activities: evora(true) };
    const out = dayTripsOnEdits([edit], plan, { ...opts, travelDays: [4] });
    expect(out.days[0]).toBe(edit);
    expect(out).toMatchObject({ found: 0, added: 0 });
  });

  it("a trip through several cities: each day is in its own city", () => {
    const cities = days.map((d) => ({ ...d, city: "Lisbon" }));
    const edit = { day_number: 4, activities: evora(true) };
    expect(dayTripsOnEdits([edit], { ...plan, days: cities }, opts).days[0]).toBe(edit);
  });

  it("a last day out of town when they leave that day at a time they gave: it may be the way home", () => {
    const edit = { day_number: 5, activities: evora(false) };
    expect(dayTripsOnEdits([edit], plan, opts)).toMatchObject({ found: 1, added: 1 });
    const leaving = dayTripsOnEdits([edit], plan, { ...opts, leaving: true });
    expect(leaving.days[0]).toBe(edit);
    expect(leaving).toMatchObject({ found: 0, added: 0 });
  });
});
