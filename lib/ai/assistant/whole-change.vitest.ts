import { describe, expect, it } from "vitest";
import { wholeChange } from "./whole-change";

describe("the days a reply speaks of, once every part of the change is in", () => {
  it.each([
    ["Fun for the kids across the first 6 days.", "Fun for the kids across all 7 days."],
    ["First six days updated!", "All 7 days updated!"],
    ["Here are 6 new days ready to save.", "Here are 7 new days ready to save."],
    ["Here are 6 kid-friendly days ready to save.", "Here are 7 kid-friendly days ready to save."],
    ["6 fun, crowd-free days!", "7 fun, crowd-free days!"],
    ["Ho aggiornato i primi 6 giorni.", "Ho aggiornato i 7 giorni."],
    ["Parchi nei primi sei giorni.", "Parchi nei 7 giorni."],
    ["He cambiado los primeros 6 días.", "He cambiado los 7 días."],
    ["He cambiado los seis primeros días.", "He cambiado los 7 días."],
    ["Parques nos primeiros 6 dias.", "Parques nos 7 dias."],
  ])("%j", (reply, now) => {
    expect(wholeChange(reply, 6, 7, 7)).toBe(now);
  });

  it("doesn't call it all the days when the trip has more", () => {
    expect(wholeChange("I changed the first 6 days.", 6, 8, 12)).toBe("I changed 8 days.");
  });

  it.each(["The first 3 days stay in Rome.", "Day 6 has the park.", "A 6 day pass covers it.", "6 of the days have a park.", "The other 6 days stay.", "I primi 3 giorni restano.", "Your first 6 daytrips."])(
    "leaves %j",
    (reply) => {
      expect(wholeChange(reply, 6, 7, 7)).toBe(reply);
    },
  );

  it("leaves a change that came whole", () => {
    expect(wholeChange("I changed the first 6 days.", 6, 6, 12)).toBe("I changed the first 6 days.");
  });
});
