import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { longerTripDinners, withLongerTripDinners } from "./longer-dinners";

type Pin = [number, number];
const stop = (name: string, start_time: string, [lat, lng]: Pin, type = "attraction") => ({
  name,
  start_time,
  type,
  time_slot: "morning",
  duration_minutes: 90,
  coordinates: { lat, lng },
});
const day = (n: number, stops: Array<ReturnType<typeof stop>>, date = `2027-05-0${n}`) =>
  ({ day_number: n, date, activities: stops }) as unknown as ItineraryDay;
const edit = (n: number, stops: Array<ReturnType<typeof stop>>): DayEdit =>
  ({ day_number: n, summary: `Day ${n}`, activities: stops }) as unknown as DayEdit;

const CASTLE: Pin = [38.7139, -9.1335];
const FLORES: Pin = [38.7105, -9.1434];
const JERONIMOS: Pin = [38.6979, -9.2068];
const RAMIRO: Pin = [38.7206, -9.1355];
const GULBENKIAN: Pin = [38.7372, -9.1545];
const MOURARIA: Pin = [38.7166, -9.136];
const LX: Pin = [38.7037, -9.1784];
const BRASILEIRA: Pin = [38.7107, -9.1424];
const AIRPORT: Pin = [38.7742, -9.1342];
const CARMO: Pin = [38.712, -9.1405];
const PENA: Pin = [38.7876, -9.3906];
const REGALEIRA: Pin = [38.7963, -9.3961];
const CASCAIS: Pin = [38.6967, -9.4207];

// Three full days with dinner, then the day they leave: a morning, lunch and the way to the airport.
const lisbon = (): ItineraryDay[] => [
  day(1, [stop("São Jorge Castle", "10:00", CASTLE), stop("Taberna da Rua das Flores", "19:30", FLORES, "restaurant")]),
  day(2, [stop("Jerónimos Monastery", "10:00", JERONIMOS), stop("Cervejaria Ramiro", "19:30", RAMIRO, "restaurant")]),
  day(3, [stop("Calouste Gulbenkian Museum", "10:00", GULBENKIAN), stop("Zé da Mouraria", "20:00", MOURARIA, "restaurant")]),
  day(4, [stop("LX Factory", "09:30", LX), stop("A Brasileira", "12:00", BRASILEIRA, "restaurant"), stop("Transfer to Lisbon Airport", "14:30", AIRPORT, "transport")]),
];
// "Add 2 more days": Day 4 planned on with no dinner, a day in Sintra with none, and the new last day.
const longer = (): DayEdit[] => [
  edit(4, [stop("LX Factory", "09:30", LX), stop("A Brasileira", "12:00", BRASILEIRA, "restaurant"), stop("Carmo Archaeological Museum", "14:00", CARMO, "museum")]),
  edit(5, [stop("Pena Palace", "10:00", PENA, "landmark"), stop("Quinta da Regaleira", "14:00", REGALEIRA)]),
  edit(6, [stop("Cascais", "10:00", CASCAIS), stop("Transfer to Lisbon Airport", "15:00", AIRPORT, "transport")]),
];
// The trip with the edits made, as the engine has it: new days at the end, undated.
const changed = (days: ItineraryDay[], edits: DayEdit[]): ItineraryDay[] => [
  ...days.map((d) => ({ ...d, activities: edits.find((e) => e.day_number === d.day_number)?.activities ?? d.activities })),
  ...edits.filter((e) => e.day_number > days.length).map((e) => ({ day_number: e.day_number, date: "", activities: e.activities }) as unknown as ItineraryDay),
];
const ask = (said: string, days = lisbon(), edits = longer(), tripLength: number | undefined = 6, facts = {}) =>
  longerTripDinners({ days, said, destination: "Lisbon, Portugal", startDate: "2027-05-01", facts }, changed(days, edits), edits, tripLength);

