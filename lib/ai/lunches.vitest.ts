import { beforeEach, describe, expect, it, vi } from "vitest";

// The model, as the lunch question meets it: each call takes the next answer in line.
let answers: Array<() => Promise<{ response: { text: () => string; usageMetadata?: object } }>> = [];
const generateContent = vi.fn((_question: string) => (answers.shift() ?? (() => Promise.reject(new Error("no answer"))))());
vi.mock("@/lib/ai/gemini-call", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/gemini-call")>()),
  genAI: { getGenerativeModel: () => ({ generateContent }) },
}));

import { askForLunches, daysWithoutLunch, lunchesLeftTogether, lunchQuestion, withLunches, type LunchAnswer } from "@/lib/ai/lunches";
import type { Activity } from "@/types";

type Stop = {
  name: string;
  type: string;
  start_time: string;
  duration_minutes: number;
  coordinates?: { lat: number; lng: number };
  locked?: boolean;
  transport_mode?: Activity["transport_mode"];
};
const at = (lat: number, lng: number) => ({ lat, lng });
const stop = (start_time: string, name: string, type: string, duration_minutes = 90, coordinates = at(21.25, -86.74)): Stop => ({
  name,
  type,
  start_time,
  duration_minutes,
  coordinates,
});
const day = (date: string, activities: Stop[], city?: string) => ({ date, activities, ...(city ? { city } : {}) });
const names = (d: { activities?: { name?: string; start_time?: string }[] }) => (d.activities ?? []).map((s) => `${s.start_time} ${s.name}`);

