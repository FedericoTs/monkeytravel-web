import { describe, expect, it } from "vitest";
import { atTheSunset, isForTheSunset, sunStopsLog, withoutTheSunset } from "./sun-stops";
import { sunTimes } from "@/lib/sky/sun";

type Stop = {
  name: string;
  type: string;
  start_time: string;
  duration_minutes: number;
  description?: string;
  tips?: string[];
  locked?: boolean;
  coordinates?: { lat: number; lng: number };
  time_slot?: string;
};

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const round5 = (minutes: number) => Math.round(minutes / 5) * 5;
const sunset = (date: string, lat: number, lng: number, zone: string) => sunTimes(date, lat, lng, zone).sunset as number;
const stop = (name: string, type: string, start: string, minutes: number, at: { lat: number; lng: number }, more: Partial<Stop> = {}): Stop => ({
  name,
  type,
  start_time: start,
  duration_minutes: minutes,
  coordinates: at,
  ...more,
});
const times = (day: { activities?: Stop[] }) => (day.activities ?? []).map((s) => `${s.start_time} ${s.name}`);

const ROME = { lat: 41.8986, lng: 12.4769 };
const GIANICOLO = { lat: 41.8919, lng: 12.4613 };
const FLORENCE = { lat: 43.7696, lng: 11.2558 };
const MICHELANGELO = { lat: 43.7629, lng: 11.265 };
const BARCELONA = { lat: 41.3874, lng: 2.1686 };
const BUNKERS = { lat: 41.4193, lng: 2.1617 };

// Rome in December: a viewpoint the plan describes for the winter sunset, timed an hour after it.
const romeDecember = () => ({
  day_number: 2,
  date: "2026-12-06",
  activities: [
    stop("Pantheon", "landmark", "10:00", 120, ROME),
    stop("Piazza Navona", "landmark", "12:30", 60, ROME),
    stop("Trattoria del Centro", "cafe", "13:45", 90, ROME),
    stop("Colina del Gianicolo", "attraction", "17:30", 60, GIANICOLO, {
      description: "Mirador sobre las cúpulas de Roma, ideal para contemplar la puesta de sol.",
    }),
    stop("Osteria di Trastevere", "restaurant", "19:30", 120, ROME),
  ],
});

