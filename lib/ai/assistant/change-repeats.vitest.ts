import { describe, it, expect } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { changeRepeats, withChangeReplacements, type ChangeRepeat } from "./change-repeats";
import { repeatQuestion } from "@/lib/ai/repeated-meals";

const pin = (lat: number, lng: number) => ({ lat, lng });
const stop = (name: string, start_time: string, type: string, coordinates = pin(38.7139, -9.1335), more: Partial<Activity> = {}) =>
  ({ name, start_time, duration_minutes: 90, type, coordinates, ...more }) as Activity;
const castle = stop("Castelo de São Jorge", "10:00", "attraction", pin(38.7139, -9.1335));
const factory = stop("LX Factory", "15:00", "attraction", pin(38.7033, -9.1784));
const ramiro = (start = "19:30", more: Partial<Activity> = {}) => stop("Cervejaria Ramiro", start, "restaurant", pin(38.7206, -9.1355), more);
const day = (n: number, activities: Activity[], more: Partial<ItineraryDay> = {}) =>
  ({ day_number: n, date: `2027-05-0${n}`, activities, ...more }) as ItineraryDay;
const edit = (n: number, activities: Activity[], more: Partial<DayEdit> = {}): DayEdit => ({ day_number: n, summary: "", activities, ...more });
const plan = [day(1, [castle]), day(2, [stop("Torre de Belém", "10:00", "attraction", pin(38.6916, -9.216))]), day(3, [factory])];
const opts = { destination: "Lisbon, Portugal", said: "add lunch and dinner every day" };
const found = (list: ChangeRepeat[]) => list.map((r) => `${r.name} on ${r.day} (stays on ${r.keptOn}), near ${r.near} at ${r.start_time} on ${r.date}`);

describe("changeRepeats", () => {
  it("finds a restaurant the change put on two of its days, near the stop before the later one", () => {
    const edits = [edit(1, [castle, ramiro()]), edit(3, [factory, ramiro()])];
    expect(found(changeRepeats(plan, edits, opts))).toEqual(["Cervejaria Ramiro on 3 (stays on 1), near LX Factory at 19:30 on 2027-05-03"]);
    expect(changeRepeats(plan, edits, opts)[0]).toMatchObject({ at: { lat: 38.7033, lng: -9.1784 }, city: "Lisbon, Portugal" });
  });

  it("keeps the visit a day already had, even when the change's own comes first", () => {
    const had = [day(1, [castle]), plan[1], day(3, [factory, ramiro()])];
    const edits = [edit(1, [castle, ramiro()]), edit(3, [factory, ramiro()])];
    expect(found(changeRepeats(had, edits, opts))).toEqual(["Cervejaria Ramiro on 1 (stays on 3), near Castelo de São Jorge at 19:30 on 2027-05-01"]);
  });

  it("finds a copy of a day the change leaves as it was, but not of a day it still has to come to", () => {
    const had = [day(1, [castle, ramiro()]), plan[1], day(3, [factory])];
    const edits = [edit(3, [factory, ramiro()])];
    expect(found(changeRepeats(had, edits, opts))).toEqual(["Cervejaria Ramiro on 3 (stays on 1), near LX Factory at 19:30 on 2027-05-03"]);
    expect(changeRepeats(had, edits, { ...opts, later: [1] })).toEqual([]);
  });

  it("leaves the one they asked for by its time or its link", () => {
    const had = [day(1, [castle, ramiro()]), plan[1], day(3, [factory])];
    const edits = [edit(3, [factory, ramiro()])];
    expect(changeRepeats(had, edits, { ...opts, said: "Abendessen am 3. Tag um 19:30" })).toEqual([]);
    expect(changeRepeats(had, edits, { ...opts, said: "hier: https://tables.example/lissabon/ramiro-cervejaria" })).toEqual([]);
    expect(changeRepeats(had, edits, { ...opts, said: "Abendessen am 3. Tag um 20:30" })).toHaveLength(1);
  });

  it("leaves a repeat the days already had", () => {
    const had = [day(1, [castle, ramiro()]), plan[1], day(3, [factory, ramiro()])];
    expect(changeRepeats(had, [edit(1, [castle, ramiro()]), edit(3, [factory, ramiro()])], opts)).toEqual([]);
  });

  it("leaves places people go back to: a café, a market, the hotel's breakfast, a place of worship", () => {
    const daily = (start: string) => [
      stop("Breakfast at the hotel", "08:00", "restaurant"),
      stop("Café A Brasileira", "09:00", "cafe"),
      stop("Sinagoga Shaaré Tikvá", "11:00", "attraction", pin(38.7205, -9.1497)),
      stop("Mercado da Ribeira", start, "market", pin(38.7069, -9.146)),
    ];
    expect(changeRepeats(plan, [edit(1, daily("13:00")), edit(3, daily("13:00"))], opts)).toEqual([]);
  });

  it("leaves a restaurant they named, but a word of their ask isn't a name", () => {
    const edits = [edit(1, [castle, ramiro()]), edit(3, [factory, ramiro()])];
    expect(changeRepeats(plan, edits, { ...opts, said: "dinner at Cervejaria Ramiro every day" })).toEqual([]);
    // Named by its own words: the city in its name needn't be said.
    const hall = (s: string) => stop("Time Out Market Lisboa", s, "food", pin(38.7069, -9.146));
    expect(changeRepeats(plan, [edit(1, [castle, hall("13:00")]), edit(3, [factory, hall("13:00")])], { ...opts, said: "lunch at Time Out Market every day" })).toEqual([]);
    const restaurante = (s: string) => stop("Restaurante Ramiro", s, "restaurant", pin(38.7206, -9.1355));
    const pt = [edit(1, [castle, restaurante("19:30")]), edit(3, [factory, restaurante("19:30")])];
    expect(found(changeRepeats(plan, pt, { ...opts, said: "Sugira restaurantes para todos os dias no almoço e jantar." }))).toEqual([
      "Restaurante Ramiro on 3 (stays on 1), near LX Factory at 19:30 on 2027-05-03",
    ]);
  });

  // A chain with a table in each city of a route is the same name twice to the traveller who asked for places to eat
  // (a live every-day ask put one Lisbon chef's restaurant in Porto on day 8 and in Lisbon on day 14).
  it("finds a chain in another city of the route, looking near that city's stop", () => {
    const ribeira = stop("Ribeira", "10:00", "attraction", pin(41.1405, -8.6131));
    const chain = (s: string, at: { lat: number; lng: number }) => stop("Cantinho do Avillez", s, "restaurant", at);
    const route = [day(1, [castle], { city: "Lisbon" }), day(2, [ribeira], { city: "Porto" })];
    const edits = [edit(1, [castle, chain("19:30", pin(38.7107, -9.1424))]), edit(2, [ribeira, chain("20:00", pin(41.1424, -8.6118))])];
    expect(found(changeRepeats(route, edits, opts))).toEqual(["Cantinho do Avillez on 2 (stays on 1), near Ribeira at 20:00 on 2027-05-02"]);
    expect(changeRepeats(route, edits, opts)[0]).toMatchObject({ city: "Porto", at: { lat: 41.1405, lng: -8.6131 } });
  });

  it("leaves a second meal on the same day", () => {
    expect(changeRepeats(plan, [edit(1, [castle, ramiro("13:00"), ramiro("19:30")])], opts)).toEqual([]);
  });

  it("never takes a fixed plan's place: the change's own visit is the one that goes", () => {
    const booked = ramiro("19:30", { locked: true } as Partial<Activity>);
    expect(found(changeRepeats(plan, [edit(1, [castle, ramiro()]), edit(3, [factory, booked])], opts))).toEqual([
      "Cervejaria Ramiro on 1 (stays on 3), near Castelo de São Jorge at 19:30 on 2027-05-01",
    ]);
  });

  it("leaves a repeat with no pin to look near", () => {
    const loose = (s: string) => ({ ...ramiro(s), coordinates: undefined }) as unknown as Activity;
    const unpinned = { ...factory, coordinates: undefined } as unknown as Activity;
    expect(changeRepeats(plan, [edit(1, [castle, ramiro()]), edit(3, [unpinned, loose("19:30")])], opts)).toEqual([]);
  });

  it("names a new day by its number, the dates being the trip's", () => {
    const edits = [edit(3, [factory, ramiro()]), edit(4, [stop("Oceanário", "10:00", "attraction", pin(38.7635, -9.0937)), ramiro()])];
    expect(found(changeRepeats(plan, edits, opts))).toEqual(["Cervejaria Ramiro on 4 (stays on 3), near Oceanário at 19:30 on day 4"]);
  });
});

