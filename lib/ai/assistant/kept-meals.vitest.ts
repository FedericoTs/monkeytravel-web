import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { asksForCheaper, dinnersToAsk, droppedMeals, withMealsBack } from "./kept-meals";

type Pin = [number, number];
const BELEM: Pin = [38.6979, -9.2068];
const CENTRE: Pin = [38.7105, -9.1434];
const SINTRA: Pin = [38.7876, -9.3906];
const stop = (start_time: string, name: string, type = "attraction", [lat, lng]: Pin = BELEM, duration_minutes = 90) => ({
  name,
  start_time,
  type,
  time_slot: "morning",
  duration_minutes,
  coordinates: { lat, lng },
});
type Stop = ReturnType<typeof stop>;
const LUNCH = stop("13:00", "Pastéis de Belém", "cafe", BELEM, 60);
const DINNER = stop("19:30", "Cervejaria Ramiro", "restaurant", CENTRE);
const full = (n: number, stops: Stop[] = [stop("10:00", "Jerónimos Monastery"), LUNCH, stop("15:00", "MAAT", "museum"), DINNER]) =>
  ({ day_number: n, date: `2027-05-0${n}`, activities: stops }) as unknown as ItineraryDay;
const trip = [full(1), full(2), full(3), full(4)];
const edit = (n: number, stops: Stop[]) => ({ day_number: n, summary: `Day ${n}`, activities: stops }) as unknown as DayEdit;
const morning = stop("10:00", "Jerónimos Monastery");
const said = (message: string, reply = "Here is a calmer day.") => ({ said: message, message, reply });
const kinds = (edits: DayEdit[], message: string, reply?: string) =>
  droppedMeals(trip, edits, said(message, reply)).map((d) => `${d.day_number} ${d.kind} ${d.meal.name}`);
const times = (e?: DayEdit) => e?.activities.map((a) => `${a.start_time} ${a.name}`);