describe("a stop the plan put in for the sunset", () => {
  it("moves to the sunset at its own pin: the sun sets inside it, with a quarter hour after", () => {
    const out = atTheSunset([romeDecember()], "Roma");
    const set = sunset("2026-12-06", GIANICOLO.lat, GIANICOLO.lng, "Europe/Rome");
    const moved = out.days[0].activities!.find((s) => s.name === "Colina del Gianicolo")!;
    expect(moved.start_time).toBe(clock(round5(set - 45)));
    expect(moved.time_slot).toBe("afternoon");
    // The rest of the day as it was, in time order.
    expect(times(out.days[0])).toEqual([
      "10:00 Pantheon",
      "12:30 Piazza Navona",
      "13:45 Trattoria del Centro",
      `${clock(round5(set - 45))} Colina del Gianicolo`,
      "19:30 Osteria di Trastevere",
    ]);
    expect(out).toMatchObject({ found: 1, onTime: 0, moved: 1, left: { closesFirst: 0, noRoom: 0 } });
    // What moved, for a reply to say: its day, the sunset it moved for, and when it starts now.
    expect(out.moves).toEqual([{ day: 0, name: "Colina del Gianicolo", sunset: clock(Math.round(set)), start: clock(round5(set - 45)) }]);
  });

  it("says which day a moved stop is on by its place among the days", () => {
    const first = { date: "2026-12-05", activities: [stop("Pantheon", "landmark", "10:00", 60, ROME)] };
    expect(atTheSunset([first, romeDecember()], "Roma").moves).toMatchObject([{ day: 1, name: "Colina del Gianicolo" }]);
  });

  it("keeps a stop the sun already sets in", () => {
    const set = sunset("2026-12-06", GIANICOLO.lat, GIANICOLO.lng, "Europe/Rome");
    const day = romeDecember();
    day.activities[3] = { ...day.activities[3], start_time: clock(set - 50) };
    const out = atTheSunset([day], "Roma");
    expect(out.days[0]).toBe(day);
    expect(out).toMatchObject({ found: 1, onTime: 1, moved: 0 });
    expect(out.moves).toEqual([]);
  });

  it("counts a stop on time up to half an hour either side of it", () => {
    const set = sunset("2026-12-06", GIANICOLO.lat, GIANICOLO.lng, "Europe/Rome");
    const early = romeDecember();
    early.activities[3] = { ...early.activities[3], start_time: clock(set - 60 - 30) }; // ends half an hour before
    expect(atTheSunset([early], "Roma")).toMatchObject({ onTime: 1, moved: 0 });
    const late = romeDecember();
    late.activities[3] = { ...late.activities[3], start_time: clock(set + 30) }; // starts half an hour after
    expect(atTheSunset([late], "Roma")).toMatchObject({ onTime: 1, moved: 0 });
    const later = romeDecember();
    later.activities[3] = { ...later.activities[3], start_time: clock(set + 35) };
    expect(atTheSunset([later], "Roma")).toMatchObject({ onTime: 0, moved: 1 });
  });

  it("puts dinner after it when dinner is in the way and keeps near its hour", () => {
    const set = sunset("2027-06-20", MICHELANGELO.lat, MICHELANGELO.lng, "Europe/Rome");
    const day = {
      date: "2027-06-20",
      city: "Florence",
      activities: [
        stop("Uffizi Gallery", "museum", "10:00", 150, FLORENCE),
        stop("Trattoria Mario", "restaurant", "13:00", 75, FLORENCE),
        stop("Piazzale Michelangelo", "landmark", "18:00", 90, MICHELANGELO, {
          description: "The city's balcony: climb up for sunset views over the Duomo and the Arno.",
        }),
        stop("Osteria Santo Spirito", "restaurant", "20:30", 90, FLORENCE),
      ],
    };
    const out = atTheSunset([day], "Florence, Italy");
    const start = round5(set - 75);
    expect(times(out.days[0])).toEqual([
      "10:00 Uffizi Gallery",
      "13:00 Trattoria Mario",
      `${clock(start)} Piazzale Michelangelo`,
      `${clock(round5(start + 90 + 20))} Osteria Santo Spirito`,
    ]);
    expect(out.days[0].activities![3].time_slot).toBe("evening");
    expect(out.moved).toBe(1);
  });

  it("leaves the day when dinner would go too far past its hour", () => {
    const day = {
      date: "2027-06-20",
      activities: [
        stop("Piazzale Michelangelo", "landmark", "15:00", 90, MICHELANGELO, { description: "Come for sunset views over the river." }),
        stop("Osteria Santo Spirito", "restaurant", "19:00", 90, FLORENCE),
      ],
    };
    const out = atTheSunset([day], "Florence");
    expect(out.days[0]).toBe(day);
    expect(out).toMatchObject({ moved: 0, left: { noRoom: 1 } });
  });

  it("gives the slot it leaves to a sight in its way, when the sight fits there", () => {
    const set = sunset("2027-05-09", BUNKERS.lat, BUNKERS.lng, "Europe/Madrid");
    const day = {
      date: "2027-05-09",
      city: "Barcelona",
      activities: [
        stop("Sagrada Familia", "attraction", "10:00", 120, BARCELONA),
        stop("Taverna del Barri", "restaurant", "13:00", 90, BARCELONA),
        stop("Bunkers del Carmel", "attraction", "15:00", 120, BUNKERS, {
          description: "A hilltop over the whole city: come for the sunset views.",
        }),
        stop("Casa Batlló", "attraction", "18:00", 90, BARCELONA),
        stop("Restaurant del Port", "restaurant", "21:00", 120, BARCELONA),
      ],
    };
    const out = atTheSunset([day], "Barcelona");
    const start = round5(set - 105);
    expect(times(out.days[0])).toEqual([
      "10:00 Sagrada Familia",
      "13:00 Taverna del Barri",
      "15:00 Casa Batlló",
      `${clock(start)} Bunkers del Carmel`,
      `${clock(round5(start + 120 + 20))} Restaurant del Port`,
    ]);
    expect(out.moved).toBe(1);
  });

  it("leaves the day when the sight in its way doesn't fit the slot it leaves", () => {
    const day = {
      date: "2027-05-09",
      activities: [
        stop("Bunkers del Carmel", "attraction", "15:00", 60, BUNKERS, { description: "A hilltop with sunset views over the city." }),
        stop("Park Güell", "park", "16:20", 60, BARCELONA),
        stop("Casa Batlló", "attraction", "18:30", 150, BARCELONA),
      ],
    };
    const out = atTheSunset([day], "Barcelona");
    expect(out.days[0]).toBe(day);
    expect(out).toMatchObject({ moved: 0, left: { noRoom: 1 } });
  });

  it("keeps a listed place whose doors shut before the sun sets", () => {
    const day = {
      date: "2027-06-20",
      city: "Rome",
      activities: [
        stop("Castel Sant'Angelo", "landmark", "15:00", 90, { lat: 41.9031, lng: 12.4663 }, {
          description: "Climb to the terrace at sunset for views over the Tiber.",
        }),
      ],
    };
    const out = atTheSunset([day], "Rome, Italy");
    expect(out.days[0]).toBe(day);
    expect(out).toMatchObject({ found: 1, moved: 0, left: { closesFirst: 1, noRoom: 0 } });
  });

  it.each([
    ["a museum", "museum"],
    ["a tour", "tour"],
    ["an activity, whose operator keeps its own hours", "activity"],
    ["a meal with a view", "restaurant"],
  ])("leaves %s where the plan put it", (_label, type) => {
    const day = {
      date: "2026-12-06",
      activities: [stop("Terrazza Caffarelli", type, "11:00", 60, ROME, { description: "Admire the sunset over the rooftops." })],
    };
    const out = atTheSunset([day], "Rome");
    expect(out.days[0]).toBe(day);
    expect(out.found).toBe(0);
  });

  it("moves a tour the name says is for the sunset, as a sunset cruise", () => {
    const day = {
      date: "2027-06-20",
      activities: [stop("Catamaran Sunset Cruise", "tour", "10:00", 180, { lat: 36.4166, lng: 25.4318 })],
    };
    const out = atTheSunset([day], "Santorini");
    expect(out.moved).toBe(1);
  });

  it("never moves a fixed plan", () => {
    const day = romeDecember();
    day.activities[3] = { ...day.activities[3], locked: true };
    const out = atTheSunset([day], "Roma");
    expect(out.days[0]).toBe(day);
    expect(out.moved).toBe(0);
  });

  it("uses another pin of the day when the stop has none, and leaves a day with no pin at all", () => {
    const day = romeDecember();
    const { coordinates: _none, ...unpinned } = day.activities[3];
    day.activities[3] = unpinned as Stop;
    expect(atTheSunset([day], "Roma").moved).toBe(1);
    const bare = { date: "2026-12-06", activities: [unpinned as Stop] };
    expect(atTheSunset([bare], "Roma")).toMatchObject({ found: 0, moved: 0 });
  });

  it("moves the first of two stops for the same sunset, and leaves the second where it was", () => {
    const set = sunset("2026-12-06", GIANICOLO.lat, GIANICOLO.lng, "Europe/Rome");
    const day = {
      date: "2026-12-06",
      activities: [
        stop("Giardino degli Aranci", "park", "10:00", 60, ROME, { description: "Come here for sunset views over St Peter's." }),
        stop("Trattoria del Centro", "cafe", "13:00", 60, ROME),
        stop("Colina del Gianicolo", "attraction", "18:00", 60, GIANICOLO, { description: "Watch the sunset over the domes." }),
      ],
    };
    const out = atTheSunset([day], "Roma");
    expect(times(out.days[0])).toEqual([
      "13:00 Trattoria del Centro",
      `${clock(round5(set - 45))} Giardino degli Aranci`,
      "18:00 Colina del Gianicolo",
    ]);
    expect(out).toMatchObject({ found: 2, onTime: 0, moved: 1, left: { noRoom: 1 } });
  });

  it("leaves a sunset too near midnight to plan around", () => {
    const day = {
      date: "2027-06-20",
      activities: [stop("Grótta Lighthouse", "landmark", "20:00", 60, { lat: 64.1645, lng: -22.0219 }, { description: "Watch the sunset over the bay." })],
    };
    const out = atTheSunset([day], "Reykjavik");
    expect(out.days[0]).toBe(day);
    expect(out).toMatchObject({ found: 1, moved: 0, left: { noRoom: 1 } });
  });

  it("leaves a day with no date", () => {
    const day = { ...romeDecember(), date: undefined };
    expect(atTheSunset([day], "Roma")).toMatchObject({ found: 0, moved: 0 });
  });
});

