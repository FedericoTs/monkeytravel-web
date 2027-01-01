/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";

const generateContent = vi.fn();
vi.mock("@/lib/ai/gemini-call", () => ({
  genAI: { getGenerativeModel: () => ({ generateContent: (prompt: unknown) => generateContent(prompt) }) },
  withTimeout: <T,>(p: Promise<T>) => p,
}));
vi.mock("@/lib/ai/gemini-cost", () => ({ geminiCostUsd: () => 0.0002, recordGeminiUsage: () => {} }));

const { askForMoves, baseMoves, withMoveRides } = await import("./base-moves");

type At = [number, number];
const ISTANBUL: At = [41.006, 28.977];
const GOREME: At = [38.643, 34.829];
const ANTALYA: At = [36.885, 30.704];
const stop = (start_time: string, name: string, type: string, [lat, lng]: At, location: string, duration_minutes = 90) => ({
  name, type, start_time, duration_minutes, location, time_slot: "morning", coordinates: { lat, lng },
});
type Stop = ReturnType<typeof stop>;
const istanbul = (n: number) => [
  stop("09:30", `Mosque ${n}`, "landmark", ISTANBUL, "Fatih"),
  stop("12:30", `Kebab ${n}`, "restaurant", ISTANBUL, "Fatih", 60),
  stop("14:30", `Bazaar ${n}`, "market", ISTANBUL, "Fatih"),
];
const cappadocia = (n: number) => [
  stop("09:00", `Valley ${n}`, "nature", GOREME, "Goreme"),
  stop("12:30", `Testi ${n}`, "restaurant", GOREME, "Goreme", 60),
  stop("15:00", `Rock church ${n}`, "landmark", GOREME, "Goreme"),
];
const antalya = (n: number) => [stop("10:00", `Old town ${n}`, "landmark", ANTALYA, "Kaleici"), stop("14:00", `Beach ${n}`, "beach", ANTALYA, "Kaleici")];
const trip = (...days: Stop[][]) => days.map((activities, i) => ({ day_number: i + 1, date: `2027-05-${String(i + 1).padStart(2, "0")}`, activities })) as unknown as ItineraryDay[];
const turkey = () => trip(istanbul(1), istanbul(2), cappadocia(3), cappadocia(4), antalya(5));
const opts = { destination: "Turkey", language: "en" as const, currency: "USD" };
const names = (day: ItineraryDay) => day.activities.map((a) => `${a.start_time} ${a.name}`);
const answer = (hops: unknown) => ({ response: { text: () => JSON.stringify({ hops }), usageMetadata: {} } });

beforeEach(() => {
  process.env.GOOGLE_AI_API_KEY = "test-key";
  generateContent.mockReset();
});
afterEach(() => {
  delete process.env.GOOGLE_AI_API_KEY;
});

