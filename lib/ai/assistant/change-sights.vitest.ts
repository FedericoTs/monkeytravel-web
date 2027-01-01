import { describe, expect, it } from "vitest";
import type { Activity, ItineraryDay } from "@/types";
import { changeSights, withOtherSights } from "./change-sights";
import type { DayEdit } from "./edit-validation";

const at = { lat: 41.9, lng: 12.48 };
const see = (name: string, start_time = "10:00", over: Partial<Activity> = {}) =>
  ({ name, type: "attraction", start_time, duration_minutes: 90, coordinates: at, ...over }) as unknown as Activity;
const lunch = see("Trattoria Luzzi", "13:00", { type: "restaurant" });
const trip = [1, 2, 3, 4].map((n) => ({ day_number: n, date: `2027-06-0${n}`, activities: [see(`Church ${n}`), lunch] })) as unknown as ItineraryDay[];
const day = (n: number, ...activities: Activity[]) => ({ day_number: n, summary: "Fun", activities }) as unknown as DayEdit;
const zooTwice = [day(2, see("Roma Zoo Park"), lunch), day(4, see("Technotown"), lunch, see("Roma Zoo Park", "15:00"))];
const found = (edits: DayEdit[], over: { said?: string; later?: number[]; days?: ItineraryDay[] } = {}) =>
  changeSights(over.days ?? trip, edits, { destination: "Rome, Italy", said: over.said ?? "something fun for the kids every day", later: over.later }).map(
    (r) => `${r.name} ${r.date} ${r.start_time} near ${r.near}, kept on ${r.keptOn}`,
  );

describe("a sight the change puts on two days", () => {
  it("is found on the later one, written a little differently too, and never a restaurant", () => {
    expect(found(zooTwice)).toEqual([
      "Roma Zoo Park 2027-06-04 15:00 near Trattoria Luzzi, kept on 2",
    ]);
    expect(found([day(2, see("Explora Museo dei Bambini")), day(3, see("Explora - Il Museo dei Bambini di Roma"))])).toHaveLength(1);
  });

  it("is the change's own visit when the other day had it already", () => {
    const days = trip.map((d) => (d.day_number === 4 ? { ...d, activities: [see("Roma Zoo Park"), lunch] } : d));
    const want = ["Roma Zoo Park 2027-06-02 10:00 near Roma Zoo Park, kept on 4"];
    expect(found([day(2, see("Roma Zoo Park"), lunch)], { days })).toEqual(want);
    expect(found([day(2, see("Roma Zoo Park"), lunch), day(4, see("Roma Zoo Park"), see("Technotown", "15:00"))], { days })).toEqual(want);
  });

  it("stays when both days had it, when they named it, and when it is a fixed plan", () => {
    const both = trip.map((d) => (d.day_number > 2 ? { ...d, activities: [see("Roma Zoo Park"), lunch] } : d));
    expect(found([day(3, see("Roma Zoo Park")), day(4, see("Roma Zoo Park"), see("Technotown", "15:00"))], { days: both })).toEqual([]);
    const twice = [day(2, see("Roma Zoo Park")), day(4, see("Roma Zoo Park"))];
    expect(found(twice)).toHaveLength(1);
    expect(found(twice, { said: "the Roma Zoo Park on day 2 and day 4" })).toEqual([]);
    expect(found([day(2, see("Roma Zoo Park")), day(4, see("Roma Zoo Park", "10:00", { locked: true } as Partial<Activity>))])).toEqual([
      "Roma Zoo Park 2027-06-02 10:00 near Roma Zoo Park, kept on 4",
    ]);
  });

  describe("that they asked for without its name", () => {
    const tour = see("Trastevere Evening Food Tour", "17:30");
    const days = trip.map((d) => (d.day_number === 4 ? { ...d, activities: [see("Trastevere Food Tour", "18:00"), lunch] } : d));
    const one = [day(2, see("Church 2"), lunch, see("Tram 8", "17:00", { type: "transport" }), tour)];
    const more = [day(1, see("Technotown"), lunch), ...one];

    it("stays at the time they gave, on the one day of the change or a day they named", () => {
      expect(found(one, { days, said: "Bitte am 2. Tag ab 17:30 eintragen" })).toEqual([]);
      expect(found(one, { days, said: "Bitte am 2. Tag ab 16:00 eintragen" })).toHaveLength(1);
      expect(found(more, { days, said: "mais comida no dia 2 às 17h30, e mude o dia 1" })).toEqual([]);
      expect(found(more, { days, said: "something new every day, back by 17:30" })).toHaveLength(1);
    });

    it("stays when it is the one their link is about, and all the change adds beside a link that says nothing", () => {
      expect(found(more, { days, said: "am Abend: https://tours.example/rom-l33/trastevere-food-tour-am-abend-t12/" })).toEqual([]);
      expect(found(more, { days, said: "am Abend: https://tours.example/rom-l33/vatikan-ohne-warten-t7/" })).toHaveLength(1);
      expect(found(one, { days, said: "das hier bitte: www.tours.example/t12%E0%A4" })).toEqual([]);
      expect(found(one, { days, said: "das hier bitte" })).toHaveLength(1);
    });

    it("is known from a link's words as a browser writes them", () => {
      const walk = (name: string) => [day(1, see("Technotown"), lunch), day(2, see(name, "16:00"), lunch)];
      const had = trip.map((d) => (d.day_number === 4 ? { ...d, activities: [see("Führung Ostia")] } : d));
      expect(found(walk("Führung Ostia"), { days: had, said: "https://tours.example/f%C3%BChrung-am-meer" })).toEqual([]);
    });

    it("doesn't take a link's numbers for a time", () => {
      expect(found(one, { days, said: "https://tours.example/a?slot=17:30 https://tours.example/b", later: [] })).toEqual([]);
      expect(found(more, { days, said: "day 2: https://tours.example/vatikan?slot=17:30" })).toHaveLength(1);
    });
  });

  it("is a habit from three days on", () => {
    expect(found([2, 3, 4].map((n) => day(n, see("Villa Borghese Gardens", "08:00"), see(`Museum ${n}`))), { said: "a run in the park each morning" })).toEqual([]);
  });

  it("waits for a day of the change still to come", () => {
    const days = trip.map((d) => (d.day_number === 4 ? { ...d, activities: [see("Roma Zoo Park"), lunch] } : d));
    expect(found([day(2, see("Roma Zoo Park"), lunch)], { days, later: [4] })).toEqual([]);
  });

  it("has a day with no date of its own, on a longer trip", () => {
    expect(found([day(2, see("Roma Zoo Park")), day(5, see("Roma Zoo Park"))])).toEqual(["Roma Zoo Park day 5 10:00 near Roma Zoo Park, kept on 2"]);
  });
});

