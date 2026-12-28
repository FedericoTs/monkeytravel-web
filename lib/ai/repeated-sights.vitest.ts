import { describe, expect, it } from "vitest";
import { repeatedSights, samePlace, sightQuestion, withSightReplacements, type SightRepeat } from "./repeated-sights";
import { leftOut } from "./repeated-meals";
import { nameTokens } from "@/lib/ai/assistant/saved-activities";

/** A long plan visits a sight once: a later day's visit to a place it already has gets another place of its kind. */

const stop = (start_time: string, name: string, type = "museum", lat = 22.3, lng = 114.17, duration_minutes = 120) => ({
  start_time,
  name,
  type,
  duration_minutes,
  coordinates: { lat, lng },
  location: "Central",
  description: "",
});
const day = (day_number: number, activities: ReturnType<typeof stop>[]) => ({
  day_number,
  date: `2026-12-0${day_number}`,
  activities,
});
const named = (...names: string[]) => (s: { name?: string }) => names.includes(s.name ?? "");

describe("samePlace", () => {
  const same = (a: string, b: string) => samePlace(nameTokens(a), nameTokens(b));
  it("is the same name, or the shorter one's words all in the longer when it has two or more", () => {
    expect(same("Man Mo Temple", "Man Mo Temple")).toBe(true);
    expect(same("Peak Tram", "Victoria Peak Tram & Peak Tower")).toBe(true);
    expect(same("Victoria Peak Tram & Peak Tower", "Peak Tram")).toBe(true);
    expect(same("Hong Kong Science Museum", "Hong Kong Museum of History")).toBe(false);
    // One word has to be the whole of the other.
    expect(same("Beach", "Bondi Beach")).toBe(false);
    expect(same("Louvre", "Louvre")).toBe(true);
    // Nothing to tell it by: never the same.
    expect(same("Free time", "Free time")).toBe(false);
  });
});