describe("the moves of a trip planned as one place", () => {
  it("are the days that begin at a new base, each side by its sights", () => {
    expect(baseMoves(turkey()).map((m) => [m.before, m.after])).toEqual([
      [["Mosque 2", "Bazaar 2"], ["Valley 3", "Rock church 3"]],
      [["Valley 4", "Rock church 4"], ["Old town 5", "Beach 5"]],
    ]);
  });

  it("are none on a trip in one place, nor for a day out and back", () => {
    expect(baseMoves(trip(istanbul(1), istanbul(2), istanbul(3)))).toEqual([]);
    expect(baseMoves(trip(istanbul(1), cappadocia(2), istanbul(3)))).toEqual([]);
  });

  it("count a stay of two days and the way back from it", () => {
    expect(baseMoves(trip(istanbul(1), cappadocia(2), cappadocia(3), istanbul(4)))).toHaveLength(2);
  });

  it("leave a move that has its ride, on the day or the evening before", () => {
    const bus = { ...stop("08:00", "Bus to Goreme", "transport", GOREME, "Fatih"), transport_mode: "bus" };
    expect(baseMoves(trip(istanbul(1), [bus, ...cappadocia(2)], cappadocia(3)))).toEqual([]);
    expect(baseMoves(trip([...istanbul(1), { ...bus, start_time: "22:00" }], cappadocia(2), cappadocia(3)))).toEqual([]);
    // Pinned at the station it leaves from, the evening still ends at the old base.
    const night = { ...bus, start_time: "22:00", coordinates: { lat: ISTANBUL[0], lng: ISTANBUL[1] } };
    expect(baseMoves(trip([...istanbul(1), night], cappadocia(2), cappadocia(3)))).toEqual([]);
  });

  it("count one whose only ride is a cable car, or comes after the first stop there", () => {
    const ropeway = stop("08:30", "Goreme Ropeway", "transport", GOREME, "Goreme", 45);
    const evening = stop("18:00", "Bus to Kayseri", "transport", GOREME, "Goreme", 60);
    const bus = stop("07:00", "Night bus from Istanbul", "transport", ISTANBUL, "Fatih", 60);
    const moves = (...days: Stop[][]) => baseMoves(trip(...days)).length;
    expect(moves(istanbul(1), [ropeway, ...cappadocia(2)])).toBe(1);
    expect(moves(istanbul(1), [...cappadocia(2), evening])).toBe(1);
    expect(moves(istanbul(1), [bus, ropeway, ...cappadocia(2)])).toBe(0);
    expect(moves([...istanbul(1), stop("19:00", "Galata funicular", "transport", ISTANBUL, "Galata", 20)], cappadocia(2))).toBe(1);
    // A coffee with no place on the map before the bus says nothing of where they are.
    expect(moves(istanbul(1), [{ ...stop("06:30", "Coffee", "cafe", GOREME, ""), coordinates: { lat: 0, lng: 0 } }, { ...bus, coordinates: ropeway.coordinates }, ...cappadocia(2)])).toBe(0);
    expect(moves(istanbul(1), [stop("06:30", "Breakfast", "cafe", ISTANBUL, "Fatih"), bus, ...cappadocia(2)])).toBe(0);
  });

  it("count one after a day whose own ride brought them there, or took them out and back", () => {
    const bus = { ...stop("08:00", "Bus to Goreme", "transport", GOREME, "Fatih"), transport_mode: "bus" };
    expect(baseMoves(trip(istanbul(1), [bus, ...cappadocia(2)], antalya(3))).map((m) => m.after)).toEqual([["Old town 3", "Beach 3"]]);
    const back = { ...bus, name: "Bus back", start_time: "18:00" };
    const evening = stop("20:00", "Hot stone", "restaurant", GOREME, "Goreme");
    expect(baseMoves(trip([bus, ...cappadocia(1), back, evening], antalya(2), antalya(3)))).toHaveLength(1);
    expect(baseMoves(trip([bus, ...cappadocia(1), back], antalya(2), antalya(3)))).toEqual([]);
  });

  it("leave a day that begins at the old base, or ends at the new one", () => {
    expect(baseMoves(trip(istanbul(1), [stop("08:00", "Last mosque", "landmark", ISTANBUL, "Fatih"), ...cappadocia(2)], cappadocia(3)))).toEqual([]);
    expect(baseMoves(trip([...istanbul(1), stop("20:00", "Hot stone", "restaurant", GOREME, "Goreme")], cappadocia(2), cappadocia(3)))).toEqual([]);
  });
});