describe("the dinners a longer trip asks for", () => {
  it("asks for the days it made with no dinner, dated, and not for the new last day", () => {
    const { wanted, days } = ask("add 2 more days");
    expect(wanted.map((w) => [w.date, w.after])).toEqual([
      ["2027-05-04", "Carmo Archaeological Museum"],
      ["2027-05-05", "Quinta da Regaleira"],
    ]);
    // The new days are dated from the trip's first: the dinner question gives each evening's date.
    expect(days.map((d) => d.date)).toEqual(["2027-05-01", "2027-05-02", "2027-05-03", "2027-05-04", "2027-05-05", "2027-05-06"]);
    // Lisbon's dinner hours; a family with a small child has the usual, earlier ones.
    expect(wanted[0].hours.from).toBe(19 * 60 + 30);
    expect(ask("add 2 more days", lisbon(), longer(), 6, { tripIntent: "family", childrenAges: ["under3"] }).wanted[0].hours.from).toBe(18 * 60 + 30);
  });

  it("leaves a day it didn't change, and the old last day while it still holds the way home", () => {
    // Day 2 had no dinner before, and the change didn't touch it: the traveller's own evening.
    const days = lisbon();
    days[1] = day(2, [stop("Jerónimos Monastery", "10:00", JERONIMOS)]);
    const five = [day(1, days[0].activities as never), days[1], day(3, days[2].activities as never), day(4, [stop("Belém Tower", "10:00", JERONIMOS), stop("Cervejaria Ramiro", "19:30", RAMIRO, "restaurant")]), day(5, lisbon()[3].activities as never)];
    const fiveLonger = [edit(5, longer()[0].activities as never), edit(6, longer()[1].activities as never), edit(7, longer()[2].activities as never)];
    expect(ask("add 2 more days", five, fiveLonger, 7).wanted.map((w) => w.date)).toEqual(["2027-05-05", "2027-05-06"]);
    // Day 4 came back with an afternoon but still holding the transfer to the airport: no dinner after it.
    const stays = [edit(4, [...(lisbon()[3].activities as never[]), stop("Carmo Archaeological Museum", "16:00", CARMO, "museum")]), ...longer().slice(1)];
    expect(ask("add 2 more days", lisbon(), stays).wanted.map((w) => w.date)).toEqual(["2027-05-05"]);
  });

  it("asks nothing when the message is about food, in any of the planner's languages", () => {
    for (const message of [
      "add 2 more days, street food only",
      "add two days, we'll eat where we stay",
      "add two days with a cooking class",
      "aggiungi due giorni, ceniamo in hotel",
      "Agrega dos días, sin Restaurantes caros",
      "adicione dois dias, vamos jantar no hotel",
    ]) {
      expect(ask(message).wanted, message).toEqual([]);
    }
    // "great" and "theatre" are no "eat", and the Cenacolo no "cena".
    expect(ask("add 2 more days, we love great views and the theatre").wanted).toHaveLength(2);
    expect(ask("aggiungi due giorni, vogliamo vedere il Cenacolo").wanted).toHaveLength(2);
  });

  it("counts only the full days: an arrival afternoon with no dinner leaves the others' dinners most", () => {
    const days = lisbon();
    days[0] = day(1, [stop("São Jorge Castle", "16:00", CASTLE)]);
    expect(ask("add 2 more days", days).wanted).toHaveLength(2);
  });

  it("asks nothing about a day past the new length, and the day before it is the last", () => {
    const edits = [...longer().slice(0, 2), edit(6, [stop("Cascais", "10:00", CASCAIS)]), edit(7, [stop("Belém Tower", "10:00", JERONIMOS)])];
    expect(ask("add 2 more days", lisbon(), edits).wanted.map((w) => w.date)).toEqual(["2027-05-04", "2027-05-05"]);
  });

  it("asks nothing when most of the trip's full days have no dinner, or the trip isn't longer", () => {
    const days = lisbon();
    days[1] = day(2, [stop("Jerónimos Monastery", "10:00", JERONIMOS)]);
    days[2] = day(3, [stop("Calouste Gulbenkian Museum", "10:00", GULBENKIAN)]);
    expect(ask("add 2 more days", days).wanted).toEqual([]);
    expect(ask("add 2 more days", lisbon(), longer(), 4).wanted).toEqual([]);
    const same = lisbon();
    const edits = longer();
    expect(longerTripDinners({ days: same, said: "add 2 more days", destination: "Lisbon, Portugal" }, changed(same, edits), edits, undefined).wanted).toEqual([]);
  });
});

describe("a longer trip's dinners put in", () => {
  it("puts each answer's dinner on its day's edit after the day's last place, and counts it", () => {
    const edits = longer();
    const found = ask("add 2 more days", lisbon(), edits);
    const answer = {
      dinners: [
        { n: 1, name: "Sacramento do Chiado", description: "Portuguese plates in an old palace's stables", location: "Chiado", coordinates: { lat: 38.7116, lng: -9.1412 } },
        { n: 2, name: "Tascantiga", description: "Small plates in the old town", location: "Sintra", coordinates: { lat: 38.7979, lng: -9.388 } },
      ],
    };
    const fed = withLongerTripDinners(edits, found, answer);
    expect(fed.added).toBe(2);
    const names = (n: number) => fed.edits.find((e) => e.day_number === n)?.activities.map((a) => `${a.start_time} ${a.name} [${a.type}]`);
    expect(names(4)?.at(-1)).toMatch(/^(19|20):\d\d Sacramento do Chiado \[restaurant\]$/);
    expect(names(5)?.at(-1)).toMatch(/^(19|20):\d\d Tascantiga \[restaurant\]$/);
    // The new last day is as it came back.
    expect(fed.edits[2]).toBe(edits[2]);
  });

  it("leaves the edits as they were with no answer", () => {
    const edits = longer();
    const fed = withLongerTripDinners(edits, ask("add 2 more days", lisbon(), edits), {});
    expect(fed.added).toBe(0);
    expect(fed.edits).toEqual(edits);
  });
});