describe("the step's line in the plan's log", () => {
  it("is absent when the plan had no stop for the sunset", () => {
    expect(sunStopsLog({ found: 0, onTime: 0, moved: 0, left: { closesFirst: 0, noRoom: 0 } })).toEqual({});
  });

  it("says what moved and why the others stayed, naming only the reasons that happened", () => {
    expect(sunStopsLog({ found: 4, onTime: 1, moved: 2, left: { closesFirst: 1, noRoom: 0 } })).toEqual({
      sun_stops: { found: 4, on_time: 1, moved: 2, closes_first: 1 },
    });
    expect(sunStopsLog({ found: 2, onTime: 0, moved: 1, left: { closesFirst: 0, noRoom: 1 } })).toEqual({
      sun_stops: { found: 2, on_time: 0, moved: 1, no_room: 1 },
    });
  });
});

describe("what makes a stop one for the sunset", () => {
  it.each([
    ["Colina del Gianicolo", "Un mirador para contemplar la puesta de sol."],
    ["Lungomare", "Passeggiata sul lungomare per ammirare il tramonto."],
    ["Parque da Orla", "Um parque tranquilo para assistir ao pôr do sol."],
    ["City Tower", "Ride up the tower to enjoy the sunset over the city."],
    ["Plaza Mayor", "Una plaza amplia para pasear al atardecer."],
    ["Riverside Park", "An easy sunset walk by the water."],
  ])("%s, by what its description says it is for", (name, description) => {
    expect(isForTheSunset({ name, type: "attraction", description })).toBe(true);
  });

  it.each(["Old Town Sunset Viewpoint", "Harbour Sunset Point", "Catamaran Sunset Cruise"])("%s, by its name", (name) => {
    expect(isForTheSunset({ name, type: "attraction" })).toBe(true);
  });

  it.each([
    ["a place merely named for it", { name: "Sunset Beach", type: "beach", description: "A long golden beach on the north shore." }],
    ["a tip that it is lovely then", { name: "Ponte Vecchio", type: "landmark", description: "The old bridge of goldsmiths.", tips: ["Bellissimo al tramonto."] }],
    ["a sunrise", { name: "Borobudur", type: "landmark", description: "Climb up early to watch the sunrise over the volcanoes." }],
    ["a stop that says nothing of it", { name: "Pantheon", type: "landmark", description: "Rome's best-kept ancient temple." }],
  ])("not %s", (_label, s) => {
    expect(isForTheSunset(s)).toBe(false);
  });
});

