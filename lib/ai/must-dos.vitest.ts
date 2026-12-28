import { afterEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "@/types";

/**
 * Plans left out must-dos the traveller named: Ichiran ramen and shopping in
 * Harajuku on a Tokyo trip, a palace typed with a letter off. Once a plan is
 * written, the must-dos it holds nowhere get one short question, and each
 * answer goes in only when it fits its day.
 */

let answer: () => Promise<{ response: { text: () => string; usageMetadata?: object } }>;
const generateContent = vi.fn((_question: string) => answer());
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: { getGenerativeModel: () => ({ generateContent }) },
}));

import { askedByName, askForFreedHours, askForMustDos, keepMustDos, missingMustDos, withMustDos, type MustDoAnswer } from "./must-dos";
import { mustDosStillToPlan } from "./must-do-match";

const at = (start_time: string, name: string, lat = 35.7148, lng = 139.7967, extra: Partial<Activity> = {}) =>
  ({ start_time, duration_minutes: 90, name, type: "attraction", description: "", location: "", coordinates: { lat, lng }, tips: [], booking_required: false, time_slot: "morning", ...extra }) as Activity;
const plan = (names: string[][]) => names.map((list, i) => ({ day_number: i + 1, date: `2026-12-0${i + 3}`, activities: list.map((n) => at("10:00", n)) }));
const tokyo = () => [
  { day_number: 1, date: "2026-12-03", activities: [at("09:00", "Senso-ji"), at("12:00", "Monja Street Restaurant", 35.6655, 139.7837, { duration_minutes: 60, type: "restaurant" }), at("19:00", "Omoide Yokocho", 35.6932, 139.6995)] },
  { day_number: 2, date: "2026-12-04", activities: [at("09:30", "Shinjuku Gyoen National Garden", 35.6852, 139.71), at("14:00", "Akihabara Electric Town", 35.6984, 139.7731, { duration_minutes: 150 }), at("17:00", "Flight to Osaka", 35.5494, 139.7798, { type: "transport", locked: true })] },
];
const named = (days: Array<{ day_number: number; activities: Activity[] }>) => days.map((d) => `${d.day_number}: ${d.activities.map((a) => `${a.start_time} ${a.name}`).join(" | ")}`);
const ichiran = (extra: Record<string, unknown> = {}) => ({
  must_do: 1,
  day_number: 1,
  replaces: "Monja Street Restaurant",
  activity: { start_time: "12:00", duration_minutes: 60, name: "Ichiran Asakusa", type: "restaurant", description: "Ramen in a booth.", location: "Asakusa", coordinates: { lat: 35.7101, lng: 139.7967 }, ...extra },
});

afterEach(() => {
  vi.unstubAllEnvs();
  generateContent.mockClear();
});

describe("missingMustDos", () => {
  it("finds a must-do no activity holds, and not one held under a fuller name", () => {
    const days = plan([["Plitvice Lakes National Park", "Louisville Slugger Museum & Factory"], ["Triund Trek", "Haeundae Beach"]]);
    expect(missingMustDos(["Plitvice national", "Louisville Slugger Factory", "Triund Trek", "Gangchon Rail Bike", "Haeundae Sky Capsule"], days)).toEqual([
      "Gangchon Rail Bike",
      "Haeundae Sky Capsule",
    ]);
  });

  it("takes a name a letter off for the place", () => {
    const days = plan([["Gyeongbokgung Palace", "Casa Batlló"], ["Acatenango"]]);
    expect(missingMustDos(["gyeongbukgung palace", "casa batilo", "Acatanango"], days)).toEqual([]);
  });

  // Typed on a phone in plain letters, written in the plan with joined ones (œ, ı, ł): the same places.
  it("finds a must-do typed in plain letters in a stop written with joined ones, and the other way round", () => {
    const days = plan([["Basilique du Sacré-Cœur de Montmartre", "Topkapı Palace"], ["Lazienki Park"]]);
    expect(missingMustDos(["Sacre Coeur", "Topkapi palace", "Łazienki Park"], days)).toEqual([]);
  });

  it("looks for what tells a must-do apart, not for what kind of thing it is", () => {
    const days = plan([["Ichiran Shibuya", "Takeshita Street, Harajuku"], ["Giant Panda Base", "Harbor Ridge Winery"]]);
    expect(missingMustDos(["Ichiran ramen", "Shopping in harajuku", "pandas", "Wineries", "Lake Como"], days)).toEqual(["Lake Como"]);
  });

  it("never finds a wish missing", () => {
    expect(missingMustDos(["eat good food", "take cute pics", "Kids activities", "nature", "museums", "explore"], plan([["Senso-ji"]]))).toEqual([]);
  });

  // Wishes are typed in the traveller's own language, and a kind of place alone names none: each one found "missing"
  // cost the plan a question to the model, answered by the places already in it.
  it("never finds a wish missing in Italian, Spanish or Portuguese either, nor a kind of place alone", () => {
    const wishes = ["Mangiare cose tipiche", "Conocer los lugares famosos", "Provar os melhores doces e comer barato", "terme", "spa", "gelaterie e pasticcerie"];
    expect(missingMustDos(wishes, plan([["Senso-ji"]]))).toEqual([]);
  });

  // A must-do can carry another name in brackets, and the plan may write either one.
  it("takes a name in brackets as the same place under another name, and a note in brackets as no name", () => {
    expect(missingMustDos(["Hagia Sophia (Ayasofya)"], plan([["Ayasofya Mosque"]]))).toEqual([]);
    expect(missingMustDos(["Hagia Sophia (Ayasofya)"], plan([["Hagia Sophia Grand Mosque"]]))).toEqual([]);
    expect(missingMustDos(["Hagia Sophia (Ayasofya)"], plan([["Blue Mosque"]]))).toEqual(["Hagia Sophia (Ayasofya)"]);
    expect(missingMustDos(["Montserrat (if possible)"], plan([["Montserrat Monastery"]]))).toEqual([]);
    expect(missingMustDos(["Montserrat (if possible)"], plan([["Sagrada Familia"]]))).toEqual(["Montserrat (if possible)"]);
  });
});

describe("mustDosStillToPlan", () => {
  it("keeps the must-dos the days written so far don't hold, and drops the ones they do", () => {
    const days = plan([["Castello di Miramare", "Piazza Unità d'Italia"], ["Gyeongbokgung Palace"]]);
    expect(mustDosStillToPlan(["Miramare Castle", "Risiera di San Sabba", "gyeongbukgung palace", "Grotta Gigante"], days)).toEqual(["Risiera di San Sabba", "Grotta Gigante"]);
  });

  it("keeps every wish, which no one stop settles", () => {
    expect(mustDosStillToPlan(["eat good food", "museums", "Senso-ji"], plan([["Senso-ji", "Tokyo National Museum"]]))).toEqual(["eat good food", "museums"]);
  });

  it("reads a list typed as one must-do thing by thing, each once", () => {
    expect(mustDosStillToPlan(["Senso-ji, Ichiran ramen, pandas", "pandas"], plan([["Senso-ji"]]))).toEqual(["Ichiran ramen", "pandas"]);
  });

  it("keeps them all while nothing is written", () => {
    expect(mustDosStillToPlan(["Senso-ji", "eat good food"], [])).toEqual(["Senso-ji", "eat good food"]);
  });

  it("drops a must-do the days hold under the name in its brackets, and keeps a wish in another language", () => {
    expect(mustDosStillToPlan(["Hagia Sophia (Ayasofya)", "Mangiare cose tipiche"], plan([["Ayasofya Mosque"]]))).toEqual(["Mangiare cose tipiche"]);
  });

  it("checks each thing of a must-do that lists several", () => {
    expect(missingMustDos(["Senso-ji, Ichiran ramen", "Empire State Building - Statue of Liberty"], plan([["Senso-ji", "Empire State Building"]]))).toEqual([
      "Ichiran ramen",
      "Statue of Liberty",
    ]);
  });
});