describe("the place in its stead", () => {
  const wanted = changeSights(trip, zooTwice, { destination: "Rome, Italy", said: "fun" });
  const offer = (name: string) => ({ name, description: "Rides", location: "EUR", coordinates: at });

  it("goes in at the repeat's time on the later day only, and not when the trip has it", () => {
    const out = withOtherSights(trip, { edits: zooTwice, reply: "" }, wanted, { replacements: [{ n: 1, places: [offer("Church 1"), offer("Luneur Park")] }] });
    expect(out.edits.map((e) => e.activities.map((a) => `${a.start_time} ${a.name}`))).toEqual([
      ["10:00 Roma Zoo Park", "13:00 Trattoria Luzzi"],
      ["10:00 Technotown", "13:00 Trattoria Luzzi", "15:00 Luneur Park"],
    ]);
    expect(out.done.map((d) => d.name)).toEqual(["Roma Zoo Park"]);
  });

  it("has its name in the reply on its day, when the reply named the sight for both", () => {
    const answer = { replacements: [{ n: 1, places: [offer("Luneur Park")] }] };
    const reply = (text: string, kept = wanted) => withOtherSights(trip, { edits: zooTwice, reply: text }, kept, answer).reply;
    expect(reply("Day 2: Roma Zoo Park. Day 4: Technotown, Roma Zoo Park.")).toBe("Day 2: Roma Zoo Park. Day 4: Technotown, Luneur Park.");
    expect(reply("Fun days, with the Roma Zoo Park.")).toBe("Fun days, with the Roma Zoo Park.");
    const before = wanted.map((w) => ({ ...w, keptOn: 5 }));
    expect(reply("Day 4: Roma Zoo Park. Day 5: Roma Zoo Park.", before)).toBe("Day 4: Luneur Park. Day 5: Roma Zoo Park.");
  });

  it("leaves the repeat when none comes", () => {
    const out = withOtherSights(trip, { edits: zooTwice, reply: "" }, wanted, {});
    expect(out.edits.map((e) => e.activities)).toEqual(zooTwice.map((e) => e.activities));
    expect(out.done).toEqual([]);
  });
});
