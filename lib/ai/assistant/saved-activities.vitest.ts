/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import type { ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { keepSavedActivities, sameKind, sameWord, takenOut } from "./saved-activities";

/**
 * The model gives a saved stop another language's word for its kind of place: "Jardin du Luxembourg" for the plan's
 * "Luxembourg Gardens", "Château de Versailles" for the "Palace of Versailles". It is the saved stop, and nothing was
 * taken out; another place of that kind is still another place.
 */

const act = (name: string, start_time = "10:00", extra: Record<string, unknown> = {}) =>
  ({ name, start_time, time_slot: "morning", duration_minutes: 90, type: "attraction", ...extra }) as unknown as DayEdit["activities"][number];
const day = (n: number, activities: DayEdit["activities"]) => ({ day_number: n, activities }) as unknown as ItineraryDay;
const edit = (n: number, activities: DayEdit["activities"]): DayEdit => ({ day_number: n, summary: `Day ${n}`, activities });
const named = (e: DayEdit) => e.activities.map((a) => [a.name, (a as { id?: string }).id, a.start_time]);

describe("sameKind", () => {
  it.each([
    ["jardin", "gardens"],
    ["plaza", "square"],
    ["iglesia", "church"],
    ["duomo", "cathedral"],
    ["chateau", "palace"],
    ["chateau", "castle"],
    ["ponte", "bridge"],
    ["torre", "tower"],
    ["mercat", "market"],
    ["parc", "park"],
    ["praia", "beach"],
    ["gare", "station"],
    ["lac", "lake"],
    ["isola", "island"],
    ["galeria", "gallery"],
    ["teatro", "theatre"],
    ["mirador", "viewpoint"],
    ["capilla", "chapel"],
    ["abadia", "abbey"],
    ["mezquita", "mosque"],
    ["biblioteca", "library"],
    ["cementerio", "cemetery"],
    ["cataratas", "falls"],
    ["barri", "quarter"],
  ])("knows %s and %s are one kind of place, which their letters don't tell", (a, b) => {
    expect(sameKind(a, b)).toBe(true);
    expect(sameKind(b, a)).toBe(true);
    expect(sameWord(a, b)).toBe(false);
  });

  it.each([
    ["jardin", "park"],
    ["chateau", "bridge"],
    ["musee", "gardens"],
    ["parc", "parcel"],
    ["luxembourg", "luxembourg"],
  ])("doesn't take %s and %s for one kind", (a, b) => {
    expect(sameKind(a, b)).toBe(false);
  });
});

describe("a saved stop under its name in another language", () => {
  const paris = [
    day(4, [act("Luxembourg Gardens", "10:00", { id: "p1" }), act("Lunch at Café de Flore", "13:00", { id: "p2", type: "restaurant" })]),
    day(7, [act("Palace of Versailles", "09:30", { id: "v1" }), act("Gardens of Versailles", "13:30", { id: "v2" })]),
  ];

  it("is the saved stop at its new time, and nothing was taken out", () => {
    const kept = keepSavedActivities(paris, [
      edit(4, [act("Jardin du Luxembourg", "11:00"), act("Lunch at Café de Flore", "13:00", { type: "restaurant" }), act("Sailboats on the Grand Bassin", "15:00")]),
    ]);
    expect(named(kept[0])).toEqual([
      ["Luxembourg Gardens", "p1", "11:00"],
      ["Lunch at Café de Flore", "p2", "13:00"],
      ["Sailboats on the Grand Bassin", undefined, "15:00"],
    ]);
    expect(takenOut(paris, kept)).toEqual([]);
  });

  it("knows a château for the palace and gardens put in French", () => {
    const kept = keepSavedActivities(paris, [edit(7, [act("Château de Versailles", "09:00"), act("Jardins de Versailles", "13:00")])]);
    expect(named(kept[0])).toEqual([
      ["Palace of Versailles", "v1", "09:00"],
      ["Gardens of Versailles", "v2", "13:00"],
    ]);
    expect(takenOut(paris, kept)).toEqual([]);
  });

  it("still names the garden when another place took its time", () => {
    const museum = keepSavedActivities(paris, [edit(4, [act("Musée du Luxembourg", "11:00"), act("Lunch at Café de Flore", "13:00", { type: "restaurant" })])]);
    expect(named(museum[0])[0]).toEqual(["Musée du Luxembourg", undefined, "11:00"]);
    expect(takenOut(paris, museum)).toEqual(["Luxembourg Gardens"]);
    // Another garden: its word for a garden doesn't stand in for the one at Versailles, kept or not.
    const other = keepSavedActivities(paris, [edit(7, [act("Palace of Versailles", "09:30"), act("Jardin d'Acclimatation", "14:00")])]);
    expect(named(other[0])).toEqual([
      ["Palace of Versailles", "v1", "09:30"],
      ["Jardin d'Acclimatation", undefined, "14:00"],
    ]);
    expect(takenOut(paris, other)).toEqual(["Gardens of Versailles"]);
  });
});