describe("askedByName", () => {
  it("knows a stop by a must-do's whole name, a letter off allowed", () => {
    const asked = askedByName(["Tower of London, Victoria and Albert Museum", "Gyeongbukgung palace"]);
    expect(asked({ name: "Tower of London" })).toBe(true);
    expect(asked({ name: "The Tower of London and the Crown Jewels" })).toBe(true);
    expect(asked({ name: "Victoria and Albert Museum" })).toBe(true);
    expect(asked({ name: "Gyeongbokgung Palace" })).toBe(true);
    // On a London trip only "London" tells the Tower apart: the whole name is what was asked for.
    expect(asked({ name: "London Eye" })).toBe(false);
    expect(asked({ name: "Tower Bridge" })).toBe(false);
    expect(asked({ name: "Natural History Museum" })).toBe(false);
    expect(asked({})).toBe(false);
  });

  it("takes no stop for a wish, a kind alone, or no must-dos", () => {
    expect(askedByName(["eat good food", "museums"])({ name: "British Museum" })).toBe(false);
    expect(askedByName(undefined)({ name: "British Museum" })).toBe(false);
    expect(askedByName([])({ name: "British Museum" })).toBe(false);
  });

  it("knows a stop by either name of a must-do with another in brackets, and by no note in brackets", () => {
    const asked = askedByName(["Hagia Sophia (Ayasofya)", "Montserrat (if possible)"]);
    expect(asked({ name: "Ayasofya" })).toBe(true);
    expect(asked({ name: "Hagia Sophia" })).toBe(true);
    expect(asked({ name: "Montserrat Monastery" })).toBe(true);
    expect(asked({ name: "Blue Mosque" })).toBe(false);
  });
});

describe("withMustDos", () => {
  it("puts an answer's activity on its day, in time order, in place of the one it replaces", () => {
    const input = tokyo();
    const { days, added } = withMustDos(input, ["Ichiran ramen"], { added: [ichiran()] });
    expect(added).toEqual(["Ichiran ramen"]);
    expect(named(days)[0]).toBe("1: 09:00 Senso-ji | 12:00 Ichiran Asakusa | 19:00 Omoide Yokocho");
    expect(days[0].activities[1]).toMatchObject({ type: "restaurant", time_slot: "afternoon", booking_required: false, tips: [] });
    expect(days[1]).toBe(input[1]);
  });

  it("puts one in at a free time with nothing replaced", () => {
    const { days } = withMustDos(tokyo(), ["Ichiran ramen"], { added: [{ ...ichiran({ start_time: "15:00" }), replaces: "" }] });
    expect(named(days)[0]).toBe("1: 09:00 Senso-ji | 12:00 Monja Street Restaurant | 15:00 Ichiran Asakusa | 19:00 Omoide Yokocho");
  });

  it("turns down an answer that isn't a place at a time", () => {
    const turnedDown = (entry: MustDoAnswer["added"]) => withMustDos(tokyo(), ["Ichiran ramen"], { added: entry }).added;
    // No point, no time, a number not on the list.
    expect(turnedDown([ichiran({ coordinates: { lat: 0, lng: 0 } })])).toEqual([]);
    expect(turnedDown([ichiran({ start_time: "noon" })])).toEqual([]);
    expect(turnedDown([{ ...ichiran(), must_do: 2 }])).toEqual([]);
    // A place the plan already has.
    expect(turnedDown([ichiran({ name: "Omoide Yokocho" })])).toEqual([]);
  });

  it("never takes out a fixed plan or a transfer to make room", () => {
    const flight = { ...ichiran({ start_time: "17:00" }), day_number: 2, replaces: "Flight to Osaka" };
    const kept = (days: ReturnType<typeof tokyo>, entry: typeof flight, name: string) => {
      const out = withMustDos(days, ["Ichiran ramen"], { added: [entry] }).days;
      expect(named(out)[1]).toContain(`17:00 ${name}`);
      expect(named(out)[1]).not.toContain("Ichiran");
    };
    kept(tokyo(), flight, "Flight to Osaka");
    const train = tokyo().map((d) => ({ ...d, activities: d.activities.map((a) => (a.locked ? { ...a, name: "Train to Osaka", locked: undefined } : a)) }));
    kept(train, { ...flight, replaces: "Train to Osaka" }, "Train to Osaka");
    const ceremony = tokyo().map((d) => ({ ...d, activities: d.activities.map((a) => (a.locked ? { ...a, name: "Tea ceremony", type: "event" } : a)) }));
    kept(ceremony, { ...flight, replaces: "Tea ceremony" }, "Tea ceremony");
  });

  it("puts each must-do in once", () => {
    const { days, added } = withMustDos(tokyo(), ["Ichiran ramen"], { added: [ichiran(), { ...ichiran({ name: "Ichiran Shibuya", start_time: "16:00" }), replaces: "" }] });
    expect(added).toEqual(["Ichiran ramen"]);
    expect(named(days)[0]).not.toContain("Shibuya");
  });

  it("on a trip through two cities, keeps a place on its own city's days", () => {
    const korea = [
      { day_number: 1, date: "2026-12-10", city: "Busan", activities: [at("10:00", "Haeundae Beach", 35.1587, 129.1604), at("15:00", "Jagalchi Market", 35.0966, 129.0306)] },
      { day_number: 2, date: "2026-12-11", city: "Seoul", activities: [at("10:00", "N Seoul Tower", 37.5512, 126.9882), at("15:00", "Bukchon Hanok Village", 37.5826, 126.9831)] },
    ];
    const palace = (day: number, lat: number, lng: number) => ({
      must_do: 1,
      day_number: day,
      activity: { start_time: "12:00", duration_minutes: 120, name: "Gyeongbokgung Palace", type: "landmark", description: "", location: "Jongno", coordinates: { lat, lng } },
    });
    // Answered for Busan's day, it goes to Seoul's, never Busan's.
    const moved = withMustDos(korea, ["gyeongbukgung palace"], { added: [palace(1, 37.5796, 126.977)] });
    expect(named(moved.days)).toEqual([
      "1: 10:00 Haeundae Beach | 15:00 Jagalchi Market",
      "2: 10:00 N Seoul Tower | 12:00 Gyeongbokgung Palace | 15:00 Bukchon Hanok Village",
    ]);
    expect(named(withMustDos(korea, ["gyeongbukgung palace"], { added: [palace(2, 37.5796, 126.977)] }).days)[1]).toBe(
      "2: 10:00 N Seoul Tower | 12:00 Gyeongbokgung Palace | 15:00 Bukchon Hanok Village"
    );
  });
});