describe("withChangeReplacements", () => {
  const edits = [edit(1, [castle, ramiro()]), edit(3, [factory, ramiro()])];
  const wanted = changeRepeats(plan, edits, opts);
  const answer = (name: string, coordinates: { lat: number; lng: number }) => ({
    replacements: [{ n: 1, name, description: "Petiscos.", location: "Chiado", coordinates, cost_per_person_usd: 25 }],
  });
  const dinners = (list: DayEdit[]) => list.map((e) => `${e.day_number}: ${e.activities.map((a) => `${a.start_time} ${a.name}`).join(", ")}`);

  it("puts the answered restaurant in the repeat's place, at its time and length", () => {
    const out = withChangeReplacements(plan, edits, wanted, answer("Taberna da Rua das Flores", pin(38.7106, -9.1433)));
    expect(dinners(out.edits)).toEqual(["1: 10:00 Castelo de São Jorge, 19:30 Cervejaria Ramiro", "3: 15:00 LX Factory, 19:30 Taberna da Rua das Flores"]);
    expect(out.edits[1].activities[1]).toMatchObject({ type: "restaurant", duration_minutes: 90, coordinates: { lat: 38.7106, lng: -9.1433 } });
    expect(out.edits[0]).toBe(edits[0]);
    expect(out.done).toEqual(wanted);
  });

  it("keeps the repeat for an answer far from that stop, or one the trip already has", () => {
    for (const reply of [answer("Taberna da Rua das Flores", pin(41.1496, -8.611)), answer("Castelo de São Jorge", pin(38.7139, -9.1335))]) {
      const out = withChangeReplacements(plan, edits, wanted, reply);
      expect(dinners(out.edits)).toEqual(dinners(edits));
      expect(out.done).toEqual([]);
    }
  });
});

describe("repeatQuestion with what the traveller asked", () => {
  const wanted = changeRepeats(plan, [edit(1, [castle, ramiro()]), edit(3, [factory, ramiro()])], opts);

  it("tells the model their words, so each meal still fits them", () => {
    const question = repeatQuestion(wanted, { language: "en", diets: ["kosher"], asked: "  a kosher brunch and supper\nevery day " });
    expect(question).toContain('The traveller asked: "a kosher brunch and supper every day". Each one must still fit that.');
    expect(question).toContain("with good choices for a kosher diet");
  });

  it("asks as before without them", () => {
    expect(repeatQuestion(wanted, { language: "en" })).not.toContain("The traveller asked");
  });
});