describe("the meals a changed day lost", () => {
  it.each(["too packed", "Más económico", "Troppo pieno, vorrei giornate più tranquille", "Muito corrido, quero dias mais leves"])(
    "finds the lunch and the dinner gone from a day after %j",
    (message) => {
      expect(kinds([edit(2, [morning])], message)).toEqual(["2 lunch Pastéis de Belém", "2 dinner Cervejaria Ramiro"]);
    },
  );

  it.each([
    "I don't want churches every day, something fun for the kids instead",
    "no quiero museos, cambia todos los días",
    "cambia tutti i giorni, voglio cose divertenti per i bambini",
    "troque as igrejas por parques em todos os dias",
    "replace the monastery with a park",
  ])("finds them gone from a day whose sights they wanted changed: %j", (message) => {
    expect(kinds([edit(2, [stop("11:00", "Oceanário", "attraction")])], message)).toHaveLength(2);
  });

  it("leaves a day that now eats at a market it didn't have", () => {
    const market = (start: string, name: string, description: string) => ({ ...stop(start, name, "market"), description });
    const lost = (...stops: Stop[]) => kinds([edit(2, [morning, ...stops])], "Make it cheaper").map((k) => k.split(" ")[1]);
    expect(lost(market("12:30", "Mercado da Ribeira", "A cheap lunch among its food stalls."))).toEqual(["dinner"]);
    expect(lost(market("19:30", "Mercado da Ribeira", "Dinner at the counters."))).toEqual(["lunch"]);
    expect(lost(market("12:30", "Feira da Ladra", "Second-hand treasures."))).toEqual(["lunch", "dinner"]);
    expect(lost(market("09:30", "Mercado da Ribeira", "Fresh food stalls."))).toEqual(["lunch", "dinner"]);
    expect(lost(market("16:00", "Mercado da Ribeira", "Fresh food stalls."))).toEqual(["lunch", "dinner"]);
    expect(lost({ ...market("12:30", "Museu do Pão", "The story of food in Portugal."), type: "museum" })).toEqual(["lunch", "dinner"]);
    // One the day already had was no lunch before.
    const had = market("12:00", "Mercado da Ribeira", "Fresh food stalls.");
    const days = [full(1), full(2, [had, LUNCH]), full(3)];
    expect(droppedMeals(days, [edit(2, [had])], said("Make it cheaper")).map((d) => d.kind)).toEqual(["lunch"]);
  });

  it("leaves a day that has another lunch or dinner, and one with none before", () => {
    const other = edit(2, [morning, stop("12:30", "Time Out Market", "food"), stop("20:00", "Tascantiga", "restaurant")]);
    expect(kinds([other], "too packed")).toEqual([]);
    const without = [full(1), full(2, [morning]), full(3)];
    expect(droppedMeals(without, [edit(2, [stop("11:00", "MAAT", "museum")])], said("too packed"))).toEqual([]);
  });

  it.each([
    "too packed, and we want to cook dinner ourselves",
    "remove the last stop of day 2",
    "leave day 2 free",
    "on day 2 we have to be back by 18:30",
    "too packed, take the time from Cervejaria Ramiro and Pastéis de Belém",
  ])("leaves the day as it came when they may have asked for that: %j", (message) => {
    expect(kinds([edit(2, [morning])], message)).toEqual([]);
  });

  it.each(["keep our evenings free", "vogliamo le serate libere?", "queremos las noches para pasear"])("leaves the evening to them, and keeps the lunch: %j", (message) => {
    // "free" and its like ask for a free day too, which leaves both.
    expect(kinds([edit(2, [morning])], message).filter((k) => k.includes("dinner"))).toEqual([]);
  });

  it("keeps the lunch when only the evening is theirs", () => {
    expect(kinds([edit(2, [morning])], "a calmer day, with the evening for a concert")).toEqual(["2 lunch Pastéis de Belém"]);
  });

  it.each(["we arrive late on day 1", "our flight home leaves early", "llegamos tarde el primer día", "arriviamo tardi", "chegamos tarde"])(
    "leaves the first and the last day when they speak of getting there or going home: %j",
    (message) => {
      expect(kinds([edit(1, [morning])], message)).toEqual([]);
      expect(kinds([edit(4, [morning])], message)).toEqual([]);
      expect(kinds([edit(2, [morning])], message)).toHaveLength(2);
    },
  );

  it("keeps the first day's meals when they speak of its pace", () => {
    expect(kinds([edit(1, [morning])], "too packed")).toHaveLength(2);
    expect(kinds([edit(1, [morning])], "we want to see the landmarks at an easy pace")).toHaveLength(2);
  });

  it("leaves a meal the reply names, a lunch now on another day, and a day with nothing left", () => {
    expect(kinds([edit(2, [morning, LUNCH])], "too packed", "I took out Cervejaria Ramiro so you can wander.")).toEqual([]);
    expect(kinds([edit(2, [morning, DINNER]), edit(3, [morning, LUNCH, DINNER])], "too packed")).toEqual([]);
    expect(kinds([edit(2, [])], "too packed")).toEqual([]);
  });

  it("finds the dinner gone from a day that now has lunch at its place, to be another one", () => {
    const atLunch = edit(2, [morning, { ...DINNER, start_time: "13:00" }]);
    const dropped = droppedMeals(trip, [atLunch], said("something else on every day"));
    expect(dropped).toEqual([{ day_number: 2, kind: "dinner", meal: DINNER, taken: true }]);
    expect(withMealsBack([atLunch], dropped)).toEqual({ edits: [atLunch], back: 0 });
    const changed = [full(1), full(2, atLunch.activities as unknown as Stop[]), full(3), full(4)];
    expect(dinnersToAsk(changed, dropped, "Lisbon", false).map((w) => w.date)).toEqual(["2027-05-02"]);
  });

  it("finds the dinner gone from a day whose place another day of the change now has, to be another one", () => {
    const without = edit(2, [morning, LUNCH]);
    const other = edit(3, [morning, { ...DINNER, start_time: "13:00" }, stop("20:00", "Tascantiga", "restaurant")]);
    const dropped = droppedMeals(trip, [without, other], said("something else on every day"));
    expect(dropped).toEqual([{ day_number: 2, kind: "dinner", meal: DINNER, taken: true }]);
    expect(withMealsBack([without, other], dropped).back).toBe(0);
    const changed = [full(1), full(2, [morning, LUNCH]), full(3, other.activities as unknown as Stop[]), full(4)];
    expect(dinnersToAsk(changed, dropped, "Lisbon", false).map((w) => w.date)).toEqual(["2027-05-02"]);
  });

  it("leaves a lunch place they now have dinner at", () => {
    expect(kinds([edit(2, [morning, { ...LUNCH, start_time: "20:00" }])], "something else on every day")).toEqual([]);
  });

  it("leaves a day that now goes out of town, and not one that only passes there", () => {
    const palace = stop("10:00", "Pena Palace", "attraction", SINTRA);
    expect(kinds([edit(2, [palace])], "make day 2 a trip to Sintra")).toEqual([]);
    expect(kinds([edit(2, [palace, stop("17:00", "MAAT", "museum")])], "make day 2 a trip to Sintra")).toHaveLength(2);
  });
});

