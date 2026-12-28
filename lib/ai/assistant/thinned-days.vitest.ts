import { describe, expect, it } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import type { DayEdit } from "./edit-validation";
import { gapsOpened } from "./thinned-days";

const at = { lat: 41.9, lng: 12.48 };
const see = (name: string, start_time: string, duration_minutes = 120) => ({ name, type: "attraction", start_time, duration_minutes, coordinates: at }) as unknown as Activity;
const eat = (name: string, start_time: string) => ({ name, type: "restaurant", start_time, duration_minutes: 75, coordinates: at }) as unknown as Activity;
const meals = (n: number) => [eat(`Lunch ${n}`, "13:00"), eat(`Dinner ${n}`, "20:00")];
const trip: ItineraryDay[] = [1, 2, 3, 4].map((n) => ({
  day_number: n,
  date: `2027-06-0${n}`,
  activities: [see(`Church ${n}`, "09:00"), see(`Ruin ${n}`, "11:15", 90), see(`Museum ${n}`, "15:00")].concat(meals(n)),
})) as unknown as ItineraryDay[];
const thin = (n: number): DayEdit => ({ day_number: n, summary: "Fun", activities: [see(`Aquarium ${n}`, "10:00"), ...meals(n)] }) as unknown as DayEdit;

const found = (over: { edits?: DayEdit[]; message?: string; said?: string; pace?: string; before?: ItineraryDay[]; dinners?: Parameters<typeof gapsOpened>[3] } = {}) => {
  const edits = over.edits ?? [thin(2), thin(3)];
  const before = over.before ?? trip;
  const message = over.message ?? "something fun for the kids instead, every day";
  const changed = before.map((d) => ({ ...d, activities: edits.find((e) => e.day_number === d.day_number)?.activities ?? d.activities }));
  return gapsOpened({ before, changed, edits, message, said: over.said ?? message }, "Rome, Italy", over.pace, over.dinners ?? { dinners: [], early: false }).map(
    (g) => `${g.date} ${g.from}-${g.to} after ${g.after}`,
  );
};

describe("the free hours a change opens", () => {
  it("are found on each day that got another place and lost some", () => {
    expect(found()).toEqual(["2027-06-02 14:15-20:00 after Lunch 2", "2027-06-03 14:15-20:00 after Lunch 3"]);
  });

  it("count the dinner still to come", () => {
    const noDinner = { ...thin(2), activities: thin(2).activities.slice(0, 2) };
    expect(found({ edits: [noDinner] })).toEqual([]);
    const dinner = { date: "2027-06-02", after: "Lunch 2", hours: { from: 20 * 60, by: 21 * 60 } };
    expect(found({ edits: [noDinner], dinners: { dinners: [dinner], early: false } as never })).toHaveLength(1);
  });

  it("aren't a day's the change left alone, nor one's that is as full as it was", () => {
    const before = trip.map((d) => (d.day_number === 3 ? { ...d, activities: thin(3).activities } : d));
    expect(found({ before, edits: [thin(2)] })).toEqual(["2027-06-02 14:15-20:00 after Lunch 2"]);
    const swapped = { ...thin(3), activities: [see("Zoo", "10:00"), ...meals(3)] };
    expect(found({ before, edits: [swapped] })).toEqual([]);
  });

  it("aren't filled on a day that only lost places", () => {
    expect(found({ edits: [{ ...thin(2), activities: [see("Church 2", "09:00"), ...meals(2)] }] })).toEqual([]);
    expect(found({ edits: [{ ...thin(2), activities: [see("Church 3", "10:00"), ...meals(2)] }] })).toEqual([]);
  });

  it("follow the trip's pace", () => {
    const two = { ...thin(2), activities: [see("Zoo", "09:00", 60), see("Aquarium", "10:30", 60), ...meals(2)] };
    expect(found({ edits: [two] })).toHaveLength(1);
    expect(found({ edits: [two], pace: "relaxed" })).toEqual([]);
  });

  it.each([
    "make every day lighter, with parks", "we're tired, parks instead", "less packed days with parks", "too many things, parks instead", "some rest and a park each day",
    "giornate più tranquille con parchi", "troppe cose, metti parchi", "días más ligeros con parques", "demasiadas actividades, mejor parques", "dias mais leves com parques",
    "muitas atividades, prefiro parques", "take out the churches, a park is enough", "parks instead, and we're back at 17:00", "leave day 2 free, a park at most",
  ])("are theirs when they say %j", (message) => {
    expect(found({ message })).toEqual([]);
  });

  it.each(["change the rest of the days to something fun", "giorni pieni di divertimento", "días llenos de diversión para los niños", "dias cheios de diversão"])(
    "are still filled when they say %j",
    (message) => {
      expect(found({ message })).toHaveLength(2);
    },
  );

  it("are theirs when the ask a yes answers was for less", () => {
    expect(found({ message: "yes", said: "yes\nmake the days lighter" })).toEqual([]);
  });
});
