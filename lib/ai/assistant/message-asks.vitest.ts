/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { asksForEveryDay, asksToUndo, toldClockTimes } from "./message-asks";

describe("toldClockTimes", () => {
  it("reads the clock times a message gives, in the forms the four languages write them", () => {
    expect(toldClockTimes("Our flight is at 5:30 pm, not 15:00")).toEqual(["17:30", "15:00"]);
    expect(toldClockTimes("metti il check-in alle 15.00")).toEqual(["15:00"]);
    expect(toldClockTimes("la cena alle 20")).toEqual(["20:00"]);
    expect(toldClockTimes("el tour sale a las 9")).toEqual(["09:00"]);
    expect(toldClockTimes("o jantar é às 21h30")).toEqual(["21:30"]);
    expect(toldClockTimes("breakfast at 8am, lunch at 12pm, a show at 12am")).toEqual(["08:00", "12:00", "00:00"]);
  });

  it("reads no time in a price or a number of days", () => {
    expect(toldClockTimes("a budget of 15.000 euro for 12 days")).toEqual([]);
    expect(toldClockTimes("check-in at the hotel")).toEqual([]);
    expect(toldClockTimes("25:00 and 13 pm aren't times")).toEqual([]);
  });
});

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