// Must-dos the model answered went missing all the same: a day trip put on a day of the wrong city, or on the
// trip's last day, and a long visit over a day's other sights, were turned down, and nothing else was tried.
describe("withMustDos: on another day when its own has no room", () => {
  it("puts one that doesn't fit its day at the free time nearest its own, that day or the nearest day", () => {
    const skytree = (day: number) => ({
      must_do: 1,
      day_number: day,
      activity: { start_time: "09:00", duration_minutes: 120, name: "Tokyo Skytree", type: "landmark", description: "", location: "Oshiage", coordinates: { lat: 35.7101, lng: 139.8107 } },
    });
    // Day 1 has no two free hours near 09:00; day 2 has them from 11:00.
    const { days, added } = withMustDos(tokyo(), ["Skytree"], { added: [skytree(1)] });
    expect(added).toEqual(["Skytree"]);
    expect(named(days)).toEqual([
      "1: 09:00 Senso-ji | 12:00 Monja Street Restaurant | 19:00 Omoide Yokocho",
      "2: 09:30 Shinjuku Gyoen National Garden | 11:00 Tokyo Skytree | 14:00 Akihabara Electric Town | 17:00 Flight to Osaka",
    ]);
    expect(days[1].activities[1]).toMatchObject({ time_slot: "morning" });
    // A day the plan doesn't have: the nearest one with room, the same way.
    expect(named(withMustDos(tokyo(), ["Skytree"], { added: [skytree(9)] }).days)[1]).toContain("11:00 Tokyo Skytree");
  });

  it("when no day has room for it, takes its own hours from the plan's own picks: never from a meal, but for a meal", () => {
    const busy = () => [
      {
        day_number: 1,
        date: "2026-12-03",
        activities: [
          at("09:00", "Senso-ji"),
          at("10:30", "Hoppy Street", 35.7136, 139.7929),
          at("12:00", "Monja Street Restaurant", 35.6655, 139.7837, { duration_minutes: 60, type: "restaurant" }),
          at("13:00", "Kappabashi Street", 35.7136, 139.7889, { duration_minutes: 120 }),
          at("15:00", "Sumida Park", 35.7135, 139.8016, { duration_minutes: 120 }),
          at("19:00", "Omoide Yokocho", 35.6932, 139.6995),
        ],
      },
    ];
    const skytree = (start: string) => ({
      must_do: 1,
      day_number: 1,
      activity: { start_time: start, duration_minutes: 120, name: "Tokyo Skytree", type: "landmark", description: "", location: "Oshiage", coordinates: { lat: 35.7101, lng: 139.8107 } },
    });
    // Over Senso-ji, and half an hour of Hoppy Street, which stays.
    expect(named(withMustDos(busy(), ["Skytree"], { added: [skytree("09:00")] }).days)).toEqual([
      "1: 09:00 Tokyo Skytree | 10:30 Hoppy Street | 12:00 Monja Street Restaurant | 13:00 Kappabashi Street | 15:00 Sumida Park | 19:00 Omoide Yokocho",
    ]);
    // Over lunch: lunch stays, and the plan with it. Over a fixed plan or a ride, the same.
    expect(withMustDos(busy(), ["Skytree"], { added: [skytree("12:00")] }).added).toEqual([]);
    const fixedFirst = busy();
    fixedFirst[0].activities[0] = { ...fixedFirst[0].activities[0], locked: true };
    expect(withMustDos(fixedFirst, ["Skytree"], { added: [skytree("09:00")] }).added).toEqual([]);
    const rideFirst = busy();
    rideFirst[0].activities[0] = { ...rideFirst[0].activities[0], name: "Train to Nikko", type: "transport" };
    expect(withMustDos(rideFirst, ["Skytree"], { added: [skytree("09:00")] }).added).toEqual([]);
    // A meal asked for takes the plan's meal at its hour.
    expect(named(withMustDos(busy(), ["Ichiran ramen"], { added: [{ ...ichiran(), replaces: "" }] }).days)).toEqual([
      "1: 09:00 Senso-ji | 10:30 Hoppy Street | 12:00 Ichiran Asakusa | 13:00 Kappabashi Street | 15:00 Sumida Park | 19:00 Omoide Yokocho",
    ]);
  });

  it("keeps a meal to its meal's hours, and never makes it a second lunch", () => {
    // Over the day's lunch with nothing replaced: not at 11:00 or 13:00 beside it, but at noon on the day with no lunch.
    for (const entry of [{ ...ichiran(), replaces: "" }, { ...ichiran(), replaces: "Monja Street" }, { ...ichiran(), day_number: 9 }]) {
      const { days, added } = withMustDos(tokyo(), ["Ichiran ramen"], { added: [entry] });
      expect(added).toEqual(["Ichiran ramen"]);
      expect(named(days)[0]).toBe("1: 09:00 Senso-ji | 12:00 Monja Street Restaurant | 19:00 Omoide Yokocho");
      expect(named(days)[1]).toBe("2: 09:30 Shinjuku Gyoen National Garden | 12:00 Ichiran Asakusa | 14:00 Akihabara Electric Town | 17:00 Flight to Osaka");
    }
  });

  // Rome then Naples; the Naples days are 4 (the train in), 5 and 6 (the last).
  const at2 = (time: string, name: string, lat: number, lng: number, extra: Partial<Activity> = {}) => at(time, name, lat, lng, extra);
  const romeNaples = () => [
    { day_number: 1, date: "2027-05-03", city: "Rome", activities: [at2("10:00", "Colosseum", 41.8902, 12.4922), at2("15:00", "Pantheon", 41.8986, 12.4769)] },
    { day_number: 2, date: "2027-05-04", city: "Rome", activities: [at2("09:00", "Vatican Museums", 41.9065, 12.4536), at2("15:00", "Trevi Fountain", 41.9009, 12.4833)] },
    { day_number: 3, date: "2027-05-05", city: "Rome", activities: [at2("10:00", "Borghese Gallery", 41.9142, 12.4921), at2("15:00", "Trastevere", 41.8897, 12.4697)] },
    {
      day_number: 4,
      date: "2027-05-06",
      city: "Naples",
      activities: [at2("09:00", "Train to Naples", 41.901, 12.5013, { type: "transport", transport_mode: "train" } as Partial<Activity>), at2("13:00", "Spaccanapoli", 40.8489, 14.2557)],
    },
    { day_number: 5, date: "2027-05-07", city: "Naples", activities: [at2("10:00", "Naples Cathedral", 40.8525, 14.2597), at2("15:00", "Castel dell'Ovo", 40.8283, 14.2475)] },
    { day_number: 6, date: "2027-05-08", city: "Naples", activities: [at2("10:00", "Archaeological Museum", 40.8535, 14.2508)] },
  ];
  const dayTrip = (day: number, name: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
    must_do: 1,
    day_number: day,
    activity: { start_time: "08:30", duration_minutes: 480, name, type: "activity", description: "", location: "", coordinates: { lat, lng }, ...extra },
  });

  it("gives a day trip answered for another city's day a whole day of the city it's near", () => {
    const { days, added } = withMustDos(romeNaples(), ["Pompeii"], { added: [dayTrip(2, "Pompeii Archaeological Park", 40.7508, 14.4869)] });
    expect(added).toEqual(["Pompeii"]);
    expect(named(days)[1]).toBe("2: 09:00 Vatican Museums | 15:00 Trevi Fountain");
    expect(named(days)[4]).toBe("5: 08:30 Pompeii Archaeological Park");
  });

  it("gives a day trip answered for the last day, or a day with a ride, a whole day it may take", () => {
    for (const day of [4, 6]) {
      expect(named(withMustDos(romeNaples(), ["Pompeii"], { added: [dayTrip(day, "Pompeii Archaeological Park", 40.7508, 14.4869)] }).days)[4]).toBe(
        "5: 08:30 Pompeii Archaeological Park"
      );
    }
  });

  it("never moves one further than a day's return trip from that day's places", () => {
    // Amalfi is near the Naples days only; Kinkaku-ji is near none of Tokyo's.
    const amalfi = withMustDos(romeNaples(), ["Amalfi"], { added: [dayTrip(1, "Amalfi Coast boat day", 40.634, 14.6027)] });
    expect(named(amalfi.days)[4]).toBe("5: 08:30 Amalfi Coast boat day");
    expect(named(amalfi.days).slice(0, 3).join(" ")).not.toContain("Amalfi");
    const kinkakuji = { must_do: 1, day_number: 1, activity: { start_time: "09:00", duration_minutes: 120, name: "Kinkaku-ji", type: "landmark", description: "", location: "Kita", coordinates: { lat: 35.0394, lng: 135.7292 } } };
    expect(withMustDos(tokyo(), ["Kinkaku-ji"], { added: [kinkakuji] }).added).toEqual([]);
  });

  // Seen live: a sight answered for the last afternoon went in after that day's train home had left.
  it("on a day with a ride, keeps to the hours spent there: before a ride away, after a ride in", () => {
    const shop = { must_do: 1, day_number: 2, activity: { start_time: "18:30", duration_minutes: 120, name: "Ginza Six", type: "shopping", description: "", location: "Ginza", coordinates: { lat: 35.6696, lng: 139.764 } } };
    // The last day's flight leaves at 17:00: not after it, but at the first day's free time nearest its own.
    const leaving = withMustDos(tokyo(), ["Ginza Six"], { added: [shop] });
    expect(leaving.added).toEqual(["Ginza Six"]);
    expect(named(leaving.days)[1]).not.toContain("Ginza Six");
    expect(named(leaving.days)[0]).toBe("1: 09:00 Senso-ji | 12:00 Monja Street Restaurant | 17:00 Ginza Six | 19:00 Omoide Yokocho");
    // The train reaches Naples at 10:30 on day 4: not before it, but on a Naples day with room.
    const early = { must_do: 1, day_number: 4, activity: { start_time: "06:30", duration_minutes: 60, name: "Naples Underground", type: "attraction", description: "", location: "", coordinates: { lat: 40.8508, lng: 14.256 } } };
    const arriving = withMustDos(romeNaples(), ["Naples Underground"], { added: [early] });
    expect(arriving.added).toEqual(["Naples Underground"]);
    expect(named(arriving.days)[3]).toBe("4: 09:00 Train to Naples | 13:00 Spaccanapoli");
    expect(named(arriving.days)[5]).toBe("6: 08:00 Naples Underground | 10:00 Archaeological Museum");
  });

  it("never makes way for one after the day's ride away", () => {
    const full = [
      {
        day_number: 1,
        date: "2026-12-03",
        activities: [
          at("14:00", "Ueno Park", 35.7148, 139.7967, { duration_minutes: 120 }),
          at("16:00", "Akihabara Electric Town", 35.6984, 139.7731, { duration_minutes: 120 }),
          at("18:00", "Kanda Matsuya", 35.6955, 139.7707, { type: "restaurant" }),
          at("19:30", "Shibuya Sky", 35.6585, 139.7023, { duration_minutes: 120 }),
          at("21:30", "Golden Gai", 35.6938, 139.7036, { duration_minutes: 120, type: "nightlife" }),
        ],
      },
      {
        day_number: 2,
        date: "2026-12-04",
        activities: [
          at("09:00", "Meiji Jingu", 35.6764, 139.6993, { duration_minutes: 120 }),
          at("11:00", "Takeshita Street", 35.6715, 139.705, { duration_minutes: 120 }),
          at("13:00", "Afuri Harajuku", 35.67, 139.708, { duration_minutes: 60, type: "restaurant" }),
          at("14:00", "Omotesando Hills", 35.6672, 139.7087, { duration_minutes: 60 }),
          at("15:00", "Train home", 35.6812, 139.7671, { duration_minutes: 120, type: "transport" }),
        ],
      },
    ];
    const late = { must_do: 1, day_number: 2, activity: { start_time: "17:30", duration_minutes: 120, name: "Tokyo Skytree", type: "landmark", description: "", location: "Oshiage", coordinates: { lat: 35.7101, lng: 139.8107 } } };
    expect(withMustDos(full, ["Skytree"], { added: [late] }).added).toEqual([]);
  });

  it("never puts one in place of another the same answer put in, or of a stop asked for by name", () => {
    const two = withMustDos(romeNaples(), ["Pompeii", "Amalfi"], {
      added: [dayTrip(5, "Pompeii Archaeological Park", 40.7508, 14.4869), { ...dayTrip(5, "Amalfi Coast boat day", 40.634, 14.6027), must_do: 2 }],
    });
    expect(two.added).toEqual(["Pompeii"]);
    expect(named(two.days)[4]).toBe("5: 08:30 Pompeii Archaeological Park");
    // The second answered for the last day: a day trip takes no last day's sights' place either.
    const last = withMustDos(romeNaples(), ["Pompeii", "Amalfi"], {
      added: [dayTrip(5, "Pompeii Archaeological Park", 40.7508, 14.4869), { ...dayTrip(6, "Amalfi Coast boat day", 40.634, 14.6027), must_do: 2 }],
    });
    expect(last.added).toEqual(["Pompeii"]);
    expect(named(last.days)[5]).toBe("6: 10:00 Archaeological Museum");
    // The museum the traveller asked for keeps its morning: the day trip has no other day it may take.
    const asked = (stop: { name?: string }) => stop.name === "Naples Cathedral";
    const kept = withMustDos(romeNaples(), ["Pompeii"], { added: [dayTrip(5, "Pompeii Archaeological Park", 40.7508, 14.4869)] }, asked);
    expect(kept.added).toEqual([]);
    expect(named(kept.days)[4]).toBe("5: 10:00 Naples Cathedral | 15:00 Castel dell'Ovo");
  });
});