describe("putting them back", () => {
  const lost = (edits: DayEdit[]) => withMealsBack(edits, droppedMeals(trip, edits, said("too packed")));

  it("puts each at its own hour, in the day's order", () => {
    const { edits, back } = lost([edit(2, [morning, stop("15:00", "MAAT", "museum")])]);
    expect(times(edits[0])).toEqual(["10:00 Jerónimos Monastery", "13:00 Pastéis de Belém", "15:00 MAAT", "19:30 Cervejaria Ramiro"]);
    expect(back).toBe(2);
  });

  it("starts at the nearest time the day has room when something else is on at its hour", () => {
    const { edits } = lost([edit(2, [stop("12:15", "MAAT", "museum"), stop("18:30", "Belém Tower")])]);
    expect(times(edits[0])).toEqual(["12:15 MAAT", "13:45 Pastéis de Belém", "18:30 Belém Tower", "20:00 Cervejaria Ramiro"]);
  });

  it("leaves the meal out when the day has no room for it", () => {
    const { edits, back } = lost([edit(2, [stop("09:00", "Pena Palace", "attraction", BELEM, 480), stop("17:30", "Fado show", "show", CENTRE, 330)])]);
    expect(times(edits[0])).toEqual(["09:00 Pena Palace", "17:30 Fado show"]);
    expect(back).toBe(0);
  });

  it("leaves a day that has its dinner by now", () => {
    const dropped = droppedMeals(trip, [edit(2, [morning, LUNCH])], said("make it cheaper"));
    const { edits, back } = withMealsBack([edit(2, [morning, LUNCH, stop("19:00", "Tascantiga", "restaurant")])], dropped);
    expect(times(edits[0])).toEqual(["10:00 Jerónimos Monastery", "13:00 Pastéis de Belém", "19:00 Tascantiga"]);
    expect(back).toBe(0);
  });
});

describe("a cheaper trip", () => {
  it.each(["make everything a lot cheaper", "Más económico", "troppo caro", "vorrei spendere meno, un viaggio economico", "mais barato", "we're on a tight budget"])(
    "is asked for by %j",
    (message) => expect(asksForCheaper(message)).toBe(true),
  );

  it.each(["too packed", "take the cable car up", "Troppo pieno", "Muito corrido"])("isn't asked for by %j", (message) => {
    expect(asksForCheaper(message)).toBe(false);
  });

  it("asks for a dinner on the days that lost theirs, and not for their lunches or other days", () => {
    const changed = [full(1), full(2, [morning]), full(3, [morning, LUNCH, DINNER]), full(4)];
    const dropped = droppedMeals(trip, [edit(2, [morning])], said("make it cheaper"));
    expect(dinnersToAsk(changed, dropped, "Lisbon", false).map((w) => w.date)).toEqual(["2027-05-02"]);
    expect(dinnersToAsk(changed, dropped.filter((d) => d.kind === "lunch"), "Lisbon", false)).toEqual([]);
  });

  it("asks for none on a trip with no dates", () => {
    const undated = [full(1), full(2, [morning]), full(3)].map((d) => ({ ...d, date: "" }));
    const dropped = droppedMeals(trip, [edit(2, [morning])], said("make it cheaper"));
    expect(dinnersToAsk(undated, dropped, "Lisbon", false)).toEqual([]);
  });
});
