import { describe, expect, it } from "vitest";
import { hoursNote } from "./honesty";
import type { HoursChange } from "./hours-edits";

/**
 * Each thing keeping a visit inside its place's hours can do has its sentence, in each of the assistant's languages,
 * with every value in it: the day, the place, its hours, the new time, the sight it swapped with, the last entry when
 * the visit was planned after it, and, for a stop meant for the sunset at a place that shuts first, when the sun sets.
 */

const base = { day: 2, name: "Colosseum", start: "12:00", open: "08:30", close: "16:30" };
const CHANGES: Record<string, HoursChange> = {
  opens: { ...base, done: "opens", start: "09:00", open: "09:00" },
  swapped: { ...base, done: "swapped", with: "Trevi Fountain" },
  swappedLast: { ...base, done: "swapped", with: "Trevi Fountain", last: "15:30" },
  swappedSunset: { ...base, done: "swapped", with: "Trevi Fountain", sunset: "16:41" },
  shortened: { ...base, done: "shortened", start: "15:00" },
  shortenedSunset: { ...base, done: "shortened", start: "15:00", sunset: "16:41" },
  left: { ...base, done: "left", start: "17:30" },
  leftLast: { ...base, done: "left", start: "17:30", last: "15:30" },
  leftSunset: { ...base, done: "left", start: "17:30", sunset: "16:41" },
};

describe("the note for a visit kept inside its place's hours", () => {
  it("says what was done, and why, in English", () => {
    expect(Object.fromEntries(Object.entries(CHANGES).map(([k, c]) => [k, hoursNote("en", c)]))).toEqual({
      opens: "(Day 2: Colosseum opens at 09:00, so I moved the visit to 09:00.)",
      swapped: "(Day 2: Colosseum is open 08:30 to 16:30, so I swapped its time with Trevi Fountain: it now starts at 12:00.)",
      swappedLast:
        "(Day 2: Colosseum is open 08:30 to 16:30, last entry 15:30, so I swapped its time with Trevi Fountain: it now starts at 12:00.)",
      swappedSunset:
        "(Day 2: Colosseum closes at 16:30, before the sun sets about 16:41, so I swapped its time with Trevi Fountain: it now starts at 12:00.)",
      shortened: "(Day 2: Colosseum closes at 16:30, so I shortened the visit to end then.)",
      shortenedSunset: "(Day 2: Colosseum closes at 16:30, before the sun sets about 16:41, so I shortened the visit to end then.)",
      left: "(Check Day 2: Colosseum is open 08:30 to 16:30, and the plan has it at 17:30.)",
      leftLast: "(Check Day 2: Colosseum is open 08:30 to 16:30, last entry 15:30, and the plan has it at 17:30.)",
      leftSunset: "(Check Day 2: Colosseum closes at 16:30, before the sun sets about 16:41, and the plan has it at 17:30.)",
    });
  });

  it.each(["es", "it", "pt"])("has every value, and no other, in %s", (language) => {
    for (const change of Object.values(CHANGES)) {
      const text = hoursNote(language, change);
      expect(text).not.toMatch(/[{}]|none/);
      expect(text).toContain("(");
      expect(text).toContain("Colosseum");
      // A visit cut to end at closing keeps its start; one that waited for the opening says when that is.
      if (change.done !== "shortened") expect(text).toContain(change.start);
      if (change.done === "opens") expect(text).toContain(change.open);
      else expect(text).toContain(change.close);
      if (change.done === "swapped") expect(text).toContain("Trevi Fountain");
      if (change.last) expect(text).toContain(change.last);
      else expect(text).not.toContain("15:30");
      if (change.sunset) expect(text).toContain(change.sunset);
      else expect(text).not.toContain("16:41");
    }
  });

  it("is in the traveller's language", () => {
    expect(hoursNote("it", CHANGES.left)).toBe("(Controlla il giorno 2: Colosseum ha orario 08:30-16:30, e il piano ha la visita alle 17:30.)");
    expect(hoursNote("es", CHANGES.swappedLast)).toBe(
      "(Día 2: Colosseum abre de 08:30 a 16:30, última entrada a las 15:30, así que he cambiado su hora por la de Trevi Fountain: ahora empieza a las 12:00.)",
    );
    expect(hoursNote("pt", CHANGES.shortened)).toBe("(Dia 2: Colosseum fecha às 16:30, então encurtei a visita para terminar nesse horário.)");
  });

  it("gives the sunset, not the last entry, for a stop meant for the sunset at a place that shuts first", () => {
    expect(hoursNote("en", { ...CHANGES.swappedSunset, last: "15:30" })).toBe(hoursNote("en", CHANGES.swappedSunset));
    expect(hoursNote("en", { ...CHANGES.leftSunset, last: "15:30" })).toBe(hoursNote("en", CHANGES.leftSunset));
  });
});