describe("keepMustDos", () => {
  it("asks only about the must-dos the plan holds nowhere, and puts in what fits", async () => {
    const ask = vi.fn(async () => ({ answer: { added: [ichiran()] }, costUsd: 0.001 }));
    const out = await keepMustDos({ days: tokyo() }, "Tokyo", ["Senso-ji", "Ichiran ramen", "eat good food"], "en", ask);
    expect(ask).toHaveBeenCalledWith("Tokyo", tokyo(), ["Ichiran ramen"], "en");
    expect(out).toMatchObject({ costUsd: 0.001, missing: 1, added: 1 });
    expect(named(out.itinerary.days)[0]).toContain("Ichiran Asakusa");
  });

  it("doesn't ask when the plan holds every must-do, or there are none", async () => {
    const ask = vi.fn(async () => ({ answer: {}, costUsd: 0 }));
    const days = { days: tokyo() };
    expect(await keepMustDos(days, "Tokyo", ["Senso-ji"], "en", ask)).toEqual({ itinerary: days, costUsd: 0, missing: 0, added: 0 });
    expect(await keepMustDos(days, "Tokyo", undefined, "en", ask)).toEqual({ itinerary: days, costUsd: 0, missing: 0, added: 0 });
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps the plan as it was when nothing fits", async () => {
    const days = { days: tokyo() };
    // A branch in Kyoto: no day of this Tokyo plan is a day's return trip from it.
    const far = { ...ichiran({ name: "Ichiran Kyoto", coordinates: { lat: 35.0037, lng: 135.7688 } }), replaces: "" };
    const out = await keepMustDos(days, "Tokyo", ["Ichiran ramen"], "en", async () => ({ answer: { added: [far] }, costUsd: 0.001 }));
    expect(out).toEqual({ itinerary: days, costUsd: 0.001, missing: 1, added: 0 });
  });

  it("never takes out a stop the traveller asked for by name to make room for another", async () => {
    const capri = { must_do: 1, day_number: 2, whole_day: true, activity: { start_time: "08:30", duration_minutes: 480, name: "Capri boat day", type: "activity", description: "", location: "", coordinates: { lat: 40.5532, lng: 14.2222 } } };
    const town = [
      { day_number: 1, date: "2027-06-08", city: "Naples", activities: [at("09:00", "Naples Cathedral", 40.8525, 14.2597)] },
      { day_number: 2, date: "2027-06-09", city: "Naples", activities: [at("09:00", "Archaeological Museum", 40.8535, 14.2508), at("15:00", "Castel dell'Ovo", 40.8283, 14.2475)] },
      { day_number: 3, date: "2027-06-10", city: "Naples", activities: [at("09:00", "Castel Sant'Elmo", 40.8436, 14.2386)] },
    ];
    const out = await keepMustDos({ days: town }, "Naples", ["Archaeological Museum", "Capri"], "en", async () => ({ answer: { added: [capri] }, costUsd: 0.001 }));
    expect(out.added).toBe(0);
    expect(named(out.itinerary.days)[1]).toBe("2: 09:00 Archaeological Museum | 15:00 Castel dell'Ovo");
  });
});

