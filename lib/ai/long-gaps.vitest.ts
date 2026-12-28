import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DinnerWanted } from "./dinners";
import { gapQuestion, longGaps, withGapsFilled, type GapAnswer, type LongGap } from "./long-gaps";
import { leftOut } from "./repeated-meals";

/**
 * A full day with fewer sights than its pace asks for, and three hours or more with nothing in them: the last sight
 * ends at three and dinner is at seven. One real place near the stop before goes in, if one can.
 */

type Stop = {
  start_time: string;
  name: string;
  type: string;
  duration_minutes?: number;
  coordinates?: { lat: number; lng: number };
  transport_mode?: "train" | "flight" | "bus" | "ferry" | "ground";
};
const stop = (start_time: string, name: string, type: string, lat: number, lng: number, duration_minutes = 90): Stop => ({
  start_time,
  name,
  type,
  duration_minutes,
  coordinates: { lat, lng },
});
// Tokyo, Monday 7 to Thursday 10 December 2026.
const day = (n: number, activities: Stop[], city?: string) => ({ day_number: n, date: `2026-12-0${6 + n}`, ...(city ? { city } : {}), activities });
// The first and last days have three free hours too, and keep them: arriving and leaving take their own time.
const arrival = day(1, [stop("13:00", "Shinjuku Gyoen", "park", 35.6852, 139.71), stop("19:00", "Omoide Yokocho", "restaurant", 35.6933, 139.6995)]);
const leaving = day(4, [stop("09:30", "Tsukiji Outer Market", "market", 35.6655, 139.7707), stop("14:00", "Sushi Dai", "restaurant", 35.6654, 139.7706, 60)]);
/** A Tuesday: two sights, lunch, then nothing from 15:00 to dinner at 19:00. */
const tuesday = () =>
  day(2, [
    stop("09:30", "Senso-ji", "temple", 35.7148, 139.7967),
    stop("12:00", "Asakusa Imahan", "restaurant", 35.7128, 139.7949, 60),
    stop("13:30", "Ueno Park", "park", 35.7148, 139.7745),
    stop("19:00", "Isegen", "restaurant", 35.6964, 139.7714),
  ]);
/** A Wednesday at its pace: three sights, no gap to fill whatever its hours. */
const wednesday = () =>
  day(3, [
    stop("09:30", "teamLab Planets", "museum", 35.6491, 139.7898),
    stop("12:00", "Odaiba Seaside Park", "park", 35.6297, 139.7741),
    stop("13:30", "Miraikan", "museum", 35.6192, 139.7768),
    stop("19:00", "Tsukishima Monja Street", "restaurant", 35.6637, 139.7826),
  ]);
const trip = () => [arrival, tuesday(), wednesday(), leaving];