describe("repeatedSights", () => {
  it("finds a sight a later day visits again, and the stop before it to look near, a ride not counted", () => {
    const days = [
      day(1, [stop("09:00", "Hong Kong Museum of History"), stop("12:30", "Tim Ho Wan", "restaurant", 22.31, 114.17, 90)]),
      day(2, [
        stop("09:00", "Lan Fong Yuen", "cafe", 22.28, 114.15, 60),
        stop("09:40", "MTR to Tsim Sha Tsui", "transport", 22.29, 114.16, 15),
        stop("10:00", "Hong Kong Museum of History"),
      ]),
    ];
    expect(repeatedSights(days, "Hong Kong")).toEqual<SightRepeat[]>([
      {
        name: "Hong Kong Museum of History",
        date: "2026-12-02",
        start_time: "10:00",
        type: "museum",
        near: "Lan Fong Yuen",
        at: { lat: 22.28, lng: 114.15 },
        city: "Hong Kong",
      },
    ]);
  });

  it("finds one named a little differently, and looks near the repeat itself when nothing comes before it", () => {
    const days = [day(1, [stop("14:30", "Peak Tram", "attraction")]), day(2, [stop("09:45", "Victoria Peak Tram & Peak Tower", "landmark", 22.27, 114.15)])];
    expect(repeatedSights(days, "Hong Kong")).toEqual([
      expect.objectContaining({ name: "Victoria Peak Tram & Peak Tower", type: "landmark", near: "Victoria Peak Tram & Peak Tower", at: { lat: 22.27, lng: 114.15 } }),
    ]);
  });

  it("leaves meals, drinks, rides and stays alone, the same day twice, and a different sight", () => {
    const days = [
      day(1, [
        stop("12:30", "Tim Ho Wan", "restaurant"),
        stop("17:00", "Ozone", "bar"),
        stop("08:00", "Airport Express", "transport"),
        stop("20:00", "Hotel ICON", "accommodation"),
        stop("10:00", "Star Ferry", "attraction"),
        stop("16:00", "Star Ferry", "attraction"),
        stop("14:00", "Beach", "park"),
      ]),
      day(2, [
        stop("12:30", "Tim Ho Wan", "restaurant"),
        stop("17:00", "Ozone", "bar"),
        stop("08:00", "Airport Express", "transport"),
        stop("20:00", "Hotel ICON", "accommodation"),
        stop("14:00", "Repulse Bay Beach", "park"),
        stop("10:00", "Hong Kong Science Museum"),
      ]),
    ];
    expect(repeatedSights(days, "Hong Kong")).toEqual([]);
  });

  it("leaves a dated event at a place the plan visits on another day: New Year's Eve at the tower", () => {
    const days = [day(1, [stop("10:00", "Victoria Peak", "landmark")]), day(2, [stop("23:00", "Victoria Peak", "event")])];
    expect(repeatedSights(days, "Hong Kong")).toEqual([]);
    // The same visit twice is still a repeat.
    expect(repeatedSights([day(1, [stop("10:00", "Victoria Peak", "landmark")]), day(2, [stop("15:00", "Victoria Peak", "landmark")])], "Hong Kong")).toHaveLength(1);
  });

  it("keeps the visit they asked for by name and replaces the other, even when it comes first", () => {
    const days = [day(1, [stop("14:30", "Hong Kong Disneyland", "attraction")]), day(2, [stop("09:00", "Hong Kong Disneyland", "attraction")])];
    expect(repeatedSights(days, "Hong Kong", named("Hong Kong Disneyland")).map((w) => w.date)).toEqual(["2026-12-02"]);
    const later = [day(1, [stop("14:30", "Disneyland Park", "attraction")]), day(2, [stop("09:00", "Hong Kong Disneyland Park", "attraction")])];
    expect(repeatedSights(later, "Hong Kong", named("Hong Kong Disneyland Park")).map((w) => `${w.date} ${w.name}`)).toEqual([
      "2026-12-01 Disneyland Park",
    ]);
  });

  it("never takes a fixed plan for the repeat: the planned visit to its place is, on whichever day it falls", () => {
    const tour = { ...stop("14:00", "Miramare Castle tour", "activity"), locked: true, anchor_id: "tour" };
    const visit = stop("10:00", "Miramare Castle", "attraction");
    // The fixed plan comes later: the planned visit before it is the one to replace.
    const before = [day(1, [visit]), day(2, [stop("09:00", "Caffè San Marco", "cafe"), tour])];
    expect(repeatedSights(before, "Trieste").map((w) => `${w.date} ${w.name}`)).toEqual(["2026-12-01 Miramare Castle"]);
    // The fixed plan comes first: the planned visit after it is, as for any repeat.
    expect(repeatedSights([day(1, [tour]), day(2, [visit])], "Trieste").map((w) => `${w.date} ${w.name}`)).toEqual(["2026-12-02 Miramare Castle"]);
    // A visit they asked for by name gives way to their fixed plan there too.
    expect(repeatedSights(before, "Trieste", named("Miramare Castle")).map((w) => `${w.date} ${w.name}`)).toEqual(["2026-12-01 Miramare Castle"]);
  });

  it("leaves two fixed plans at one place, and still finds a planned visit to it on a third day", () => {
    const first = { ...stop("10:00", "Miramare Castle tour", "activity"), locked: true, anchor_id: "first" };
    const second = { ...stop("15:00", "Miramare Castle tour", "activity"), locked: true, anchor_id: "second" };
    expect(repeatedSights([day(1, [first]), day(2, [second])], "Trieste")).toEqual([]);
    const third = [day(1, [first]), day(2, [second]), day(3, [stop("10:00", "Miramare Castle", "attraction")])];
    expect(repeatedSights(third, "Trieste").map((w) => `${w.date} ${w.name}`)).toEqual(["2026-12-03 Miramare Castle"]);
  });

  it("names the day's city on a trip through several, and asks about ten at most", () => {
    const routeDays = [
      { ...day(1, [stop("10:00", "Louvre")]), city: "Paris" },
      { ...day(2, [stop("10:00", "Louvre")]), city: "Paris" },
    ];
    expect(repeatedSights(routeDays, "France")[0].city).toBe("Paris");
    const words = ["Amber", "Birch", "Cedar", "Delta", "Ember", "Fable", "Grove", "Haven", "Ivory", "Jasper", "Kestrel", "Lumen"];
    const sights = words.map((w) => stop("10:00", `${w} Gallery`));
    const many = [day(1, sights), day(2, sights.map((s) => ({ ...s })))];
    expect(repeatedSights(many, "Hong Kong")).toHaveLength(10);
  });

  it("can't look for one without the day's date or the visit's time", () => {
    const days = [day(1, [stop("10:00", "Man Mo Temple")]), { day_number: 2, activities: [stop("10:00", "Man Mo Temple")] }];
    expect(repeatedSights(days, "Hong Kong")).toEqual([]);
  });
});

