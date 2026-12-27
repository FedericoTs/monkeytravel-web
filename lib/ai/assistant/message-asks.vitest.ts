/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { asksForEveryDay, asksForFewerDays, asksForMoreDays, asksToUndo, namesSomeDays } from "./message-asks";

describe("asksForEveryDay", () => {
  it("hears every day of the trip in the four languages", () => {
    for (const ask of [
      "Suggest restaurants for lunch and dinner every day",
      "add a coffee break each day",
      "fill all the days between meals",
      "Sugerir restaurantes para todos los días",
      "una siesta cada día",
      "aggiungi una cena tutti i giorni",
      "un gelato ogni giorno",
      "Sugira restaurantes para todos os dias no almoço e jantar.",
      "café da manhã no hotel todo dia",
    ]) {
      expect(asksForEveryDay(ask), ask).toBe(true);
    }
  });

  it("hears no such thing in a request about some days", () => {
    for (const ask of ["add a restaurant on day 1", "make the first days lighter", "a day trip to Sintra", "more days in Porto", "everybody wants dinner at 8"]) {
      expect(asksForEveryDay(ask), ask).toBe(false);
    }
  });
});

describe("namesSomeDays", () => {
  it.each(["a beach every day except day 3", "not every day, only the first one", "ogni giorno tranne l'ultimo", "todos los días menos el primero", "todos os dias, só não no primeiro"])("hears them: %s", (ask) => {
    expect(namesSomeDays(ask)).toBe(true);
  });

  it.each(["change every day", "una cena tutti i giorni", "restaurantes para todos los días", "restaurantes para todos os dias", "somewhere solid for dinner"])("doesn't in: %s", (ask) => {
    expect(namesSomeDays(ask)).toBe(false);
  });
});

describe("asksToUndo", () => {
  it.each([
    "undo",
    "Undo that please",
    "switch it back pls",
    "put it back the way it was",
    "change it back",
    "revert the last change",
    "go back to the previous version",
    "I liked it how it was before, put it back",
    "deshacer",
    "deshaz el último cambio",
    "déjalo como estaba",
    "vuelve a como estaba antes",
    "annulla",
    "annulla l'ultima modifica",
    "rimettilo com'era",
    "torna com'era prima",
    "desfazer",
    "desfaça a última mudança",
    "volta como estava",
  ])("hears a change asked to be taken back: %s", (text) => {
    expect(asksToUndo(text)).toBe(true);
  });

  it.each([
    "cancel day 2",
    "annulla il giorno 5",
    "go back to the hotel after lunch",
    "I want to come back to Rome next year",
    "put the Colosseum back on day 3",
    "put it back on day 3",
    "I'm undoubtedly coming back",
    "how was the weather back then",
    "undo is not what I want: add a museum on day 2 and move the dinner to 20:00 and keep everything else as it is",
  ])("leaves any other ask to the assistant: %s", (text) => {
    expect(asksToUndo(text)).toBe(false);
  });
});

describe("a trip's length asked for", () => {
  it("is read with a slip in the word for days", () => {
    for (const text of ["12 giorrni", "make it 12 dyas", "12 nigths", "12 dayss", "12 das", "12 semnas", "12 dais"]) {
      expect(asksForFewerDays(text) && asksForMoreDays(text), text).toBe(true);
    }
  });

  it("isn't read into words that are near it, or into one day of the trip", () => {
    for (const text of ["3 sights", "2 ways", "4 notes", "in 1 day", "day 2 night", "3 dinners", "12 dogs", "3 noodles"]) {
      expect(asksForMoreDays(text), text).toBe(false);
    }
  });

  it("is read with no word for days after a word that changes a length", () => {
    for (const text of ["riduci a 12", "reduce the trip to 10", "cut it to 9", "reduzir para 10", "redúcelo a 8"]) {
      expect(asksForFewerDays(text), text).toBe(true);
    }
    for (const text of ["extend it to 14", "allunga a 14", "alárgalo a 14", "prolongar até 14"]) {
      expect(asksForMoreDays(text), text).toBe(true);
    }
  });

  it("isn't a price, an hour, a date or a number of people", () => {
    for (const text of ["reduce the budget to 50 euros", "riduci a 30€", "cut it to 2 hours", "riduci a 4 persone", "reduce to 3 stops", "cut to 12:30"]) {
      expect(asksForFewerDays(text), text).toBe(false);
    }
    expect(asksForMoreDays("extend the visit to 16:00")).toBe(false);
    expect(asksForMoreDays("extend dinner to 10 pm")).toBe(false);
  });
});