// Asked for a volcano in Sicily on a Rome trip, the plan itself had it between lunch in Pompeii and dinner in Rome.
describe("keepMustDos: a must-do the plan put far from the rest of its day", () => {
  const etna = (extra: Partial<Activity> = {}) => at("15:00", "Mount Etna", 37.751, 14.9934, { duration_minutes: 180, ...extra });
  const rome = (...third: Activity[]) => [
    { day_number: 1, date: "2027-03-08", activities: [at("09:00", "Colosseum", 41.8902, 12.4922), at("14:00", "Trevi Fountain", 41.9009, 12.4833)] },
    { day_number: 2, date: "2027-03-09", activities: [at("09:00", "Galleria Borghese", 41.9142, 12.4922)] },
    { day_number: 3, date: "2027-03-10", activities: third },
    { day_number: 4, date: "2027-03-11", activities: [at("09:00", "Castel Sant'Angelo", 41.9031, 12.4663)] },
  ];
  const pompeii = at("09:00", "Pompeii", 40.7508, 14.4869);
  const dinner = at("20:00", "Armando al Pantheon", 41.8989, 12.4766, { type: "restaurant" });
  const third = (out: { itinerary: { days: Parameters<typeof named>[0] } }) => named(out.itinerary.days)[2];
  const leftOut = (too_far: boolean) => vi.fn(async () => ({ answer: { added: [], left_out: [{ must_do: 1, why: "x", too_far }] }, costUsd: 0.001 }));

  it("asks about it without it, and leaves it out by name when it is too far", async () => {
    const ask = leftOut(true);
    const out = await keepMustDos({ days: rome(pompeii, etna(), dinner) }, "Rome", ["Mount Etna", "Pompeii"], "en", ask);
    expect(ask).toHaveBeenCalledWith("Rome", rome(pompeii, dinner), ["Mount Etna"], "en");
    expect(third(out)).toBe("3: 09:00 Pompeii | 20:00 Armando al Pantheon");
    expect(out).toMatchObject({ missing: 1, added: 0, tooFar: ["Mount Etna"] });
  });

  it("takes out what the plan had beside it there, but not a stop near the trip, a fixed one or one of its own", async () => {
    const cable = at("18:00", "Rifugio Sapienza", 37.7, 14.999);
    const out = await keepMustDos({ days: rome(pompeii, etna(), cable, dinner) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(out)).toBe("3: 09:00 Pompeii | 20:00 Armando al Pantheon");
    const locked = { ...cable, locked: true };
    const kept = await keepMustDos({ days: rome(pompeii, etna(), locked, dinner) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(kept)).toBe("3: 09:00 Pompeii | 18:00 Rifugio Sapienza | 20:00 Armando al Pantheon");
  });

  it("asks about one on a day trip's train day too, on a trip that stays in one place", async () => {
    const train = at("07:30", "Train to Pompeii", 41.901, 12.501, { type: "transport" });
    const out = await keepMustDos({ days: rome(train, pompeii, etna(), dinner) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(out)).toBe("3: 07:30 Train to Pompeii | 09:00 Pompeii | 20:00 Armando al Pantheon");
  });

  it("takes out the rides to it and back, but not a fixed one", async () => {
    const [there, back] = [at("13:00", "Flight to Catania", 41.8, 12.25, { type: "transport" }), at("18:30", "Flight to Rome", 37.4667, 15.0664, { type: "transport" })];
    const out = await keepMustDos({ days: rome(pompeii, there, etna(), back, dinner) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(out)).toBe("3: 09:00 Pompeii | 20:00 Armando al Pantheon");
    const kept = await keepMustDos({ days: rome(pompeii, { ...there, locked: true }, etna(), back, dinner) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(kept)).toBe("3: 09:00 Pompeii | 13:00 Flight to Catania | 20:00 Armando al Pantheon");
  });

  it("asks about a whole day there with no way to get there, or with the evening back in town", async () => {
    const beside = at("13:30", "Rifugio Sapienza", 37.7, 14.999, { type: "restaurant" });
    const morning = etna({ start_time: "07:30", duration_minutes: 360 });
    const alone = await keepMustDos({ days: rome(morning, beside) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(alone)).toBe("3: ");
    // The plan's check took the dinner's pin off, as the one far from the rest of that day.
    const unpinned = { ...dinner, coordinates: { lat: 48, lng: 10 } };
    const train = at("06:00", "Night train", 38.19, 15.55, { type: "transport" });
    const back = await keepMustDos({ days: rome(train, morning, beside, unpinned) }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(third(back)).toBe("3: 20:00 Armando al Pantheon");
  });

  describe("the hours it leaves", () => {
    const raw = (start_time: string, name: string, lat: number, lng: number, extra = {}) => ({ start_time, duration_minutes: 90, name, type: "attraction", description: "", location: "", coordinates: { lat, lng }, ...extra });
    const answering = (theme: string, ...stops: ReturnType<typeof raw>[]) =>
      vi.fn(async () => ({ answer: { days: [{ day_number: 3, theme, stops }] }, costUsd: 0.002 }));
    const run = (stops: Activity[], fill: ReturnType<typeof answering>, words = {}, tooFar = true) => {
      const days = rome(...stops).map((d) => (d.day_number === 3 ? { ...d, ...words } : d));
      return keepMustDos({ days }, "Rome", ["Mount Etna"], "en", leftOut(tooFar), fill);
    };
    const appia = raw("15:00", "Appian Way", 41.8589, 12.5106);

    it("are asked about beside the must-dos, only when one was taken out", async () => {
      const fill = answering("Pompeii");
      expect((await run([pompeii, etna(), dinner], fill)).costUsd).toBeCloseTo(0.003, 6);
      expect(fill).toHaveBeenCalledWith("Rome", rome(pompeii, dinner), [3], ["Mount Etna"], "en");
      const none = answering("Pompeii");
      expect((await run([pompeii, dinner], none)).costUsd).toBeCloseTo(0.001, 6);
      expect(none).not.toHaveBeenCalled();
    });

    it("get the answer's stops, each clear of the day's others and near them", async () => {
      const lunch = raw("13:00", "Felice a Testaccio", 41.8797, 12.4767, { type: "restaurant", duration_minutes: 60 });
      const baths = raw("10:00", "Baths of Caracalla", 41.879, 12.4924);
      const cat = raw("17:00", "Centrale Montemartini", 41.8669, 12.4778);
      const whole = etna({ start_time: "08:00", duration_minutes: 540 });
      expect(third(await run([whole, dinner], answering("Ancient Rome", baths, lunch, appia, cat)))).toBe(
        "3: 10:00 Baths of Caracalla | 13:00 Felice a Testaccio | 15:00 Appian Way | 20:00 Armando al Pantheon"
      );
      expect(third(await run([whole], answering("Ancient Rome", appia)))).toBe("3: 15:00 Appian Way");
    });

    it("don't get one that is in the plan, far, early, on another's time, a second meal or the far place again", async () => {
      const bad = [
        raw("15:00", "Colosseum", 41.8902, 12.4922),
        raw("15:00", "Florence Cathedral", 43.7731, 11.256),
        raw("06:30", "Gianicolo Hill", 41.8916, 12.4613),
        raw("19:00", "Piazza Navona", 41.8992, 12.4731),
        raw("18:15", "Roscioli", 41.8941, 12.4742, { type: "restaurant" }),
        raw("15:00", "Mount Etna Museum", 41.8992, 12.4731),
      ];
      for (const stop of bad) expect(third(await run([etna(), dinner], answering("Rome", stop)))).toBe("3: 20:00 Armando al Pantheon");
    });

    it("are near the stop before or after, not another day's", async () => {
      expect(third(await run([pompeii, etna()], answering("Pompeii", appia)))).toBe("3: 09:00 Pompeii");
      expect(third(await run([pompeii, etna(), dinner], answering("Pompeii", appia)))).toBe("3: 09:00 Pompeii | 15:00 Appian Way | 20:00 Armando al Pantheon");
    });

    it("leave time to come from the stop before and go on to the next", async () => {
      expect(third(await run([pompeii, etna(), dinner], answering("Pompeii", { ...appia, start_time: "12:00" })))).toBe("3: 09:00 Pompeii | 20:00 Armando al Pantheon");
      const herculaneum = raw("16:00", "Herculaneum", 40.806, 14.3473);
      expect(third(await run([pompeii, etna(), dinner], answering("Pompeii", herculaneum)))).toBe("3: 09:00 Pompeii | 20:00 Armando al Pantheon");
      expect(third(await run([pompeii, etna(), dinner], answering("Pompeii", { ...herculaneum, start_time: "11:30" })))).toBe(
        "3: 09:00 Pompeii | 11:30 Herculaneum | 20:00 Armando al Pantheon"
      );
    });

    it("are never on the time of a stop with no pin", async () => {
      const unpinned = { ...dinner, coordinates: { lat: 48, lng: 10 } };
      expect(third(await run([etna(), unpinned], answering("Rome", { ...appia, start_time: "19:00" })))).toBe("3: 20:00 Armando al Pantheon");
    });

    describe("leave the day a title", () => {
      const titles = async (...args: Parameters<typeof run>) => {
        const { theme, title } = (await run(...args)).itinerary.days[2] as { theme?: string; title?: string };
        return [theme, title];
      };
      const naming = { theme: "Pompeii and Mount Etna", title: "Mount Etna day" };

      it("from the answer when its stops went in and the old one names the far place", async () => {
        expect(await titles([pompeii, etna(), dinner], answering("Pompeii and Rome", appia), naming)).toEqual(["Pompeii and Rome", "Pompeii and Rome"]);
        expect(await titles([pompeii, etna(), dinner], answering("Pompeii and Rome", appia), { theme: "South" })).toEqual(["South", undefined]);
      });

      it("of its longest sight when none went in, or the answer names the far place too", async () => {
        const forum = at("12:00", "Forum Baths", 40.7502, 14.4843, { duration_minutes: 200 });
        expect(await titles([pompeii, etna(), dinner], answering("Ancient Rome"), naming)).toEqual(["Pompeii", "Pompeii"]);
        expect(await titles([pompeii, forum, etna(), dinner], answering("Ancient Rome"), naming)).toEqual(["Forum Baths", "Forum Baths"]);
        expect(await titles([pompeii, etna(), dinner], answering("Not Mount Etna", appia), naming)).toEqual(["Pompeii", "Pompeii"]);
      });

      it("from the answer, or none, when the day has no sight of its own left", async () => {
        const coast = { theme: "Coastal escape" };
        expect(await titles([etna(), dinner], answering("Ancient Rome", appia), coast)).toEqual(["Ancient Rome", undefined]);
        expect(await titles([etna(), dinner], answering("Ancient Rome"), coast)).toEqual([undefined, undefined]);
      });
    });

    it("stay as the plan had them when it stays in", async () => {
      const out = await run([etna(), dinner], answering("Rome", raw("10:00", "Rifugio Sapienza", 37.7, 14.999)), { theme: "Mount Etna" }, false);
      expect(third(out)).toBe("3: 15:00 Mount Etna | 20:00 Armando al Pantheon");
      expect((out.itinerary.days[2] as { theme?: string }).theme).toBe("Mount Etna");
      // Also when another must-do goes in.
      const villa = raw("15:00", "Villa Adriana", 41.9421, 12.7744);
      const ask = async () => ({ answer: { added: [{ must_do: 2, day_number: 2, activity: villa }], left_out: [{ must_do: 1, why: "x", too_far: false }] }, costUsd: 0 });
      const fill = answering("Rome", raw("10:00", "Rifugio Sapienza", 37.7, 14.999));
      const both = await keepMustDos({ days: rome(etna(), dinner) }, "Rome", ["Mount Etna", "Villa Adriana"], "en", ask, fill);
      expect(named(both.itinerary.days).slice(1, 3)).toEqual(["2: 09:00 Galleria Borghese | 15:00 Villa Adriana", "3: 15:00 Mount Etna | 20:00 Armando al Pantheon"]);
    });
  });

  it("asks about one a day out of the trip goes halfway to", async () => {
    const days = rome(at("09:00", "Pompeii Archaeological Park", 40.7508, 14.4869));
    days[3] = { ...days[3], activities: [etna({ start_time: "08:30" }), dinner] };
    const out = await keepMustDos({ days }, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(named(out.itinerary.days)[3]).toBe("4: 20:00 Armando al Pantheon");
  });

  it("asks about one whose pin the plan's check took off, and puts it back where the answer has it", async () => {
    const lost = at("15:00", "Villa Adriana", 48, 10);
    const answer = { added: [{ must_do: 1, day_number: 3, activity: { start_time: "15:00", duration_minutes: 90, name: "Villa Adriana", type: "attraction", description: "", location: "", coordinates: { lat: 41.9421, lng: 12.7744 } } }] };
    const out = await keepMustDos({ days: rome(at("10:00", "Villa d'Este", 41.9634, 12.796), lost, dinner) }, "Rome", ["Villa Adriana"], "en", async () => ({ answer, costUsd: 0.001 }));
    expect(third(out)).toBe("3: 10:00 Villa d'Este | 15:00 Villa Adriana | 20:00 Armando al Pantheon");
    expect(out.itinerary.days[2].activities[1].coordinates).toEqual({ lat: 41.9421, lng: 12.7744 });
    expect(out.tooFar).toBeUndefined();
  });

  it("keeps the plan as it was when the question fails, or leaves it out for another reason", async () => {
    const plan = { days: rome(pompeii, etna(), dinner) };
    for (const ask of [vi.fn(async () => ({ answer: {}, costUsd: 0 })), leftOut(false)]) {
      const out = await keepMustDos(plan, "Rome", ["Mount Etna"], "en", ask);
      expect(out.itinerary).toBe(plan);
      expect(out.tooFar).toBeUndefined();
    }
  });

  it("doesn't ask on a ride day of a trip that moves, a day spent there, for a fixed stop, one nobody asked for, or a trip that is there", async () => {
    const ask = leftOut(true);
    const flight = at("08:00", "Flight to Catania", 41.8, 12.25, { type: "transport" });
    const plans = [
      rome(flight, etna(), dinner).map((day) => ({ ...day, city: day.day_number === 3 ? "Catania" : "Rome" })),
      [{ day_number: 0, date: "2027-03-07", activities: [at("09:00", "Milan Cathedral", 45.4641, 9.1919)] }, ...rome(flight, etna(), dinner)],
      rome(flight, etna(), at("20:00", "Trattoria in Catania", 37.5079, 15.083)),
      [{ day_number: 0, date: "2027-03-07", activities: [at("09:00", "Milan Cathedral", 45.4641, 9.1919)] }, ...rome(etna(), at("19:00", "Trattoria in Catania", 37.5079, 15.083))],
      // One of a moving trip's other days is a day's trip from it.
      [{ day_number: 0, date: "2027-03-07", activities: [at("09:00", "Milan Cathedral", 45.4641, 9.1919)] }, ...rome(pompeii, etna(), dinner), { day_number: 5, date: "2027-03-12", activities: [at("09:00", "Taormina", 37.8516, 15.2853)] }],
      rome(pompeii, etna({ locked: true } as Partial<Activity>), dinner),
      [...rome(pompeii, etna(), dinner).slice(2, 3), { day_number: 4, date: "2027-03-11", activities: [at("09:00", "Taormina", 37.8516, 15.2853)] }],
      rome(etna({ coordinates: { lat: 48, lng: 10 } }), dinner),
    ];
    for (const days of plans) await keepMustDos({ days }, "Rome", ["Mount Etna"], "en", ask);
    await keepMustDos({ days: rome(pompeii, etna(), dinner) }, "Rome", ["Pompeii"], "en", ask);
    expect(ask).not.toHaveBeenCalled();
  });

  it("says a must-do the plan never had is too far, by the answer's word or by where the answer puts it", async () => {
    const plan = { days: rome(pompeii, dinner) };
    const said = await keepMustDos(plan, "Rome", ["Mount Etna"], "en", leftOut(true));
    expect(said).toEqual({ itinerary: plan, costUsd: 0.001, missing: 1, added: 0, tooFar: ["Mount Etna"] });
    const put = { must_do: 1, day_number: 2, activity: { start_time: "14:00", duration_minutes: 90, name: "Mount Etna", type: "nature", description: "", location: "", coordinates: { lat: 37.751, lng: 14.9934 } } };
    const placed = await keepMustDos(plan, "Rome", ["Mount Etna"], "en", async () => ({ answer: { added: [put] }, costUsd: 0.001 }));
    expect(placed).toEqual({ itinerary: plan, costUsd: 0.001, missing: 1, added: 0, tooFar: ["Mount Etna"] });
  });
});

// A cave at the other end of the country went in between two of the day's sights: only the days it was moved to were
// checked for how far it is.
describe("withMustDos: how far from the day the answer chose", () => {
  const free = () => [
    { day_number: 1, date: "2026-12-03", activities: [at("10:00", "Senso-ji")] },
    { day_number: 2, date: "2026-12-04", activities: [at("10:00", "Meiji Shrine", 35.6764, 139.6993)] },
    { day_number: 3, date: "2026-12-05", activities: [at("10:00", "Tokyo Tower", 35.6586, 139.7454)] },
  ];
  const asked = (name: string, lat: number, lng: number, activity: Record<string, unknown> = {}, entry: Record<string, unknown> = {}) =>
    withMustDos(free(), [name], {
      added: [{ must_do: 1, day_number: 2, ...entry, activity: { start_time: "14:00", duration_minutes: 90, name, type: "attraction", description: "", location: "", coordinates: { lat, lng }, ...activity } }],
    });
  const wholeDay = [{ start_time: "08:00", duration_minutes: 600 }, { whole_day: true }] as const;

  it("puts a visit within a day's return trip", () => {
    expect(asked("Nikko Toshogu", 36.758, 139.5989).added).toEqual(["Nikko Toshogu"]);
  });

  it("leaves out a visit further away, though the day has room", () => {
    const out = asked("Fushimi Inari Shrine", 34.9671, 135.7727);
    expect(out.added).toEqual([]);
    expect(out.days).toEqual(free());
  });

  it("takes a whole day further, as far as a fast train goes", () => {
    expect(asked("Fushimi Inari Shrine", 34.9671, 135.7727, ...wholeDay).added).toEqual(["Fushimi Inari Shrine"]);
    expect(asked("Itsukushima Shrine", 34.296, 132.3199, ...wholeDay).added).toEqual([]);
  });

  it("puts it where the answer says on a day with no pins to tell from", () => {
    const days = [{ day_number: 1, date: "2026-12-03", activities: [at("10:00", "Senso-ji")] }, { day_number: 2, date: "2026-12-04", activities: [] }];
    const added = [{ must_do: 1, day_number: 2, activity: { start_time: "14:00", duration_minutes: 90, name: "Fushimi Inari Shrine", type: "attraction", description: "", location: "", coordinates: { lat: 34.9671, lng: 135.7727 } } }];
    expect(withMustDos(days, ["Fushimi Inari Shrine"], { added }).added).toEqual(["Fushimi Inari Shrine"]);
  });
});

// A day trip the traveller named (a boat to an island, a ski day) was left out: it fits no free hour and
// replacing one stop isn't enough, so the answer said it couldn't fit without disrupting the plan.
describe("withMustDos: a day trip asked for by name", () => {
  const dinner = (time: string, name: string) => at(time, name, 40.84, 14.25, { type: "restaurant", duration_minutes: 90 });
  const town = () => [
    { day_number: 1, date: "2027-06-08", city: "Naples", activities: [at("09:00", "Naples Cathedral", 40.8525, 14.2597), dinner("19:00", "Trattoria del Porto")] },
    {
      day_number: 2,
      date: "2027-06-09",
      city: "Naples",
      activities: [at("09:00", "Archaeological Museum", 40.8535, 14.2508), at("11:00", "Spaccanapoli", 40.8489, 14.2557), dinner("13:00", "Pizzeria al Vico"), at("15:00", "Castel dell'Ovo", 40.8283, 14.2475), dinner("19:00", "Osteria del Mare")],
    },
    { day_number: 3, date: "2027-06-10", city: "Naples", activities: [at("09:00", "Castel Sant'Elmo", 40.8436, 14.2386), dinner("19:00", "Friggitoria al Molo")] },
  ];
  const capri = (day = 2, extra: Record<string, unknown> = {}) => ({
    must_do: 1,
    day_number: day,
    whole_day: true,
    activity: { start_time: "08:30", duration_minutes: 480, name: "Capri boat day", type: "activity", description: "By boat from the harbour.", location: "Molo Beverello", coordinates: { lat: 40.5532, lng: 14.2222 }, ...extra },
  });

  it("takes a whole day of its city, and that day keeps what falls outside the trip's hours", () => {
    const { days, added } = withMustDos(town(), ["Capri"], { added: [capri()] });
    expect(added).toEqual(["Capri"]);
    expect(named(days)[1]).toBe("2: 08:30 Capri boat day | 19:00 Osteria del Mare");
    expect(named(days)[0]).toBe("1: 09:00 Naples Cathedral | 19:00 Trattoria del Porto");
  });

  it("never on the trip's first or last day, a day with a ride, or a city's only day: on a day it may take", () => {
    // Answered for the first or the last day, it takes the second, the one day it may.
    for (const day of [1, 3]) {
      expect(named(withMustDos(town(), ["Capri"], { added: [capri(day)] }).days)).toEqual([
        "1: 09:00 Naples Cathedral | 19:00 Trattoria del Porto",
        "2: 08:30 Capri boat day | 19:00 Osteria del Mare",
        "3: 09:00 Castel Sant'Elmo | 19:00 Friggitoria al Molo",
      ]);
    }
    // Even when the first day's hours are free: it's the arrival day.
    const light = town();
    light[0].activities = [dinner("19:00", "Trattoria del Porto")];
    expect(named(withMustDos(light, ["Capri"], { added: [capri(1)] }).days)[0]).toBe("1: 19:00 Trattoria del Porto");
    // A ride on the one day it may take, or one day in each city: none it may take.
    const ride = town();
    ride[1].activities.push(at("17:00", "Train to Rome", 40.853, 14.272, { type: "transport", transport_mode: "train" } as Partial<Activity>));
    expect(withMustDos(ride, ["Capri"], { added: [capri()] }).added).toEqual([]);
    const route = town().map((d, i) => ({ ...d, city: ["Rome", "Naples", "Florence"][i] }));
    expect(withMustDos(route, ["Capri"], { added: [capri()] }).added).toEqual([]);
  });

  it("keeps out a day trip whose hours hold a fixed plan", () => {
    const fixed = town();
    fixed[1].activities[1] = { ...fixed[1].activities[1], locked: true };
    expect(withMustDos(fixed, ["Capri"], { added: [capri()] }).added).toEqual([]);
  });

  it("keeps out a short trip marked as a whole day", () => {
    expect(withMustDos(town(), ["Capri"], { added: [capri(2, { duration_minutes: 120 })] }).added).toEqual([]);
  });

  it("gives a long answer its day even when it isn't marked as a day trip", () => {
    const unmarked = { ...capri(), whole_day: undefined, replaces: "Archaeological Museum" };
    expect(named(withMustDos(town(), ["Capri"], { added: [unmarked] }).days)[1]).toBe("2: 08:30 Capri boat day | 19:00 Osteria del Mare");
    // On a day it may not take it follows the usual rule, and here doesn't fit: the day it may take, instead.
    expect(named(withMustDos(town(), ["Capri"], { added: [{ ...unmarked, day_number: 1 }] }).days)[1]).toBe("2: 08:30 Capri boat day | 19:00 Osteria del Mare");
  });
});

describe("askForMustDos", () => {
  it("lets a day trip take a whole day of its city", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test");
    answer = async () => ({ response: { text: () => JSON.stringify({ added: [], left_out: [] }) } });
    await askForMustDos("Tokyo", tokyo(), ["GALA Yuzawa"], "en");
    const question = generateContent.mock.calls[0][0];
    expect(question).toContain("whole_day");
    expect(question).toContain("not the trip's first or last");
    expect(question).toContain("Never leave one out because a day is full or because it takes a whole day");
  });

  it("asks with the plan's days, times and fixed plans, in the plan's language", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test");
    answer = async () => ({ response: { text: () => JSON.stringify({ added: [ichiran()], left_out: [] }) } });
    const out = await askForMustDos("Tokyo", tokyo(), ["Ichiran ramen"], "it");
    expect(out.answer.added).toHaveLength(1);
    const question = generateContent.mock.calls[0][0];
    expect(question).toContain("1. Ichiran ramen");
    expect(question).toContain("Day 1 (2026-12-03): 09:00-10:30 Senso-ji; 12:00-13:00 Monja Street Restaurant; 19:00-20:30 Omoide Yokocho");
    expect(question).toContain("17:00-18:30 Flight to Osaka (fixed)");
    expect(question).toContain("in Italian.");
  });

  it("asks what to do in the hours a far one left, only when there are any", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test");
    answer = async () => ({ response: { text: () => JSON.stringify({ days: [{ day_number: 2, theme: "Asakusa", stops: [] }] }) } });
    expect((await askForFreedHours("Tokyo", tokyo(), [2, 3], ["Itsukushima Shrine"], "it")).answer.days).toHaveLength(1);
    const question = generateContent.mock.calls[0][0];
    expect(question).toContain("had Itsukushima Shrine on day 2 and day 3, too far away for a visit");
    expect(question).toContain("Day 1 (2026-12-03): 09:00-10:30 Senso-ji");
    expect(question).toContain("(about 15 words) in Italian.");
    expect(await askForFreedHours("Tokyo", tokyo(), [], [], "it")).toEqual({ answer: {}, costUsd: 0 });
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect(await askForFreedHours("Tokyo", tokyo(), [2], ["Itsukushima Shrine"], "it")).toEqual({ answer: {}, costUsd: 0 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("answers nothing when the question fails or there is no key", async () => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test");
    answer = async () => {
      throw new Error("overloaded");
    };
    expect(await askForMustDos("Tokyo", tokyo(), ["Ichiran ramen"], "en")).toEqual({ answer: {}, costUsd: 0 });
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect(await askForMustDos("Tokyo", tokyo(), ["Ichiran ramen"], "en")).toEqual({ answer: {}, costUsd: 0 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});