describe("the question about them", () => {
  it("names the places on each side, and reads the towns and the way by number", async () => {
    generateContent.mockResolvedValueOnce(
      answer([
        { n: 2, from: "Göreme", to: "Antalya", mode: "plane", minutes: 70 },
        { n: 1, from: "Istanbul, Turkey", to: "Göreme", mode: "flight", minutes: 80 },
      ])
    );
    const asked = await askForMoves(baseMoves(turkey()), opts);
    const question = generateContent.mock.calls[0][0] as string;
    expect(question).toContain("1. from Mosque 2, Bazaar 2 (41.006, 28.977) to Valley 3, Rock church 3 (38.643, 34.829)");
    expect(question).toContain("in English");
    expect(question).toContain("Answer train only where most travellers do take it");
    expect(question).toContain("more than about 6 hours");
    expect(asked).toEqual({
      answers: [{ from: "Istanbul", to: "Göreme", hop: { mode: "flight", minutes: 80 } }, { from: "Göreme", to: "Antalya" }],
      costUsd: 0.0002,
    });
  });

  it("leaves out one town named twice, or none", async () => {
    generateContent.mockResolvedValueOnce(answer([{ n: 1, from: "Göreme", to: "göreme", mode: "bus", minutes: 60 }, { n: 2, from: "", to: "Antalya", mode: "bus", minutes: 60 }]));
    expect((await askForMoves(baseMoves(turkey()), opts)).answers).toEqual([undefined, undefined]);
  });

  it("isn't asked with no move or no key, and a failure leaves no answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await askForMoves([], opts)).toEqual({ answers: [], costUsd: 0 });
    generateContent.mockRejectedValueOnce(new Error("overloaded"));
    expect(await askForMoves(baseMoves(turkey()), opts)).toEqual({ answers: [], costUsd: 0 });
    delete process.env.GOOGLE_AI_API_KEY;
    expect(await askForMoves(baseMoves(turkey()), opts)).toEqual({ answers: [], costUsd: 0 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});

describe("the morning of a move", () => {
  const known = [
    { from: "Istanbul", to: "Göreme", hop: { mode: "flight" as const, minutes: 80 } },
    { from: "Göreme", to: "Antalya", hop: { mode: "bus" as const, minutes: 540 } },
  ];

  it("gets the ride, its stops after it, and a sight it pushes out goes to the other day there", () => {
    const { days, found, added } = withMoveRides(turkey(), baseMoves(turkey()), known, opts);
    expect([found, added]).toEqual([2, 2]);
    expect(days[2].activities[0]).toMatchObject({ name: "Flight to Göreme", type: "transport", transport_mode: "flight" });
    expect(days[2].activities[0].description).toContain("from Istanbul to Göreme");
    expect(days[4].activities[0].name).toContain("Antalya");
    // Every sight of Cappadocia is still in the plan, once, and Istanbul is as it was.
    const sights = days.flatMap((d) => d.activities).map((a) => a.name).filter((n) => /^(Valley|Rock church)/.test(n));
    expect(sights.sort()).toEqual(["Rock church 3", "Rock church 4", "Valley 3", "Valley 4"]);
    expect(days.slice(0, 2)).toEqual(turkey().slice(0, 2));
    for (const day of days) expect(names(day)).toEqual([...names(day)].sort());
  });

  it("puts a long sight the ride leaves no room for on the next day there", () => {
    const long = trip(istanbul(1), [stop("09:00", "Valley 2", "nature", GOREME, "Goreme", 120), ...cappadocia(2).slice(1)], antalya(3).map((a) => ({ ...a, coordinates: { lat: GOREME[0], lng: GOREME[1] } })));
    const { days } = withMoveRides(long, baseMoves(long), known, opts);
    expect(days[1].activities.map((a) => a.name)).not.toContain("Valley 2");
    expect(days[2].activities.map((a) => a.name)).toContain("Valley 2");
  });

  it("keeps a sight there, right after getting in, when the days until the next move are at another town", () => {
    // Piazza Armerina, then Noto, 84 km on: too near for a card, too far for a sight between two of Noto's.
    const [PALERMO, ARMERINA, NOTO]: At[] = [[38.116, 13.361], [37.384, 14.369], [36.891, 15.07]];
    const known = [{ from: "Palermo", to: "Piazza Armerina", hop: { mode: "bus" as const, minutes: 130 } }];
    const sicily = (...more: Stop[][]) => trip(
      [stop("10:00", "Palace", "landmark", PALERMO, "Palermo"), stop("15:00", "Market", "market", PALERMO, "Palermo")],
      [stop("10:00", "Mosaics", "landmark", ARMERINA, "Piazza Armerina", 120), stop("13:00", "Trattoria", "restaurant", ARMERINA, "Piazza Armerina", 60), stop("15:00", "Castle", "landmark", ARMERINA, "Piazza Armerina")],
      [stop("09:00", "Cathedral", "landmark", NOTO, "Noto"), stop("13:00", "Granita", "cafe", NOTO, "Noto", 45), stop("15:00", "Balconies", "landmark", NOTO, "Noto", 60)],
      ...more,
    );
    expect(baseMoves(sicily())).toHaveLength(1);
    const { days } = withMoveRides(sicily(), baseMoves(sicily()), known, { ...opts, destination: "Sicily, Italy" });
    expect(days[1].activities.map((a) => a.name).slice(1)).toEqual(["Mosaics", "Trattoria", "Castle"]);
    expect(names(days[1])).toEqual([...names(days[1])].sort());
    expect(days[2]).toEqual(sicily()[2]);
    // Half an hour from the station to the first sight.
    const [ride, first] = days[1].activities.map((a) => Number(a.start_time.slice(0, 2)) * 60 + Number(a.start_time.slice(3)));
    expect(first).toBe(ride + days[1].activities[0].duration_minutes + 30);
    // Back there later, the sight goes to that day, and the ones between stay as they were.
    const back = () => sicily([stop("10:00", "Gardens", "park", ARMERINA, "Piazza Armerina", 60), stop("13:00", "Osteria", "restaurant", ARMERINA, "Piazza Armerina", 60)]);
    const later = withMoveRides(back(), baseMoves(back()), known, { ...opts, destination: "Sicily, Italy" }).days;
    expect(later[2]).toEqual(sicily()[2]);
    expect(later[3].activities.map((a) => a.name)).toEqual(expect.arrayContaining(["Gardens", "Osteria", "Mosaics"]));
  });

  it("without an answer goes to the first stop's area, estimated from the distance", () => {
    const { days } = withMoveRides(turkey(), baseMoves(turkey()), [], { ...opts, language: "es" });
    expect(days[2].activities[0].name).toMatch(/ a Goreme$/);
    expect(days[2].activities[0].description).toContain("de Fatih a Goreme");
  });

  it("finds its answer by the two bases when the days changed places since", () => {
    const now = trip(istanbul(1), antalya(2), antalya(3), cappadocia(4), cappadocia(5));
    const asked = baseMoves(trip(antalya(1), cappadocia(2), cappadocia(3), istanbul(4), istanbul(5), antalya(6), antalya(7)));
    const { days } = withMoveRides(now, asked, [{ from: "Antalya", to: "Göreme" }, { from: "Göreme", to: "Istanbul" }, { from: "Istanbul", to: "Antalya" }], opts);
    expect(days[1].activities[0].description).toContain("from Istanbul to Antalya");
    expect(days[3].activities[0].description).toContain("from Antalya to Göreme");
  });

  it("leaves a trip in one place as it was", () => {
    const days = trip(istanbul(1), istanbul(2));
    expect(withMoveRides(days, [], [], opts)).toEqual({ days, found: 0, added: 0 });
  });

  it("keeps what they asked for by name, ahead of the day's other sights", () => {
    // One day at each base: a sight the ride pushes out has no other day to go to, and the day no room for all three.
    const once = () => trip(istanbul(1), [stop("09:00", "Valley 2", "nature", GOREME, "Goreme", 180), ...cappadocia(2).slice(1)]);
    const plan = (name: string) => {
      const out = withMoveRides(once(), baseMoves(once()), known, { ...opts, asksFor: (s) => s.name === name });
      return { added: out.added, sights: out.days[1].activities.map((a) => a.name) };
    };
    expect(plan("nothing").sights).not.toContain("Valley 2");
    expect(plan("Valley 2").sights).toEqual(["Flight to Göreme", "Testi 2", "Valley 2"]);
    expect(plan("Valley 2").added).toBe(1);
  });

  it("leaves out a sight that would run into the evening after the ride, and moves none of the day for it", () => {
    const day = (hike: number) => trip(istanbul(1), [stop("09:00", "Hike", "nature", GOREME, "Goreme", hike), stop("19:30", "Testi", "restaurant", GOREME, "Goreme", 60)]);
    const after = (hike: number) => names(withMoveRides(day(hike), baseMoves(day(hike)), known, opts).days[1]);
    expect(after(240).some((n) => n.endsWith(" Hike"))).toBe(true);
    expect(after(420).some((n) => n.endsWith(" Hike"))).toBe(false);
    expect(after(420).at(-1)).toBe("19:30 Testi");
  });

  it("leaves the day as it was when it can't hold what they asked for with the ride", () => {
    const long = trip(istanbul(1), [stop("09:00", "Hike", "nature", GOREME, "Goreme", 420)]);
    const out = withMoveRides(long, baseMoves(long), known, { ...opts, asksFor: (s) => s.name === "Hike" });
    expect(out).toEqual({ days: long, found: 1, added: 0 });
  });
});