describe("sightQuestion", () => {
  it("asks for another place of each kind near the stop named, at its date and time, none the plan has", () => {
    const wanted: SightRepeat[] = [
      { name: "Man Mo Temple", date: "2026-12-09", start_time: "14:15", type: "landmark", near: "Bubba Gump", at: { lat: 22.27, lng: 114.15 }, city: "Hong Kong" },
    ];
    const q = sightQuestion(wanted, { language: "it", taken: ["Man Mo Temple", "Peak Tram"] });
    expect(q).toContain("1. Hong Kong, 2026-12-09 at 14:15, near Bubba Gump (22.27000, 114.15000), instead of Man Mo Temple (landmark)");
    // The places it has come before the visits, and three are asked for each.
    const has = q.indexOf("It already has these places: Man Mo Temple; Peak Tram.");
    expect(has).toBeGreaterThanOrEqual(0);
    expect(has).toBeLessThan(q.indexOf("1. Hong Kong"));
    expect(q).toContain("name three other real places to visit instead, best first: none of the places it already has");
    expect(q).toContain("in Italian");
    expect(q).not.toContain("asked for this change");
    const told = sightQuestion(wanted, { language: "it", asked: `no temples,\n fun for the kids ${"x".repeat(400)}` });
    expect(told).toContain(`asked for this change to the trip: "no temples, fun for the kids ${"x".repeat(271)}". Every place must suit it, and none be of a kind they want less of.`);
  });
});

