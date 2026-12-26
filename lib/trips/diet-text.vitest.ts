import { describe, expect, it } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import { dietInName, namesRuledOutFood, ruledOutStops, rulesOutPork } from "./diet-text";

const HALAL = ["halal"];
const tip = (text: string, diets = HALAL) => namesRuledOutFood({ name: "Lao Zheng", description: "", tips: [text] }, diets);

describe("rulesOutPork", () => {
  it("holds for halal and kosher only", () => {
    expect(rulesOutPork(["vegan", "halal"])).toBe(true);
    expect(rulesOutPork(["kosher"])).toBe(true);
    expect(rulesOutPork(["vegetarian", "vegan", "gluten-free"])).toBe(false);
    expect(rulesOutPork(undefined)).toBe(false);
  });
});

describe("namesRuledOutFood", () => {
  it.each([
    "Try the original pork Sheng Jian Bao.",
    "Try the braised pork belly (Hong Shao Rou) and the sweet and sour ribs.",
    "While their signature dumplings are pork-based, they offer other dishes.",
    "Not only pork but beef too.",
    "The ham and cheese toast is a classic.",
    "Order the tonkotsu ramen.",
    "Prueba el jamón ibérico.",
    "El cochinillo asado es su plato estrella.",
    "Assaggia la porchetta.",
    "Ottimo il maialino al forno.",
    "Prove o leitão assado.",
    "Peça a sandes de presunto.",
    "There is no wait at lunch. Try the pork buns.",
    "Turkey bacon for some, pork belly for others.",
  ])("reads pork in: %s", (text) => {
    expect(tip(text)).toBe(true);
    expect(tip(text, ["kosher"])).toBe(true);
    expect(tip(text, ["vegan"])).toBe(false);
  });

  it.each([
    "Focus on their non-pork based appetizers.",
    "The kitchen uses no pork or lard.",
    "Everything is cooked without any pork.",
    "A pork-free kitchen near the mosque.",
    "Pork is not served here.",
    "Pork isn’t on the menu.",
    "Order the beef bacon burger or the turkey ham.",
    "Halal tonkotsu ramen with chicken broth.",
    "Cocina sin cerdo.",
    "Pide el jamón de pavo.",
    "Cucina senza maiale.",
    "Prosciutto di tacchino a colazione.",
    "Cozinha sem carne de porco.",
    "Fiambre e presunto de peru.",
    "Walk over from the Ham Yard hotel.",
    "Try the lamb skewers and a hamburger.",
  ])("reads no pork in: %s", (text) => {
    expect(tip(text)).toBe(false);
  });

  it("reads the name and the description too", () => {
    expect(namesRuledOutFood({ name: "Pork & Co" }, HALAL)).toBe(true);
    expect(namesRuledOutFood({ name: "Yang's", description: "Famous for its pan-fried pork buns." }, HALAL)).toBe(true);
    expect(namesRuledOutFood({ name: "Yang's", description: "Famous for its beef buns." }, HALAL)).toBe(false);
  });

  it("copes with what a stored plan may hold instead of text", () => {
    const odd = { name: "Yang's", description: null, tips: { first: "Try the pork" } } as unknown as Activity;
    expect(namesRuledOutFood(odd, HALAL)).toBe(false);
    expect(namesRuledOutFood({ name: "Yang's", tips: [null] as unknown as string[] }, HALAL)).toBe(false);
  });
});

describe("ruledOutStops", () => {
  const days = [
    { day_number: 1, date: "2027-12-20", activities: [{ name: "Halal Noodles", tips: ["Try the lamb."] }] },
    { day_number: 2, date: "2027-12-21", activities: [{ name: "Shanghai Museum" }, { name: "Yang's Dumplings", tips: ["Try the pork buns."] }] },
    { day_number: 3, date: "2027-12-22" },
  ] as unknown as ItineraryDay[];

  it("names the stops and their days, for a diet that rules them out", () => {
    expect(ruledOutStops(days, HALAL)).toEqual([{ day: 2, name: "Yang's Dumplings" }]);
    expect(ruledOutStops(days, ["vegan"])).toEqual([]);
  });
});

describe("dietInName", () => {
  const named = (...names: string[]) => [{ day_number: 3, date: "2027-12-22", activities: names.map((name) => ({ name })) }] as unknown as ItineraryDay[];

  it("finds the diet in a name, all of them when there are several", () => {
    expect(dietInName(named("Huiyuantang Halal Restaurant", "Yang's Dumplings"), ["halal"])).toEqual([{ day: 3, name: "Huiyuantang Halal Restaurant" }]);
    expect(dietInName(named("Halal Vegan Kitchen", "Vegan Junkies"), ["vegan", "halal"]).map((s) => s.name)).toEqual(["Halal Vegan Kitchen"]);
    expect(dietInName(named("Trattoria Senza Glutine", "Ba'Ghetto Kosher"), ["gluten-free"]).map((s) => s.name)).toEqual(["Trattoria Senza Glutine"]);
    expect(dietInName(named("Ba'Ghetto Kosher"), ["kosher"])).toHaveLength(1);
    expect(dietInName(named("Restaurante Vegetariano"), ["vegetarian"])).toHaveLength(1);
  });

  it("copes with a day without stops and a stop without a name", () => {
    expect(dietInName([{ day_number: 1, date: "2027-12-20" }, ...named(undefined as unknown as string)] as ItineraryDay[], ["halal"])).toEqual([]);
  });
});