describe("a description for a stop that no longer holds the sunset", () => {
  it.each([
    [
      "the sentence that makes the sunset its point, keeping the rest",
      "The amphitheatre of ancient Rome. Watch the sunset over the Colosseum. Book ahead.",
      "The amphitheatre of ancient Rome. Book ahead.",
    ],
    ["all of it when that is all it says", "Watch the sunset over the Colosseum.", ""],
    ["a sentence with a place's name that has a full stop in it, whole", "The dome of St. Peter's at sunset. Climb early.", "Climb early."],
    ["it in Italian", "L'anfiteatro più grande di Roma. Ammira il tramonto sul Colosseo.", "L'anfiteatro più grande di Roma."],
    ["it in Spanish", "El anfiteatro de Roma. Contempla el atardecer desde sus arcos.", "El anfiteatro de Roma."],
    ["it in Portuguese", "O anfiteatro de Roma. Um passeio para assistir ao pôr do sol.", "O anfiteatro de Roma."],
  ])("loses %s", (_label, description, left) => {
    expect(withoutTheSunset(description)).toBe(left);
  });

  it.each([
    ["one that says nothing of it, line breaks and all", "Rome's best-kept ancient temple.\nFree to enter."],
    ["one that says the place is known for it", "Famous for its sunsets over the river."],
  ])("keeps %s as it was written", (_label, description) => {
    expect(withoutTheSunset(description)).toBe(description);
  });
});