describe("withSightReplacements", () => {
  const days = [
    day(1, [stop("09:00", "Hong Kong Museum of History"), stop("14:30", "Peak Tram", "attraction")]),
    day(2, [stop("09:00", "Lan Fong Yuen", "cafe", 22.28, 114.15, 60), stop("10:00", "Hong Kong Museum of History")]),
  ];
  const wanted = repeatedSights(days, "Hong Kong");
  const place = (name: string, lat = 22.282, lng = 114.152) => ({ name, description: "Old police station.", location: "Central", coordinates: { lat, lng } });
  const offers = (...places: unknown[]) => ({ replacements: [{ n: 1, places }] });

  it("puts the offered place in the repeat's place, at its time and length, as its kind", () => {
    const { days: out, replaced } = withSightReplacements(days, wanted, offers(place("Tai Kwun")));
    expect(replaced).toBe(1);
    expect(out[1].activities.map((a) => a.name)).toEqual(["Lan Fong Yuen", "Tai Kwun"]);
    expect(out[1].activities[1]).toMatchObject({ start_time: "10:00", duration_minutes: 120, type: "museum" });
    expect(out[0]).toBe(days[0]);
  });

  it("finds the repeat on its day wherever the closing-day order has put that day", () => {
    // The two days swap dates, as lib/ai/closing-days.ts orders days.
    const moved = [{ ...days[1], day_number: 1, date: days[0].date }, { ...days[0], day_number: 2, date: days[1].date }];
    const { days: out, replaced } = withSightReplacements(moved, wanted, offers(place("Tai Kwun")));
    expect(replaced).toBe(1);
    expect(out[0].activities.map((a) => a.name)).toEqual(["Lan Fong Yuen", "Tai Kwun"]);
    expect(out[1]).toBe(moved[1]);
  });

  it("takes the first offer that can go in, of three at most", () => {
    const pick = (...places: unknown[]) => withSightReplacements(days, wanted, offers(...places)).days[1].activities[1].name;
    // The plan has it, then too far: the third goes in.
    expect(pick(place("Peak Tram"), place("Tai Kwun", 22.6, 114.4), place("PMQ"))).toBe("PMQ");
    expect(pick(null, place("PMQ"))).toBe("PMQ");
    // A fourth isn't looked at.
    expect(pick(place("Peak Tram"), place("Peak Tram"), place("Peak Tram"), place("PMQ"))).toBe("Hong Kong Museum of History");
  });

  it("takes a second answer's place for a repeat the first couldn't replace, and keeps the first's when it went in", () => {
    const twice = (first: unknown[], second: unknown[]) =>
      withSightReplacements(days, wanted, { replacements: [{ n: 1, places: first }, { n: 1, places: second }] });
    // The first answer named only a place the plan has: the second's goes in.
    expect(twice([place("Peak Tram")], [place("Tai Kwun")]).days[1].activities[1].name).toBe("Tai Kwun");
    // Both could: the first's stays, and the repeat is replaced once.
    const both = twice([place("Tai Kwun")], [place("PMQ")]);
    expect(both.days[1].activities.map((a) => a.name)).toEqual(["Lan Fong Yuen", "Tai Kwun"]);
    expect(both.replaced).toBe(1);
  });

  it("leaves the repeat when no offer can go in, the visit is unnumbered, or the repeat is gone", () => {
    const keep = (answer: unknown, from = days) => withSightReplacements(from, wanted, answer as never).replaced;
    expect(keep(offers(place("Tai Kwun", 22.6, 114.4)))).toBe(0);
    expect(keep(offers(place("Victoria Peak Tram")))).toBe(0);
    expect(keep({ replacements: [{ n: 7, places: [place("Tai Kwun")] }] })).toBe(0);
    expect(keep({ replacements: [{ n: 1, places: "Tai Kwun" }] })).toBe(0);
    expect(keep({})).toBe(0);
    const moved = [days[0], day(2, [days[1].activities[0], { ...days[1].activities[1], start_time: "15:00" }])];
    expect(keep(offers(place("Tai Kwun")), moved)).toBe(0);
  });

  it("says why each repeat asked about keeps its place: its first answer's first offer turned away, or none", () => {
    const left = (answer: unknown, from = days) => leftOut(wanted, withSightReplacements(from, wanted, answer as never));
    expect(left({})).toEqual({ unanswered: 1 });
    expect(left({ replacements: [{ n: 7, places: [place("Tai Kwun")] }] })).toEqual({ unanswered: 1 });
    expect(left(offers())).toEqual({ unanswered: 1 });
    expect(left(offers({ name: "Tai Kwun", description: "" }))).toEqual({ unreal: 1 });
    // A name of words any place could have names nowhere.
    expect(left(offers(place("free time")))).toEqual({ unreal: 1 });
    expect(left(offers(place("Tai Kwun", 22.6, 114.4)))).toEqual({ far: 1 });
    expect(left(offers(place("Victoria Peak Tram")))).toEqual({ taken: 1 });
    // The answer's first offer is its reason, whatever the others were.
    expect(left(offers(place("Peak Tram"), place("Tai Kwun", 22.6, 114.4)))).toEqual({ taken: 1 });
    // Gone from its day by now: the repeat moved to another hour since it was asked about.
    const moved = [days[0], day(2, [days[1].activities[0], { ...days[1].activities[1], start_time: "15:00" }])];
    expect(left(offers(place("Tai Kwun")), moved)).toEqual({ gone: 1 });
    // The first answer turned away for a repeat is its reason; one that goes in after it leaves nothing to say.
    const twice = (first: unknown[], second: unknown[]) => left({ replacements: [{ n: 1, places: first }, { n: 1, places: second }] });
    expect(twice([place("Tai Kwun", 22.6, 114.4)], [place("Peak Tram")])).toEqual({ far: 1 });
    expect(twice([place("Peak Tram")], [place("Tai Kwun")])).toEqual({});
  });

  it("never puts a place where a fixed plan is, even asked to, and says so", () => {
    const tour = { ...stop("14:00", "Miramare Castle tour", "activity"), locked: true, anchor_id: "tour" };
    const fixed = [day(1, [stop("09:00", "Caffè San Marco", "cafe"), tour])];
    const asked: SightRepeat[] = [
      { name: "Miramare Castle tour", date: "2026-12-01", start_time: "14:00", type: "activity", near: "Caffè San Marco", at: { lat: 22.3, lng: 114.17 }, city: "Trieste" },
    ];
    const out = withSightReplacements(fixed, asked, offers(place("Faro della Vittoria", 22.3, 114.17)));
    expect(out.replaced).toBe(0);
    expect(out.days[0].activities[1]).toBe(tour);
    expect(leftOut(asked, out)).toEqual({ fixed: 1 });
  });
});