const MUSA = at(21.2063, -86.7181);
// Cancun, three days: the middle one goes from the underwater museum to the turtle farm and the beach with nothing to eat between.
const plan = () => [
  day("2027-03-10", [stop("09:00", "Xcaret", "park", 180), stop("18:30", "La Habichuela", "restaurant")]),
  day("2027-03-11", [
    stop("09:30", "MUSA Underwater Museum", "attraction", 150, MUSA),
    stop("12:30", "Turtle Farm", "nature", 90, at(21.201, -86.7155)),
    stop("14:30", "Playa Delfines", "beach", 120, at(21.2617, -86.7517)),
    stop("18:00", "Lorenzillo's", "restaurant", 90, at(21.2585, -86.7487)),
  ]),
  day("2027-03-12", [stop("10:00", "Chichen Itza", "landmark", 120)]),
];
const fritanga = { n: 1, name: "El Fish Fritanga", description: "Fish tacos by the water.", location: "Hotel Zone", coordinates: { lat: 21.2072, lng: -86.7193 }, cost_per_person_usd: 25 };
const middle = (days: ReturnType<typeof plan>) => days[1].activities;
// A route's arrival day: the ride (a card with no pin) gets in at noon, and the new place's visits follow it.
const TULUM_RUINS = at(20.2148, -87.429);
const COBA = at(20.4947, -87.7362);
const arrivalDay = (ride = { ...stop("08:30", "Bus to Tulum", "transport", 210), coordinates: undefined }): Stop[] => [
  ride,
  stop("12:30", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
  stop("15:00", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
  stop("19:00", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
];
const withArrival = (activities: Stop[]) => {
  const days = plan();
  days[1].activities = activities;
  return days;
};
const aluxes = { n: 1, name: "Taqueria Los Aluxes", description: "Tacos by the ruins.", location: "Tulum", coordinates: { lat: 20.2105, lng: -87.4335 }, cost_per_person_usd: 10 };
/** What a lunch step did: how many lunches went in, and why the days asked about that still have none. */
const outcome = ({ added, left }: { added: number; left?: unknown }) => ({ added, left });

describe("the full days without lunch", () => {
  it("are the days between the first and the last with no midday meal, each with the visit lunch follows and its time", () => {
    expect(daysWithoutLunch(plan(), "Cancun")).toEqual([
      { after: "MUSA Underwater Museum", at: MUSA, date: "2027-03-11", city: "Cancun", time: "12:30" },
    ]);
  });

  it("leave out a day with a meal from eleven to three, and name a city's own day by its city", () => {
    const fed = plan();
    middle(fed).push(stop("13:00", "Lolo Lorena's", "restaurant", 60));
    expect(daysWithoutLunch(fed, "Cancun")).toEqual([]);
    const late = plan();
    middle(late)[2] = stop("15:00", "Café Mogagua", "cafe", 45);
    expect(daysWithoutLunch(late, "Cancun")).toEqual([]);
    // Coffee at half past three is no lunch.
    const coffee = plan();
    middle(coffee)[2] = stop("15:30", "Café Mogagua", "cafe", 45);
    expect(daysWithoutLunch(coffee, "Cancun")).toHaveLength(1);
    const cities = [day("2027-03-10", []), day("2027-03-11", middle(plan()), "Isla Mujeres"), day("2027-03-12", [])];
    expect(daysWithoutLunch(cities, "Cancun & Isla Mujeres")[0].city).toBe("Isla Mujeres");
  });

  it("count a breakfast or a morning market as no lunch, and never follow a meal", () => {
    const breakfast = plan();
    middle(breakfast).unshift(stop("08:00", "Café Mogagua", "cafe", 60));
    expect(daysWithoutLunch(breakfast, "Cancun")[0]).toMatchObject({ after: "MUSA Underwater Museum", time: "12:30" });
    const morningMarket = plan();
    middle(morningMarket).unshift(stop("07:30", "Mercado 28", "market", 90));
    expect(daysWithoutLunch(morningMarket, "Cancun")).toHaveLength(1);
    const coffeeOnly = plan();
    coffeeOnly[1].activities = [stop("10:00", "Café Mogagua", "cafe", 45), stop("14:00", "Playa Delfines", "beach", 120)];
    expect(daysWithoutLunch(coffeeOnly, "Cancun")).toEqual([]);
  });

  it("are ten at most in one question", () => {
    const long = [plan()[0], ...Array.from({ length: 11 }, (_, i) => day(`2027-03-${11 + i}`, middle(plan()))), plan()[2]];
    expect(daysWithoutLunch(long, "Cancun")).toHaveLength(10);
  });

  it("leave out a day that eats at a food market by half past two", () => {
    const market = plan();
    middle(market)[1] = stop("12:30", "Mercado 28", "market", 90, at(21.163, -86.83));
    expect(daysWithoutLunch(market, "Cancun")).toEqual([]);
    const tour = plan();
    middle(tour)[1] = stop("12:30", "Downtown Street Food Tour", "tour", 90);
    expect(daysWithoutLunch(tour, "Cancun")).toEqual([]);
    const hawker = plan();
    middle(hawker)[1] = stop("14:30", "Hawker stalls", "attraction", 90);
    expect(daysWithoutLunch(hawker, "Cancun")).toEqual([]);
    const afternoon = plan();
    middle(afternoon)[2] = stop("15:00", "Mercado 23", "market", 60);
    expect(daysWithoutLunch(afternoon, "Cancun")).toHaveLength(1);
  });

  it("leave out a day spent from noon to two on one long visit", () => {
    const trip = plan();
    // Lunch would fit at half past two, after the trip: it was had on it.
    trip[1].activities = [
      stop("09:00", "Isla Contoy day trip", "tour", 300, MUSA),
      stop("16:00", "Playa Delfines", "beach", 90),
      stop("18:30", "Lorenzillo's", "restaurant"),
    ];
    expect(daysWithoutLunch(trip, "Cancun")).toEqual([]);
    // Ending at half past one is not the whole of it.
    trip[1].activities[0] = stop("09:00", "Isla Contoy day trip", "tour", 270, MUSA);
    expect(daysWithoutLunch(trip, "Cancun")[0]).toMatchObject({ after: "Isla Contoy day trip", time: "14:00" });
  });

  it("take a day whose ride gets in by one o'clock: lunch after it, looked for near the first place visited on arriving", () => {
    expect(daysWithoutLunch(withArrival(arrivalDay()), "Cancun")).toEqual([
      { after: "Bus to Tulum", near: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "12:30" },
    ]);
    // Only what comes after arriving, the earliest first: not a walk before the bus, nor the later sight listed first.
    const walk = stop("07:00", "Playa del Carmen beach walk", "beach", 60, at(20.6296, -87.0739));
    const [bus, ruins, cenote, dinner] = arrivalDay();
    expect(daysWithoutLunch(withArrival([walk, bus, cenote, ruins, dinner]), "Cancun")[0]).toMatchObject({
      after: "Bus to Tulum",
      near: "Tulum Ruins",
      at: TULUM_RUINS,
    });
  });

  it("make room on arriving for a quicker lunch than a day's: 45 minutes, where an hour would push a sight too late", () => {
    const packed = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 240), coordinates: undefined },
      stop("13:30", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      // After an hour's lunch the cenote would start at 16:40, past the late afternoon; after 45 minutes, at 16:25.
      stop("15:45", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
      stop("19:00", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    expect(daysWithoutLunch(packed, "Cancun")).toEqual([
      { after: "Bus to Tulum", near: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "13:00" },
    ]);
  });

  it("leave a ride day alone when the ride gets in after one, there are two rides, nothing follows it, or lunch is planned", () => {
    // In at half past one, the afternoon after it: lunch was on the way.
    const late = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 300), coordinates: undefined },
      stop("14:00", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      stop("19:00", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    expect(daysWithoutLunch(late, "Cancun")).toEqual([]);
    // Away again before lunch would be over: which place lunch is in isn't settled.
    const onwards = withArrival([...arrivalDay(), { ...stop("15:15", "Colectivo to Coba", "transport", 60), coordinates: undefined }]);
    expect(daysWithoutLunch(onwards, "Cancun")).toEqual([]);
    // A ride with no time given could be at midday.
    const untimed = withArrival([...arrivalDay(), { ...stop("", "Bus back to Cancun", "transport", 120), coordinates: undefined }]);
    expect(daysWithoutLunch(untimed, "Cancun")).toEqual([]);
    expect(daysWithoutLunch(withArrival([arrivalDay()[0], arrivalDay()[3]]), "Cancun")).toEqual([]);
    const fed = withArrival([...arrivalDay(), stop("12:45", "El Camello Jr.", "restaurant", 60, at(20.2085, -87.4652))]);
    expect(daysWithoutLunch(fed, "Cancun")).toEqual([]);
  });

  // Read in real plans: "Bus to Kraljevo" gets in at 12:00, "Kraljevo Railway Station" follows at 12:30 as a stop of
  // its own, and the day counted two rides and had no lunch.
  it("count the stop where a ride gets in as part of it: lunch follows that stop, on arriving", () => {
    const station = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 210), coordinates: undefined },
      { ...stop("12:30", "Tulum ADO bus station", "transport", 30), coordinates: undefined },
      stop("13:15", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      stop("15:45", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
      stop("19:30", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    const wanted = daysWithoutLunch(station, "Cancun");
    expect(wanted).toEqual([
      { after: "Tulum ADO bus station", near: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "13:15" },
    ]);
    // Lunch a short walk after the station; the ruins after lunch, cut to end a short walk before the cenote.
    const out = withLunches(station, wanted, { lunches: [aluxes] });
    expect(names(out.days[1])).toEqual([
      "08:30 Bus to Tulum",
      "12:30 Tulum ADO bus station",
      "13:20 Taqueria Los Aluxes",
      "14:25 Tulum Ruins",
      "15:45 Gran Cenote",
      "19:30 Hartwood",
    ]);
    // A stop of the ride kind an hour after it, or a ride of its own way of travelling, is another ride: the day goes
    // somewhere again, and is left alone. An hour after the ride is too long for its station; three quarters of an
    // hour isn't.
    const hourLater = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 210), coordinates: undefined },
      { ...stop("13:00", "Tulum ADO bus station", "transport", 30), coordinates: undefined },
      stop("13:45", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      stop("19:30", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    expect(daysWithoutLunch(hourLater, "Cancun")).toEqual([]);
    hourLater[1].activities[1] = { ...hourLater[1].activities[1], start_time: "12:45" };
    expect(daysWithoutLunch(hourLater, "Cancun")[0]).toMatchObject({ after: "Tulum ADO bus station", near: "Tulum Ruins" });
    const [bus, ...rest] = arrivalDay();
    const connecting = withArrival([
      { ...bus, duration_minutes: 150 },
      { ...stop("11:15", "Colectivo to Tulum", "transport", 30), coordinates: undefined, transport_mode: "bus" },
      ...rest,
    ]);
    expect(daysWithoutLunch(connecting, "Cancun")).toEqual([]);
  });

  // Read in real plans: a train gets in before one, the afternoon's sights follow, and the station it got in at comes
  // again at half past five as a stop of its own; that counted as a second ride, and the day had no lunch.
  it("leave out a ride that leaves once lunch would be over: the station again in the evening, the way back from a day out", () => {
    const wanted = [{ after: "Bus to Tulum", near: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "12:30" }];
    const station = withArrival([...arrivalDay(), { ...stop("17:30", "Tulum ADO bus station", "transport", 30), coordinates: undefined }]);
    expect(daysWithoutLunch(station, "Cancun")).toEqual(wanted);
    const out = withLunches(station, wanted, { lunches: [aluxes] });
    expect(outcome(out)).toEqual({ added: 1, left: {} });
    expect(names(out.days[1])).toEqual([
      "08:30 Bus to Tulum",
      "12:30 Taqueria Los Aluxes",
      "13:35 Tulum Ruins",
      "15:55 Gran Cenote",
      "17:45 Tulum ADO bus station",
      "19:00 Hartwood",
    ]);
    const back = withArrival([...arrivalDay(), { ...stop("17:00", "Bus back to Cancun", "transport", 120), coordinates: undefined }]);
    expect(daysWithoutLunch(back, "Cancun")).toEqual(wanted);
    // From half past three on, when the latest lunch would be over; a quarter of an hour sooner is another ride.
    back[1].activities[4] = { ...back[1].activities[4], start_time: "15:30" };
    expect(daysWithoutLunch(back, "Cancun")).toEqual(wanted);
    // A day with no ride till the evening has its lunch as any day.
    const ferry = plan();
    middle(ferry).push({ ...stop("19:30", "Ferry to Isla Mujeres", "transport", 30), coordinates: undefined, transport_mode: "ferry" });
    expect(daysWithoutLunch(ferry, "Cancun")).toEqual([
      { after: "MUSA Underwater Museum", at: MUSA, date: "2027-03-11", city: "Cancun", time: "12:30" },
    ]);
  });

  // Read in real plans: "Flight to Perugia" gets in at 13:00, the gallery follows at 14:15 and the square at 16:15; a
  // lunch on arriving pushed the square to 16:40, past the afternoon, and the day kept none.
  it("cut the first place visited on arriving, rather than push a sight out of the afternoon", () => {
    const tight = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 270), coordinates: undefined },
      stop("14:15", "Tulum Ruins", "landmark", 105, TULUM_RUINS),
      stop("16:15", "Playa Paraiso", "beach", 45, at(20.1976, -87.4417)),
      stop("19:45", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    const wanted = daysWithoutLunch(tight, "Cancun");
    expect(wanted).toEqual([
      { after: "Bus to Tulum", near: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "13:30" },
    ]);
    const out = withLunches(tight, wanted, { lunches: [aluxes] });
    expect(outcome(out)).toEqual({ added: 1, left: {} });
    // The ruins start after lunch and end a short walk before the beach, which keeps its time.
    expect(names(out.days[1])).toEqual([
      "08:30 Bus to Tulum",
      "13:30 Taqueria Los Aluxes",
      "14:35 Tulum Ruins",
      "16:15 Playa Paraiso",
      "19:45 Hartwood",
    ]);
    expect(out.days[1].activities[2]).toMatchObject({ name: "Tulum Ruins", duration_minutes: 80 });
  });

  it("never cut it under an hour or half its length: the day then stays as it was", () => {
    // In at 12:30, lunch at 13:00 to 13:45: the ruins could keep five minutes before the cenote.
    const short = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 240), coordinates: undefined },
      stop("13:00", "Tulum Ruins", "landmark", 75, TULUM_RUINS),
      stop("14:30", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
      stop("16:30", "Playa Paraiso", "beach", 60, at(20.1976, -87.4417)),
      stop("19:30", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    expect(daysWithoutLunch(short, "Cancun")).toEqual([]);
  });

  // Cut only to end before the sight after it, the first place visited kept under an hour, and the day went without
  // lunch: the sight after it could start a little later and still be over by the evening.
  it("cut it as little as it takes when it can't end before the next sight: that sight moves on, over by six", () => {
    // In at 13:00, lunch at 13:30 to 14:15, the ruins from 14:35: the cenote, two hours less five, starts by 16:05.
    const full = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 270), coordinates: undefined },
      stop("13:30", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      stop("15:45", "Gran Cenote", "nature", 115, at(20.2465, -87.4642)),
      stop("20:30", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    const wanted = daysWithoutLunch(full, "Cancun");
    expect(wanted).toEqual([
      { after: "Bus to Tulum", near: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "13:30" },
    ]);
    const out = withLunches(full, wanted, { lunches: [aluxes] });
    expect(outcome(out)).toEqual({ added: 1, left: {} });
    // The ruins keep seventy minutes, the most that lets the cenote in by half past four and over by six.
    expect(names(out.days[1])).toEqual([
      "08:30 Bus to Tulum",
      "13:30 Taqueria Los Aluxes",
      "14:35 Tulum Ruins",
      "16:05 Gran Cenote",
      "20:30 Hartwood",
    ]);
    expect(out.days[1].activities[2]).toMatchObject({ name: "Tulum Ruins", duration_minutes: 70 });
  });

  it("never cut it under an hour or half its length for that either: the day then stays as it was", () => {
    // The cenote, two hours and ten minutes, must start by ten to four: the ruins would keep fifty-five minutes.
    const longer = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 270), coordinates: undefined },
      stop("13:30", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      stop("15:45", "Gran Cenote", "nature", 130, at(20.2465, -87.4642)),
      stop("20:30", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    expect(daysWithoutLunch(longer, "Cancun")).toEqual([]);
  });

  // With no room for lunch after any visit, a full day went without it: a long morning visit can give a little time.
  it("cut the visit lunch follows as little as it takes when the day has no room for it after any: lunch comes sooner", () => {
    // Lunch after the ruins at 14:00 would push the beach to 17:10, past the late afternoon; at 13:15 it fits.
    const full = withArrival([
      { ...stop("08:30", "Bus to Tulum", "transport", 120), coordinates: undefined },
      stop("11:30", "Tulum Ruins", "landmark", 125, TULUM_RUINS),
      stop("14:00", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
      stop("15:45", "Playa Paraiso", "beach", 60, at(20.1976, -87.4417)),
      stop("18:00", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ]);
    const wanted = daysWithoutLunch(full, "Cancun");
    expect(wanted).toEqual([{ after: "Tulum Ruins", at: TULUM_RUINS, date: "2027-03-11", city: "Cancun", time: "13:15" }]);
    const out = withLunches(full, wanted, { lunches: [aluxes] });
    expect(outcome(out)).toEqual({ added: 1, left: {} });
    // The ruins keep eighty-five minutes, the most that lets the beach in by half past four.
    expect(names(out.days[1])).toEqual([
      "08:30 Bus to Tulum",
      "11:30 Tulum Ruins",
      "13:15 Taqueria Los Aluxes",
      "14:35 Gran Cenote",
      "16:25 Playa Paraiso",
      "18:00 Hartwood",
    ]);
    expect(out.days[1].activities[1]).toMatchObject({ name: "Tulum Ruins", duration_minutes: 85 });
  });

  it("never cut the visit lunch follows under an hour or half its length, nor a booked one: the day stays as it was", () => {
    // Lunch by 13:15 would need the ruins over by 12:55, fifty-five minutes after they start.
    const late = plan();
    late[1].activities = [
      stop("12:00", "Tulum Ruins", "landmark", 120, TULUM_RUINS),
      stop("14:20", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
      stop("16:10", "Playa Paraiso", "beach", 60, at(20.1976, -87.4417)),
      stop("18:00", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ];
    expect(daysWithoutLunch(late, "Cancun")).toEqual([]);
    // A booked visit keeps its length, though a shorter one would leave room.
    const booked = plan();
    booked[1].activities = [
      { ...stop("11:30", "Tulum Ruins", "landmark", 125, TULUM_RUINS), locked: true },
      stop("14:00", "Gran Cenote", "nature", 90, at(20.2465, -87.4642)),
      stop("15:45", "Playa Paraiso", "beach", 60, at(20.1976, -87.4417)),
      stop("18:00", "Hartwood", "restaurant", 90, at(20.1534, -87.4651)),
    ];
    expect(daysWithoutLunch(booked, "Cancun")).toEqual([]);
  });

  it("leave an early ride's day to its visits: lunch follows one of them, not the ride", () => {
    const early = withArrival([
      { ...stop("06:00", "Bus to Coba", "transport", 90), coordinates: undefined },
      stop("09:00", "Coba Ruins", "landmark", 180, COBA),
      stop("14:30", "Cenote Choo-Ha", "nature", 90, at(20.4769, -87.7194)),
    ]);
    const [wanted] = daysWithoutLunch(early, "Cancun");
    expect(wanted).toEqual({ after: "Coba Ruins", at: COBA, date: "2027-03-11", city: "Cancun", time: "12:30" });
  });

  // Read live on a long Lisbon trip from a Monday: day 1 went from the castle at 09:30 to a viewpoint at 12:50 and
  // dinner at 19:30, with no lunch, and the step left it alone as the trip's first day.
  it("take a first or last day the traveller gave no time for, when they are out all day: a stop by half past eleven and one from five", () => {
    const ends = plan();
    ends[0].activities = [stop("09:30", "Castle", "landmark", 90), stop("11:10", "Cathedral", "landmark", 45), stop("19:30", "Fado house", "restaurant")];
    ends[2].activities = [stop("09:00", "Ruins", "landmark", 120), stop("17:30", "Market walk", "attraction", 60)];
    const full = { first: true, last: true };
    expect(daysWithoutLunch(ends, "Cancun", full).map((w) => `${w.date} ${w.after} ${w.time}`)).toEqual([
      "2027-03-10 Cathedral 12:15",
      "2027-03-11 MUSA Underwater Museum 12:30",
      "2027-03-12 Ruins 12:00",
    ]);
    // Not when the trip gave a time for arriving or leaving, nor for a half day: out only from the afternoon, or
    // only in the morning.
    expect(daysWithoutLunch(ends, "Cancun").map((w) => w.date)).toEqual(["2027-03-11"]);
    expect(daysWithoutLunch(ends, "Cancun", { first: true }).map((w) => w.date)).toEqual(["2027-03-10", "2027-03-11"]);
    const halves = plan();
    halves[0].activities = [stop("12:00", "Old town walk", "attraction", 60), stop("19:30", "Fado house", "restaurant")];
    halves[2].activities = [stop("09:00", "Ruins", "landmark", 120)];
    expect(daysWithoutLunch(halves, "Cancun", full).map((w) => w.date)).toEqual(["2027-03-11"]);
  });

  // Read live on a round trip's last day: the bus back got in at ten to one, a museum at half past one and dinner
  // followed, and the day went without lunch: a ride isn't a visit, so a day out on one from the morning was a half day.
  it("take a last day out from the morning on a ride, with lunch after the ride as on any day of arriving", () => {
    const back = plan();
    back[2].activities = [
      { ...stop("08:30", "Bus back to Cancun", "transport", 260), coordinates: undefined },
      stop("13:30", "MUSA Underwater Museum", "attraction", 120, MUSA),
      stop("19:30", "Lorenzillo's", "restaurant", 90, at(21.2585, -86.7487)),
    ];
    const wanted = daysWithoutLunch(back, "Cancun", { last: true }).filter((w) => w.date === "2027-03-12");
    expect(wanted).toEqual([
      { after: "Bus back to Cancun", near: "MUSA Underwater Museum", at: MUSA, date: "2027-03-12", city: "Cancun", time: "13:15" },
    ]);
    const out = withLunches(back, wanted, { lunches: [fritanga] });
    expect(outcome(out)).toEqual({ added: 1, left: {} });
    expect(names(out.days[2])).toEqual(["08:30 Bus back to Cancun", "13:15 El Fish Fritanga", "14:20 MUSA Underwater Museum", "19:30 Lorenzillo's"]);
    // Not when the trip gave a time for leaving, nor on a half day: back for the afternoon only.
    expect(daysWithoutLunch(back, "Cancun").map((w) => w.date)).toEqual(["2027-03-11"]);
    back[2].activities = back[2].activities.slice(0, 2);
    expect(daysWithoutLunch(back, "Cancun", { last: true }).map((w) => w.date)).toEqual(["2027-03-11"]);
    // A breakfast out isn't a morning out: the day's first visit at noon makes it a half day still.
    back[2].activities = [
      stop("09:00", "Cafe Nader", "restaurant", 45),
      stop("12:00", "MUSA Underwater Museum", "attraction", 60, MUSA),
      stop("19:30", "Lorenzillo's", "restaurant", 90, at(21.2585, -86.7487)),
    ];
    expect(daysWithoutLunch(back, "Cancun", { last: true }).map((w) => w.date)).toEqual(["2027-03-11"]);
  });

  it("leave out the first and last days, a day with a ride, and a visit with no pin", () => {
    const ends = plan();
    ends[0].activities = middle(plan());
    ends[2].activities = middle(plan());
    expect(daysWithoutLunch(ends, "Cancun").map((w) => w.date)).toEqual(["2027-03-11"]);
    // A ride by mid-afternoon (one leaving once lunch would be over doesn't count).
    const ride = plan();
    middle(ride)[2] = stop("14:30", "Ferry to Isla Mujeres", "transport", 30);
    expect(daysWithoutLunch(ride, "Cancun")).toEqual([]);
    const card = plan();
    middle(card)[2] = { ...stop("14:30", "To Tulum", "attraction", 30), transport_mode: "bus" } as Stop;
    expect(daysWithoutLunch(card, "Cancun")).toEqual([]);
    // A pin far from its day becomes the placeholder of no location (lib/trip/coordinate-fallback.ts).
    const noPin = plan();
    middle(noPin)[0].coordinates = at(48.006, 10.006);
    expect(daysWithoutLunch(noPin, "Cancun")[0]).toMatchObject({ after: "Turtle Farm", time: "14:30" });
    delete middle(noPin)[1].coordinates;
    expect(daysWithoutLunch(noPin, "Cancun")).toEqual([]);
  });

  it("follow the visit whose lunch comes nearest one o'clock, never before noon or after half past two", () => {
    const early = plan();
    early[1].activities = [
      stop("08:30", "Museo Maya", "museum", 120),
      stop("15:00", "Playa Delfines", "beach", 120),
      stop("18:30", "Lorenzillo's", "restaurant"),
    ];
    expect(daysWithoutLunch(early, "Cancun")[0]).toMatchObject({ after: "Museo Maya", time: "12:00" });
    const nearer = plan();
    nearer[1].activities = [
      stop("09:00", "Museo Maya", "museum", 150),
      stop("12:00", "Casa de los Venados", "museum", 60),
      stop("15:00", "Playa Delfines", "beach", 120),
    ];
    // Lunch at 13:30 after the house is nearer one o'clock than at noon after the museum.
    expect(daysWithoutLunch(nearer, "Cancun")[0]).toMatchObject({ after: "Casa de los Venados", time: "13:30" });
    const tooLate = plan();
    tooLate[1].activities = [stop("12:15", "Museo Maya", "museum", 120), stop("19:00", "Lorenzillo's", "restaurant")];
    expect(daysWithoutLunch(tooLate, "Cancun")).toEqual([]);
  });

  it("never follow a visit with another one starting before lunch would", () => {
    const walk = plan();
    walk[1].activities = [stop("08:00", "Coffee walk", "attraction", 60), stop("11:00", "Museo Maya", "museum", 150)];
    // After the walk lunch would wait for noon, and the museum would go after it: lunch follows the museum.
    expect(daysWithoutLunch(walk, "Cancun")[0]).toMatchObject({ after: "Museo Maya", time: "14:00" });
  });

  // A day put in time by code (the facts engine) leaves ten minutes between stops: twenty after a visit always fell
  // after the next stop's start, so no visit could be followed and the day kept no lunch (seen live in Lisbon).
  it("take a packed day's lunch in the next stop's slot, when that stop starts sooner and lunch can", () => {
    const packed = plan();
    packed[1].activities = [
      stop("10:00", "Azulejo Museum", "museum", 90),
      stop("11:45", "Castle", "landmark", 120),
      stop("13:55", "Cathedral", "landmark", 45),
      stop("14:45", "Commerce Square", "landmark", 45),
      stop("19:30", "Solar", "restaurant", 90),
    ];
    // After the museum lunch would be before noon (the castle starts at 11:45): it follows the castle, at 13:55.
    expect(daysWithoutLunch(packed, "Lisbon")[0]).toMatchObject({ after: "Castle", time: "13:55" });
    const out = withLunches(packed, daysWithoutLunch(packed, "Lisbon"), { lunches: [{ ...fritanga, coordinates: { lat: 21.2501, lng: -86.7401 } }] });
    expect(out.added).toBe(1);
    // Lunch keeps the day's own walk after the castle (lib/trip/day-room.ts), and the two sights move on after it.
    expect(names(out.days[1])).toEqual([
      "10:00 Azulejo Museum",
      "11:45 Castle",
      "14:05 El Fish Fritanga",
      "15:25 Cathedral",
      "16:30 Commerce Square",
      "19:30 Solar",
    ]);
  });

  it("never start lunch before the visit it follows ends, when the next stop overlaps that visit", () => {
    const overlapping = plan();
    overlapping[1].activities = [
      stop("10:30", "Castle", "landmark", 150),
      stop("12:50", "Cathedral", "landmark", 45),
      stop("15:30", "Commerce Square", "landmark", 45),
    ];
    // The castle ends at 13:00 and the cathedral starts at 12:50: lunch can't take the cathedral's slot.
    const [wanted] = daysWithoutLunch(overlapping, "Lisbon");
    expect(wanted?.time === "12:50").toBe(false);
  });

  it("leave out a day with no room for lunch: a sight would be pushed past the afternoon", () => {
    const packed = plan();
    // Lunch at 12:30 moves the ruins to 13:50, and the cenote to 17:10.
    packed[1].activities = [
      stop("09:00", "Xel-Ha", "park", 180),
      stop("12:30", "Tulum ruins", "landmark", 180),
      stop("16:00", "Gran Cenote", "nature", 90),
    ];
    expect(daysWithoutLunch(packed, "Cancun")).toEqual([]);
  });

  it("never move a booked stop: lunch follows it instead", () => {
    const booked = plan();
    booked[1].activities = [
      stop("09:30", "MUSA Underwater Museum", "attraction", 150, MUSA),
      { ...stop("12:30", "Catamaran to Isla Contoy", "tour", 90, at(21.2, -86.72)), locked: true },
      stop("15:00", "Playa Delfines", "beach", 120, at(21.2617, -86.7517)),
    ];
    expect(daysWithoutLunch(booked, "Cancun")[0]).toMatchObject({ after: "Catamaran to Isla Contoy", time: "14:30" });
  });
});

describe("a lunch answered", () => {
  const wanted = daysWithoutLunch(plan(), "Cancun");

  it("goes in twenty minutes after the visit it follows, as a restaurant priced per person, and the day moves on to make room", () => {
    const out = withLunches(plan(), wanted, { lunches: [fritanga] });
    expect(out.added).toBe(1);
    expect(names(out.days[1])).toEqual([
      "09:30 MUSA Underwater Museum",
      "12:30 El Fish Fritanga",
      "13:50 Turtle Farm",
      "15:40 Playa Delfines",
      "18:00 Lorenzillo's",
    ]);
    expect(out.days[1].activities[1]).toMatchObject({
      type: "restaurant",
      duration_minutes: 60,
      location: "Hotel Zone",
      coordinates: { lat: 21.2072, lng: -86.7193 },
      estimated_cost: { amount: 25, currency: "USD" },
    });
    expect(out.days[0]).toEqual(plan()[0]);
    expect(out.days[2]).toEqual(plan()[2]);
  });

  it("follows that visit to the day it moved to, and starts after its visit ends there", () => {
    const moved = plan();
    const musa = middle(moved).shift()!;
    moved[2].activities = [{ ...musa, start_time: "09:00" }, stop("14:00", "Chichen Itza", "landmark", 120)];
    const out = withLunches(moved, wanted, { lunches: [fritanga] });
    expect(names(out.days[2])).toEqual(["09:00 MUSA Underwater Museum", "12:00 El Fish Fritanga", "14:00 Chichen Itza"]);
    expect(names(out.days[1])).toEqual(["12:30 Turtle Farm", "14:30 Playa Delfines", "18:00 Lorenzillo's"]);
  });

  it("is left out when another visit now starts between that one and lunch", () => {
    const moved = plan();
    middle(moved)[0] = { ...middle(moved)[0], start_time: "08:30", duration_minutes: 90 };
    middle(moved).splice(1, 0, stop("10:30", "Ixchel temple", "landmark", 60));
    // The museum now ends at ten, and the temple starts before lunch could.
    expect(outcome(withLunches(moved, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: { full: 1 } });
  });

  it("is left out when it is far from that visit, a place the plan holds, or not a real place, and says which", () => {
    const answered = (lunch: Record<string, unknown>) => outcome(withLunches(plan(), wanted, { lunches: [lunch] }));
    expect(answered({ ...fritanga, coordinates: { lat: 21.161, lng: -86.851 } })).toEqual({ added: 0, left: { far: 1 } });
    expect(answered({ ...fritanga, name: "Lorenzillo's" })).toEqual({ added: 0, left: { taken: 1 } });
    expect(answered({ ...fritanga, coordinates: { lat: 0, lng: 0 } })).toEqual({ added: 0, left: { unreal: 1 } });
    expect(answered({ ...fritanga, name: "" })).toEqual({ added: 0, left: { unreal: 1 } });
    // An answer for a day not asked about leaves the one asked about unanswered.
    expect(answered({ ...fritanga, n: 2 })).toEqual({ added: 0, left: { unanswered: 1 } });
    expect(answered(fritanga)).toEqual({ added: 1, left: {} });
  });

  it("goes on the day it was asked for when an earlier day holds the stop it follows too", () => {
    const twice = plan();
    twice[0].activities = [
      stop("09:30", "MUSA Underwater Museum", "attraction", 150, MUSA),
      stop("12:30", "La Habichuela", "restaurant"),
    ];
    const asked = daysWithoutLunch(twice, "Cancun");
    expect(asked.map((w) => w.date)).toEqual(["2027-03-11"]);
    const out = withLunches(twice, asked, { lunches: [fritanga] });
    expect(out.added).toBe(1);
    expect(names(out.days[1])).toContain("12:30 El Fish Fritanga");
    expect(names(out.days[0])).toEqual(names(twice[0]));
  });

  it("goes in after a ride that gets in by lunch, near the first place on arriving, and the day moves on", () => {
    const days = withArrival(arrivalDay());
    const wanted = daysWithoutLunch(days, "Cancun");
    const out = withLunches(days, wanted, { lunches: [aluxes] });
    expect(outcome(out)).toEqual({ added: 1, left: {} });
    // A quicker lunch on arriving, 45 minutes: the afternoon there is already planned.
    expect(names(out.days[1])).toEqual([
      "08:30 Bus to Tulum",
      "12:30 Taqueria Los Aluxes",
      "13:35 Tulum Ruins",
      "15:55 Gran Cenote",
      "19:00 Hartwood",
    ]);
    expect(out.days[1].activities[1]).toMatchObject({ type: "restaurant", duration_minutes: 45, coordinates: aluxes.coordinates });
    // Far from the first place on arriving (a hotel back in Cancun): left out, and said so.
    const far = { ...aluxes, coordinates: { lat: 21.1333, lng: -86.7466 } };
    expect(outcome(withLunches(days, wanted, { lunches: [far] }))).toEqual({ added: 0, left: { far: 1 } });
  });

  it("is left out when the visit it follows has left the plan or lost its pin, and says so", () => {
    const gone = plan();
    middle(gone).shift();
    expect(outcome(withLunches(gone, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: { gone: 1 } });
    const unpinned = plan();
    middle(unpinned)[0] = { ...middle(unpinned)[0], coordinates: undefined };
    expect(outcome(withLunches(unpinned, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: { unplaced: 1 } });
  });

  it("counts each day once: a second answer that fits fills it, and of two turned away the first says why", () => {
    const far = { ...fritanga, coordinates: { lat: 21.161, lng: -86.851 } };
    expect(outcome(withLunches(plan(), wanted, { lunches: [far, fritanga] }))).toEqual({ added: 1, left: {} });
    expect(outcome(withLunches(plan(), wanted, { lunches: [far, { ...fritanga, name: "Lorenzillo's" }] }))).toEqual({ added: 0, left: { far: 1 } });
  });

  it("adds up the days left without lunch by why, from two or more counts", () => {
    expect(lunchesLeftTogether({ far: 1 }, { far: 2, late: 1 }, {})).toEqual({ far: 3, late: 1 });
    expect(lunchesLeftTogether()).toEqual({});
  });

  it("is left out when the day eats at midday by now, the visit ends too late, or the day has no room", () => {
    const fed = plan();
    middle(fed).push(stop("13:00", "Lolo Lorena's", "restaurant", 60));
    // A day that eats at midday by now isn't one left without lunch.
    expect(outcome(withLunches(fed, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: {} });
    // A day with room left, and a lunch of its own by now.
    const lunched = plan();
    lunched[1].activities = [
      middle(plan())[0],
      stop("12:30", "Lolo Lorena's", "restaurant", 60),
      stop("14:30", "Turtle Farm", "nature", 90),
      stop("18:30", "Lorenzillo's", "restaurant"),
    ];
    expect(outcome(withLunches(lunched, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: {} });
    // The museum from noon to half past two: a visit over midday has its lunch there.
    const over = plan();
    middle(over)[0] = { ...middle(over)[0], start_time: "12:00" };
    expect(outcome(withLunches(over, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: {} });
    // From a quarter past twelve to a quarter past two: lunch would start after half past two.
    const late = plan();
    middle(late)[0] = { ...middle(late)[0], start_time: "12:15", duration_minutes: 120 };
    expect(outcome(withLunches(late, wanted, { lunches: [fritanga] }))).toEqual({ added: 0, left: { late: 1 } });
    const booked = plan();
    middle(booked)[2].locked = true;
    const out = withLunches(booked, wanted, { lunches: [fritanga] });
    expect(outcome(out)).toEqual({ added: 0, left: { full: 1 } });
    expect(out.days).toEqual(booked);
    expect(withLunches(plan(), wanted, {})).toEqual({ days: plan(), added: 0, left: { unanswered: 1 } });
  });
});

describe("the lunch question", () => {
  const wanted = daysWithoutLunch(plan(), "Cancun");

  it("says a ride day's lunch is on arriving, a short walk from the first place visited", () => {
    const q = lunchQuestion(daysWithoutLunch(withArrival(arrivalDay()), "Cancun"), { language: "en" });
    expect(q).toContain("1. Cancun, 2027-03-11: lunch at 12:30, on arriving, a short walk from Tulum Ruins (20.21480, -87.42900)");
    expect(q).not.toContain("after Bus to Tulum");
  });

  it("says each day's visit, its pin and lunch's time, the budget, the diets and the places the plan has", () => {
    const q = lunchQuestion(wanted, { language: "en", budgetTier: "budget", diets: ["vegetarian"], taken: ["Lorenzillo's", "La Habichuela"] });
    expect(q).toContain("1. Cancun, 2027-03-11: lunch at 12:30, after MUSA Underwater Museum (21.20630, -86.71810)");
    expect(q).toContain("inexpensive, where locals eat, with good choices for a vegetarian diet");
    expect(q).toContain("a local place rather than a fast-food chain");
    expect(q).toContain("None the plan already has: Lorenzillo's; La Habichuela.");
    expect(q).toContain("in English.");
  });

  it("says nothing of the plan's places to eat when it has none", () => {
    expect(lunchQuestion(wanted, { language: "es" })).not.toContain("None the plan already has");
    expect(lunchQuestion(wanted, { language: "es" })).toContain("mid-priced");
    expect(lunchQuestion(wanted, { language: "es" })).toContain("in Spanish.");
  });
});

// Puerto Morelos's reef, 47 km down the coast from where the Cancun days come back to: a morning out of town. Asked
// for a lunch a short walk from it, the model named one back in the city it was given, and both were turned away.
const REEF = at(20.8478, -86.8755);
const dayOut = (reef = REEF) => {
  const days = plan();
  days[1].activities = [
    stop("09:30", "Puerto Morelos Reef", "nature", 150, reef),
    stop("14:30", "Crococun Zoo", "park", 120, at(20.8711, -86.8697)),
    stop("18:00", "Lorenzillo's", "restaurant", 90, at(21.2585, -86.7487)),
  ];
  return days;
};

describe("a lunch after a visit out of town", () => {
  const lunchAt = (lat: number, lng: number) => ({ ...fritanga, name: "El Merkadito", coordinates: { lat, lng } });

  it("is asked for as one: how far out, and the nearest place to eat to it, not one back in the city", () => {
    const wanted = daysWithoutLunch(dayOut(), "Cancun");
    expect(wanted).toEqual([{ after: "Puerto Morelos Reef", at: REEF, date: "2027-03-11", city: "Cancun", time: "12:30", outOfTown: 47 }]);
    expect(lunchQuestion(wanted, { language: "en" }).split("\n")).toContain(
      "1. Cancun, 2027-03-11: lunch at 12:30, after Puerto Morelos Reef (20.84780, -86.87550), 47 km out of Cancun: " +
        "the nearest real place to eat to it, in the next village if none is closer, not one back in Cancun"
    );
    // A route's days are read by their own city's: where the Cancun days come back to, not the trip's.
    const labelled = dayOut().map((d) => ({ ...d, city: "Cancun" }));
    expect(daysWithoutLunch(labelled, "Riviera Maya")[0]).toMatchObject({ city: "Cancun", outOfTown: 47 });
    // The city's name, not its country, says where not to go back to.
    const abroad = daysWithoutLunch(dayOut(), "Cancun").map((w) => ({ ...w, city: "Cancun, Mexico" }));
    expect(lunchQuestion(abroad, { language: "en" })).toContain("47 km out of Cancun: the nearest real place to eat to it, in the next village if none is closer, not one back in Cancun\n");
  });

  it("is not, in town, nor past a day out's reach, where the day's city is a region or another place's label", () => {
    const inTown = daysWithoutLunch(plan(), "Cancun");
    expect(inTown[0].outOfTown).toBeUndefined();
    expect(lunchQuestion(inTown, { language: "en" }).split("\n")).toContain("1. Cancun, 2027-03-11: lunch at 12:30, after MUSA Underwater Museum (21.20630, -86.71810)");
    // 16 km out is out of town; 14 km isn't.
    expect(daysWithoutLunch(dayOut(at(21.1065, -86.74)), "Cancun")[0].outOfTown).toBe(16);
    expect(daysWithoutLunch(dayOut(at(21.124, -86.74)), "Cancun")[0].outOfTown).toBeUndefined();
    // Tulum's ruins, 136 km from these days' middle, aren't; 99 km south of it is still a day out.
    expect(daysWithoutLunch(withArrival(arrivalDay()), "Cancun")[0].outOfTown).toBeUndefined();
    expect(daysWithoutLunch(dayOut(at(20.36, -86.74)), "Cancun")[0].outOfTown).toBe(99);
  });

  it("takes the nearest village's restaurant, as far as the twenty minutes after the visit drive, and none back in town", () => {
    const wanted = daysWithoutLunch(dayOut(), "Cancun");
    // In the village, 9 km up the coast road: in, twenty minutes after the reef.
    const fed = withLunches(dayOut(), wanted, { lunches: [lunchAt(20.92, -86.84)] });
    expect(fed.added).toBe(1);
    expect(names(fed.days[1])).toEqual(["09:30 Puerto Morelos Reef", "12:30 El Merkadito", "14:30 Crococun Zoo", "18:00 Lorenzillo's"]);
    // 11.9 km away is in; 12.2 km isn't; back in Cancun, 35 km away, isn't.
    expect(withLunches(dayOut(), wanted, { lunches: [lunchAt(20.9548, -86.8755)] }).added).toBe(1);
    expect(withLunches(dayOut(), wanted, { lunches: [lunchAt(20.9575, -86.8755)] }).left).toEqual({ far: 1 });
    expect(withLunches(dayOut(), wanted, { lunches: [lunchAt(21.1619, -86.8515)] }).left).toEqual({ far: 1 });
    // In town a lunch is still a short walk from the visit: 5 km from the underwater museum is far.
    expect(withLunches(plan(), daysWithoutLunch(plan(), "Cancun"), { lunches: [lunchAt(21.2063, -86.67)] }).left).toEqual({ far: 1 });
  });
});

// As with dinners (lib/ai/dinners.ts), the answers vary, so the question is asked twice at once.
describe("the lunch question, asked", () => {
  const says = (lunches: unknown[]) => () =>
    Promise.resolve({ response: { text: () => JSON.stringify({ lunches }), usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 400 } } });
  const fails = () => () => Promise.reject(new Error("timeout"));
  const ask = () => {
    const wanted = daysWithoutLunch(plan(), "Cancun");
    return askForLunches(wanted, { language: "en" }).then(({ answer }) => withLunches(plan(), wanted, answer));
  };

  beforeEach(() => {
    vi.stubEnv("GOOGLE_AI_API_KEY", "test-key");
    generateContent.mockClear();
    answers = [];
  });

  it("is asked twice at once, and a day the first answer couldn't fill takes the second's lunch", async () => {
    answers = [says([{ ...fritanga, name: "Playa Delfines" }]), says([fritanga])];
    const { days, added } = await ask();
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(added).toBe(1);
    expect(names(days[1])).toContain("12:30 El Fish Fritanga");
  });

  it("keeps the first answer's lunch when both can go in", async () => {
    answers = [says([fritanga]), says([{ ...fritanga, name: "Mango Café" }])];
    const { days, added } = await ask();
    expect(added).toBe(1);
    expect(names(days[1]).join(" ")).not.toContain("Mango");
  });

  it("counts what both questions cost, and still fills the day when one fails", async () => {
    const wanted = daysWithoutLunch(plan(), "Cancun");
    answers = [says([fritanga]), fails()];
    const one = (await askForLunches(wanted, { language: "en" })).costUsd;
    answers = [says([fritanga]), says([fritanga])];
    const both = (await askForLunches(wanted, { language: "en" })).costUsd;
    expect(one).toBeGreaterThan(0);
    expect(both).toBeCloseTo(2 * one, 10);
    answers = [fails(), says([fritanga])];
    expect((await ask()).added).toBe(1);
    answers = [fails(), fails()];
    expect((await ask()).added).toBe(0);
  });

  it("isn't asked when no day needs lunch, or there is no key", async () => {
    expect(await askForLunches([], { language: "en" })).toEqual({ answer: {}, costUsd: 0 });
    vi.stubEnv("GOOGLE_AI_API_KEY", "");
    expect(await askForLunches(daysWithoutLunch(plan(), "Cancun"), { language: "en" })).toEqual({ answer: {}, costUsd: 0 });
    expect(generateContent).not.toHaveBeenCalled();
  });
});

describe("a lunch answer the model gets wrong", () => {
  it("is turned away whole when it isn't the shape asked for", () => {
    const wanted = daysWithoutLunch(plan(), "Cancun");
    const odd = { lunches: [{ ...fritanga, n: "1" }, null, { n: 1 }] } as unknown as LunchAnswer;
    expect(withLunches(plan(), wanted, odd).added).toBe(0);
  });
});