describe("longGaps", () => {
  it("finds a middle day's three free hours before dinner on a day below its pace, looked for near the stop before", () => {
    const [gap, ...rest] = longGaps(trip(), "Tokyo, Japan", "moderate");
    expect(rest).toEqual([]);
    expect(gap).toMatchObject<Partial<LongGap>>({
      after: "Ueno Park",
      date: "2026-12-08",
      from: "15:00",
      to: "19:00",
      at: { lat: 35.7148, lng: 139.7745 },
      city: "Tokyo, Japan",
    });
    // Tokyo's December sun sets before half past four: no "sunset viewpoint" at six.
    expect(gap.sunset).toMatch(/^16:[0-3]\d$/);
  });

  it("leaves a day at its pace, the first and last days, and a relaxed trip's day of two sights", () => {
    // A third sight in the morning: the afternoon's gap is still there, but the day is at its pace.
    const atPace = trip();
    atPace[1].activities.unshift(stop("08:00", "Tsukiji Outer Market", "market", 35.6655, 139.7707, 60));
    expect(longGaps(atPace, "Tokyo, Japan", "moderate").map((g) => g.date)).toEqual([]);
    expect(longGaps(trip(), "Tokyo, Japan", "relaxed")).toEqual([]);
    // An active trip asks for four: the Wednesday's three sights are below it too.
    expect(longGaps(trip(), "Tokyo, Japan", "active").map((g) => g.date)).toEqual(["2026-12-08", "2026-12-09"]);
    // A pace nobody gave reads as moderate.
    expect(longGaps(trip(), "Tokyo, Japan", undefined).map((g) => g.date)).toEqual(["2026-12-08"]);
  });

  it("leaves gaps under three hours, ones that start before 11:00 or after 19:00, and a stop with no length", () => {
    const short = trip();
    short[1].activities[3] = { ...short[1].activities[3], start_time: "17:55" };
    expect(longGaps(short, "Tokyo, Japan", "moderate")).toEqual([]);
    const morning = trip();
    morning[1].activities = [stop("07:00", "Tsukiji Outer Market", "market", 35.6655, 139.7707, 60), stop("11:30", "Senso-ji", "temple", 35.7148, 139.7967)];
    expect(longGaps(morning, "Tokyo, Japan", "moderate")).toEqual([]);
    const night = trip();
    night[1].activities = [stop("18:00", "Senso-ji", "temple", 35.7148, 139.7967), stop("23:00", "Golden Gai", "bar", 35.6938, 139.7049)];
    expect(longGaps(night, "Tokyo, Japan", "moderate")).toEqual([]);
    const untimed = trip();
    delete untimed[1].activities[2].duration_minutes;
    expect(longGaps(untimed, "Tokyo, Japan", "moderate")).toEqual([]);
  });

  it("takes the day's longest gap when it has two", () => {
    const two = trip();
    two[1].activities = [
      stop("11:00", "Senso-ji", "temple", 35.7148, 139.7967, 60),
      stop("16:00", "Ueno Park", "park", 35.7148, 139.7745, 60),
      stop("20:00", "Isegen", "restaurant", 35.6964, 139.7714),
    ];
    expect(longGaps(two, "Tokyo, Japan", "moderate").map((g) => [g.after, g.from, g.to])).toEqual([["Senso-ji", "12:00", "16:00"]]);
  });

  it("leaves a day with a ride between cities or a new city's first day, and a gap next to a ride", () => {
    const hop = trip();
    hop[1].activities.unshift({ ...stop("07:00", "Train to Tokyo", "transport", 35.6812, 139.7671, 120), transport_mode: "train" });
    expect(longGaps(hop, "Tokyo, Japan", "moderate")).toEqual([]);
    const ride = trip();
    ride[1].activities[2] = stop("13:30", "Taxi to the hotel", "transport", 35.7148, 139.7745);
    expect(longGaps(ride, "Tokyo, Japan", "moderate")).toEqual([]);
    const cities = [
      day(1, arrival.activities, "Kyoto"),
      day(2, tuesday().activities, "Tokyo"),
      day(3, wednesday().activities, "Tokyo"),
      day(4, leaving.activities, "Tokyo"),
    ];
    expect(longGaps(cities, "Kyoto & Tokyo", "moderate")).toEqual([]);
    cities[2].activities = tuesday().activities;
    expect(longGaps(cities, "Kyoto & Tokyo", "moderate").map((g) => [g.date, g.city])).toEqual([["2026-12-09", "Tokyo"]]);
  });

  it("finds every full day's gap on a long trip, to one place or through several", () => {
    const long = [arrival, tuesday(), tuesday(), tuesday(), tuesday(), leaving].map((d, i) => ({ ...d, day_number: i + 1, date: `2026-12-${String(7 + i).padStart(2, "0")}` }));
    expect(longGaps(long, "Tokyo, Japan", "moderate").map((g) => g.date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"]);
    const through = long.map((d, i) => ({ ...d, city: i < 3 ? "Tokyo" : "Kyoto" }));
    expect(longGaps(through, "Tokyo & Kyoto", "moderate").map((g) => g.date)).toEqual(["2026-12-08", "2026-12-09", "2026-12-11"]);
  });
});

describe("longGaps with the dinners still to come", () => {
  /**
   * The gaps are asked for beside the dinners, so the plan isn't slower: they are looked for on the days as they will
   * be once the dinners are in. A day that ends at lunch has no gap as the model wrote it, then gets dinner at its hour
   * and five empty hours; the plan's own dinner at 19:30 in Spain moves to 20:30 and opens a gap of its own.
   */
  /** A Tuesday that ends at three: the dinner step gives it dinner later (lib/ai/dinners.ts). */
  const endsAtThree = () =>
    day(2, [
      stop("09:30", "Senso-ji", "temple", 35.7148, 139.7967),
      stop("12:00", "Asakusa Imahan", "restaurant", 35.7128, 139.7949, 60),
      stop("13:30", "Ueno Park", "park", 35.7148, 139.7745),
    ]);
  const dinnerAfter = (after: string, date: string, from: number): DinnerWanted => ({
    after,
    at: { lat: 35.7148, lng: 139.7745 },
    date,
    city: "Tokyo, Japan",
    hours: { from, by: 21 * 60 },
  });
  // Madrid, three days: on the middle one the palace ends at 17:00 and the plan's own dinner is at 19:30.
  const madrid = () => [
    day(1, [stop("16:00", "Retiro Park", "park", 40.4153, -3.6844), stop("20:30", "Sobrino de Botín", "restaurant", 40.4141, -3.7079)]),
    day(2, [
      stop("10:00", "Museo del Prado", "museum", 40.4138, -3.6921, 150),
      stop("13:00", "Mercado de San Miguel", "restaurant", 40.4154, -3.7088, 60),
      stop("14:30", "Royal Palace of Madrid", "landmark", 40.418, -3.7143, 150),
      stop("19:30", "Casa Lucio", "restaurant", 40.4119, -3.7093),
    ]),
    day(3, [stop("10:00", "Museo Reina Sofía", "museum", 40.4086, -3.6943), stop("13:30", "Lhardy", "restaurant", 40.4167, -3.7019, 60)]),
  ];

  it("finds the free hours of a day that ends at lunch, up to the dinner still to come at its hour", () => {
    const days = [arrival, endsAtThree(), wednesday(), leaving];
    // As written the day ends at 15:00 with nothing after it: no gap.
    expect(longGaps(days, "Tokyo, Japan", "moderate")).toEqual([]);
    const [gap, ...rest] = longGaps(days, "Tokyo, Japan", "moderate", {
      dinners: [dinnerAfter("Ueno Park", "2026-12-08", 18 * 60 + 30)],
      early: false,
    });
    expect(rest).toEqual([]);
    expect(gap).toMatchObject<Partial<LongGap>>({ after: "Ueno Park", date: "2026-12-08", from: "15:00", to: "18:30" });
  });

  it("leaves the days as they were: the dinner to come is only looked at", () => {
    const days = [arrival, endsAtThree(), wednesday(), leaving];
    const before = JSON.stringify(days);
    longGaps(days, "Tokyo, Japan", "moderate", { dinners: [dinnerAfter("Ueno Park", "2026-12-08", 18 * 60 + 30)], early: false });
    expect(JSON.stringify(days)).toBe(before);
  });

  it("leaves a day no dinner is coming to, one whose dinner comes for another day, and one whose dinner is near", () => {
    const days = [arrival, endsAtThree(), wednesday(), leaving];
    expect(longGaps(days, "Tokyo, Japan", "moderate", { dinners: [], early: false })).toEqual([]);
    // Asked for the Wednesday: the Tuesday's last stop has the same name, not the same date.
    expect(longGaps(days, "Tokyo, Japan", "moderate", { dinners: [dinnerAfter("Ueno Park", "2026-12-09", 18 * 60 + 30)], early: false })).toEqual(
      []
    );
    // From 15:00 to dinner at 17:30 is two and a half hours: not a gap.
    expect(longGaps(days, "Tokyo, Japan", "moderate", { dinners: [dinnerAfter("Ueno Park", "2026-12-08", 17 * 60 + 30)], early: false })).toEqual(
      []
    );
  });

  it("sees the plan's own dinner where it will be, at the local hour: 19:30 in Madrid is 20:30", () => {
    // 17:00 to 19:30 is under three hours.
    expect(longGaps(madrid(), "Madrid, Spain", "moderate")).toEqual([]);
    const [gap] = longGaps(madrid(), "Madrid, Spain", "moderate", { dinners: [], early: false });
    expect(gap).toMatchObject<Partial<LongGap>>({ after: "Royal Palace of Madrid", date: "2026-12-08", from: "17:00", to: "20:30" });
    // A family that eats early keeps its 19:30 dinner (lib/ai/meal-hours.ts): no gap.
    expect(longGaps(madrid(), "Madrid, Spain", "moderate", { dinners: [], early: true })).toEqual([]);
  });

  it("is looked for that way by both plan routes", () => {
    for (const file of ["app/api/ai/generate/route.ts", "app/api/ai/generate/stream/route.ts"]) {
      const calls = readFileSync(join(process.cwd(), file), "utf8").match(/longGaps\([^;]*;/g) ?? [];
      expect(calls.length, file).toBe(1);
      expect(calls[0], file).toMatch(/dinners: dinnersWanted,\s*early: eatsEarly\(params\)/);
    }
  });
});

describe("gapQuestion", () => {
  it("asks for three real places per gap, near the stop named, open for the whole visit, the sunset given", () => {
    const wanted = longGaps(trip(), "Tokyo, Japan", "moderate");
    const q = gapQuestion(wanted, { language: "it", taken: ["Senso-ji", "Ueno Park"] });
    expect(q).toContain("It already has these places: Senso-ji; Ueno Park.");
    expect(q).toMatch(/1\. Tokyo, Japan, Tuesday 2026-12-08, free from 15:00 to 19:00 \(the sun sets at 16:\d\d\), near Ueno Park \(35\.71480, 139\.77450\)/);
    expect(q).toContain("three real places");
    expect(q).toContain("open for the whole visit");
    expect(q).toContain("in Italian");
    expect(q).not.toContain("asked for this change");
  });

  it("gives what the traveller asked for, on one line and cut short", () => {
    const q = gapQuestion(longGaps(trip(), "Tokyo, Japan", "moderate"), { language: "en", asked: `no temples,\n fun for the kids ${"x".repeat(400)}` });
    expect(q).toContain(`The traveller asked for this change to the trip: "no temples, fun for the kids ${"x".repeat(271)}". Every place must suit it, and none be of a kind they want less of.`);
  });
});

describe("withGapsFilled", () => {
  const offer = (name: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
    name,
    description: "Lanterns and street food stalls under the tracks.",
    location: "Ueno",
    coordinates: { lat, lng },
    type: "market",
    minutes: 90,
    ...extra,
  });
  const fill = (days: ReturnType<typeof trip>, places: unknown[], destination = "Tokyo, Japan") => {
    const wanted = longGaps(days, destination, "moderate");
    const answer: GapAnswer = { gaps: [{ n: 1, places }] };
    return withGapsFilled(days, wanted, answer);
  };

  it("puts the first offer that can go in half an hour after the stop before, for its minutes, its kind kept", () => {
    const { days, filled } = fill(trip(), [offer("Ameyoko", 35.7101, 139.7745)]);
    expect(filled).toBe(1);
    const tue = days[1].activities;
    expect(tue.map((s) => `${s.start_time} ${s.name}`)).toEqual(["09:30 Senso-ji", "12:00 Asakusa Imahan", "13:30 Ueno Park", "15:30 Ameyoko", "19:00 Isegen"]);
    expect(tue[3]).toMatchObject({ duration_minutes: 90, type: "market", time_slot: "afternoon", coordinates: { lat: 35.7101, lng: 139.7745 } });
    // The other days as they were.
    expect(days[2]).toEqual(trip()[2]);
  });

  it("passes over an offer far from the stop before, one the plan already has, and one no place", () => {
    const { days } = fill(trip(), [
      offer("Yokohama Chinatown", 35.4437, 139.6455),
      offer("Senso-ji Temple", 35.7148, 139.7967),
      { name: "Somewhere", description: "" },
      offer("Ameyoko", 35.7101, 139.7745),
    ]);
    // Three offers are read, best first: the fourth is never reached.
    expect(days[1].activities.map((s) => s.name)).toEqual(["Senso-ji", "Asakusa Imahan", "Ueno Park", "Isegen"]);
    const { days: next } = fill(trip(), [offer("Yokohama Chinatown", 35.4437, 139.6455), offer("Senso-ji Temple", 35.7148, 139.7967), offer("Ameyoko", 35.7101, 139.7745)]);
    expect(next[1].activities.map((s) => s.name)).toContain("Ameyoko");
    // Within 5 km of the stop before is near: Akihabara is 2.5 km from Ueno Park.
    expect(fill(trip(), [offer("Akihabara Electric Town", 35.6984, 139.7731, { type: "shopping" })]).filled).toBe(1);
    // A name of kind and city words only is told by its whole name: the plan's own museum isn't offered again.
    const museumDay = trip();
    museumDay[2].activities[2] = stop("13:30", "Tokyo National Museum", "museum", 35.7188, 139.7765);
    const again = fill(museumDay, [offer("Tokyo National Museum", 35.7188, 139.7765, { type: "museum" }), offer("Ameyoko", 35.7101, 139.7745)]);
    expect(again.days[1].activities.map((s) => s.name)).toContain("Ameyoko");
    expect(again.days[1].activities.map((s) => s.name)).not.toContain("Tokyo National Museum");
  });

  it("takes a second answer's place for a stretch the first couldn't fill, and keeps the first's when it went in", () => {
    const twice = (first: unknown[], second: unknown[]) => {
      const days = trip();
      return withGapsFilled(days, longGaps(days, "Tokyo, Japan", "moderate"), { gaps: [{ n: 1, places: first }, { n: 1, places: second }] });
    };
    // The first answer named a place too far from the stop before: the second's goes in.
    const far = twice([offer("Yokohama Chinatown", 35.4437, 139.6455)], [offer("Ameyoko", 35.7101, 139.7745)]);
    expect(far.filled).toBe(1);
    expect(far.days[1].activities.map((s) => s.name)).toContain("Ameyoko");
    // Both could: the first's stays, and the stretch is filled once.
    const both = twice([offer("Ameyoko", 35.7101, 139.7745)], [offer("Akihabara Electric Town", 35.6984, 139.7731, { type: "shopping" })]);
    expect(both.filled).toBe(1);
    expect(both.days[1].activities.map((s) => s.name)).toEqual(["Senso-ji", "Asakusa Imahan", "Ueno Park", "Ameyoko", "Isegen"]);
  });

  it("passes over a listed place shut that day or open too short for the visit", () => {
    const museum = (minutes: number) => offer("Tokyo National Museum", 35.7188, 139.7765, { type: "museum", minutes });
    // Tuesday: open to 17:00, so 15:30 to 17:00 fits and 15:30 to 17:30 doesn't.
    expect(fill(trip(), [museum(90)]).days[1].activities.map((s) => s.name)).toContain("Tokyo National Museum");
    expect(fill(trip(), [museum(120), offer("Ameyoko", 35.7101, 139.7745)]).days[1].activities.map((s) => s.name)).toEqual([
      "Senso-ji",
      "Asakusa Imahan",
      "Ueno Park",
      "Ameyoko",
      "Isegen",
    ]);
    // Moved to Tuesday 15 December, a day the museum is shut.
    const shut = trip().map((d) => ({ ...d, date: `2026-12-${String(13 + d.day_number).padStart(2, "0")}` }));
    expect(fill(shut, [museum(90)]).filled).toBe(0);
  });

  it("keeps the visit between 45 and 120 minutes, ending half an hour before the next stop at the latest", () => {
    expect(fill(trip(), [offer("Ameyoko", 35.7101, 139.7745, { minutes: 300 })]).days[1].activities[3].duration_minutes).toBe(120);
    expect(fill(trip(), [offer("Ameyoko", 35.7101, 139.7745, { minutes: 20 })]).days[1].activities[3].duration_minutes).toBe(45);
    expect(fill(trip(), [offer("Ameyoko", 35.7101, 139.7745, { minutes: "an hour" })]).days[1].activities[3].duration_minutes).toBe(90);
    // Dinner at 18:00: three hours from 15:00, room from 15:30 to 17:30.
    const early = trip();
    early[1].activities[3] = { ...early[1].activities[3], start_time: "18:00" };
    expect(fill(early, [offer("Ameyoko", 35.7101, 139.7745, { minutes: 120 })]).days[1].activities[3]).toMatchObject({ start_time: "15:30", duration_minutes: 120 });
    // A stop ending off the five-minute marks: the visit starts and lasts on them, inside the room left.
    const odd = trip();
    odd[1].activities[2] = { ...odd[1].activities[2], start_time: "13:32" };
    odd[1].activities[3] = { ...odd[1].activities[3], start_time: "18:02" };
    expect(fill(odd, [offer("Ameyoko", 35.7101, 139.7745, { minutes: 120 })]).days[1].activities[3]).toMatchObject({ start_time: "15:35", duration_minutes: 115 });
    const tight = trip();
    tight[1].activities[3] = { ...tight[1].activities[3], start_time: "18:00" };
    const wanted = longGaps(tight, "Tokyo, Japan", "moderate");
    // Something else took the late afternoon meanwhile: under three hours left, the gap stays as it is now.
    tight[1].activities.splice(3, 0, stop("17:00", "Ueno Zoo", "park", 35.7164, 139.7713, 60));
    expect(withGapsFilled(tight, wanted, { gaps: [{ n: 1, places: [offer("Ameyoko", 35.7101, 139.7745)] }] }).filled).toBe(0);
  });

  it("finds the day by its stop when the closing-day order moved it, and leaves it on the trip's first or last day", () => {
    const days = trip();
    const wanted = longGaps(days, "Tokyo, Japan", "moderate");
    const answer: GapAnswer = { gaps: [{ n: 1, places: [offer("Ameyoko", 35.7101, 139.7745)] }] };
    const swapped = [days[0], { ...days[2], date: days[1].date }, { ...days[1], date: days[2].date }, days[3]];
    const moved = withGapsFilled(swapped, wanted, answer);
    expect(moved.filled).toBe(1);
    expect(moved.days[2].activities.map((s) => s.name)).toContain("Ameyoko");
    const toTheEnd = [days[0], days[2], days[3], days[1]];
    expect(withGapsFilled(toTheEnd, wanted, answer).filled).toBe(0);
  });

  it("says why each stretch asked about keeps its free hours: its first answer's first offer turned away, or none", () => {
    const left = (answers: unknown[][], days = trip()) => {
      const wanted = longGaps(days, "Tokyo, Japan", "moderate");
      return leftOut(wanted, withGapsFilled(days, wanted, { gaps: answers.map((places) => ({ n: 1, places })) }));
    };
    expect(left([])).toEqual({ unanswered: 1 });
    expect(left([[]])).toEqual({ unanswered: 1 });
    expect(left([[{ name: "Somewhere", description: "" }]])).toEqual({ unreal: 1 });
    // A name of words any place could have names nowhere.
    expect(left([[offer("free time", 35.7101, 139.7745)]])).toEqual({ unreal: 1 });
    expect(left([[offer("Yokohama Chinatown", 35.4437, 139.6455)]])).toEqual({ far: 1 });
    expect(left([[offer("Senso-ji Temple", 35.7148, 139.7967)]])).toEqual({ taken: 1 });
    // Moved to Tuesday 15 December, a day the museum is shut.
    const shut = trip().map((d) => ({ ...d, date: `2026-12-${String(13 + d.day_number).padStart(2, "0")}` }));
    expect(left([[offer("Tokyo National Museum", 35.7188, 139.7765, { type: "museum" })]], shut)).toEqual({ shut: 1 });
    // The answer's first offer is its reason, whatever the others were.
    expect(left([[offer("Senso-ji Temple", 35.7148, 139.7967), offer("Yokohama Chinatown", 35.4437, 139.6455)]])).toEqual({ taken: 1 });
    // The first answer turned away for a stretch is its reason; one that goes in after it leaves nothing to say.
    const far = [offer("Yokohama Chinatown", 35.4437, 139.6455)];
    expect(left([far, [offer("Senso-ji Temple", 35.7148, 139.7967)]])).toEqual({ far: 1 });
    expect(left([far, [offer("Ameyoko", 35.7101, 139.7745)]])).toEqual({});
  });

  it("says a stretch under three hours by now, or no longer between two stops of a full day, stays for that", () => {
    const days = trip();
    const wanted = longGaps(days, "Tokyo, Japan", "moderate");
    const answer: GapAnswer = { gaps: [{ n: 1, places: [offer("Ameyoko", 35.7101, 139.7745)] }] };
    const left = (from: ReturnType<typeof trip>) => leftOut(wanted, withGapsFilled(from, wanted, answer));
    expect(left(days)).toEqual({});
    // Something else took the late afternoon meanwhile.
    const taken = trip();
    taken[1].activities.splice(3, 0, stop("17:00", "Ueno Zoo", "park", 35.7164, 139.7713, 60));
    expect(left(taken)).toEqual({ short: 1 });
    // Its day moved to the trip's end, or no stop after it now.
    expect(left([days[0], days[2], days[3], days[1]])).toEqual({ gone: 1 });
    const open = trip();
    open[1].activities.pop();
    expect(left(open)).toEqual({ gone: 1 });
  });

  it("takes a sight's kind only: a meal, a bar or an unknown kind is an attraction", () => {
    expect(fill(trip(), [offer("Ameyoko", 35.7101, 139.7745, { type: "restaurant" })]).days[1].activities[3].type).toBe("attraction");
    expect(fill(trip(), [offer("Ameyoko", 35.7101, 139.7745, { type: "viewpoint" })]).days[1].activities[3].type).toBe("attraction");
    expect(fill(trip(), [offer("Ameyoko", 35.7101, 139.7745, { type: "park" })]).days[1].activities[3].type).toBe("park");
  });

  it("does nothing with no answer, an unknown gap number, or places that aren't a list", () => {
    const days = trip();
    const wanted = longGaps(days, "Tokyo, Japan", "moderate");
    expect(withGapsFilled(days, wanted, {})).toEqual({ days, filled: 0, done: [], reasons: new Map() });
    expect(withGapsFilled(days, wanted, { gaps: [{ n: 2, places: [offer("Ameyoko", 35.7101, 139.7745)] }] }).filled).toBe(0);
    expect(withGapsFilled(days, wanted, { gaps: [{ n: 1, places: "Ameyoko" }] }).filled).toBe(0);
  });
});
