import { describe, it, expect } from "vitest";
import {
  haversineKm,
  rideIn,
  estimateTransfer,
  buildTransferActivity,
  buildJourneyStops,
  arrivalDay,
  dayWithTransfer,
  dayWithWayBack,
  inRailRegion,
} from "./transfer-legs";
import { mergeCityItineraries, splitCities, type CityLeg } from "./multi-city-core";
import type { Activity, GeneratedItinerary, ItineraryDay } from "@/types";

const ROME = { lat: 41.9028, lng: 12.4964 };
const FLORENCE = { lat: 43.7696, lng: 11.2558 };
const LISBON = { lat: 38.7223, lng: -9.1393 };

function act(name: string, coords?: { lat: number; lng: number }): Activity {
  return {
    name,
    type: "attraction" as Activity["type"],
    description: "",
    location: "",
    time_slot: "morning",
    start_time: "10:00",
    duration_minutes: 90,
    ...(coords ? { coordinates: coords } : {}),
    estimated_cost: { amount: 0, currency: "EUR", tier: "free" },
    tips: [],
    booking_required: false,
  } as Activity;
}

function cityResult(city: string, days: number, coords?: { lat: number; lng: number }): GeneratedItinerary {
  return {
    destination: { name: city, country: "", description: "", best_for: [], weather_note: "" },
    days: Array.from({ length: days }, (_, i) => ({
      day_number: i + 1,
      date: `2026-09-0${i + 1}`,
      activities: [act(`${city} thing ${i + 1}`, coords)],
    })),
    trip_summary: {
      total_estimated_cost: 100,
      currency: "EUR",
      highlights: [],
      packing_suggestions: [],
    },
  } as GeneratedItinerary;
}

describe("estimateTransfer", () => {
  it("reads short hops as regional trains, mid-range as fast trains, long as flights", () => {
    expect(estimateTransfer(200).mode).toBe("train");
    expect(estimateTransfer(500).mode).toBe("train");
    expect(estimateTransfer(1200).mode).toBe("flight");
  });

  it("falls back to a generic half-day train when distance is unknown", () => {
    expect(estimateTransfer(null)).toMatchObject({ mode: "train", durationMinutes: 180 });
  });

  it("keeps durations plausible (Rome→Florence ≈ 230km ≈ 2-3h door to door)", () => {
    const est = estimateTransfer(haversineKm(ROME, FLORENCE));
    expect(est.mode).toBe("train");
    expect(est.durationMinutes).toBeGreaterThanOrEqual(120);
    expect(est.durationMinutes).toBeLessThanOrEqual(210);
  });
});

describe("mergeCityItineraries + transfer legs", () => {
  const legs: CityLeg[] = [
    { city: "Rome", nights: 2 },
    { city: "Florence", nights: 2 },
  ];

  it("inserts a localized transfer leg on each leg-boundary morning", () => {
    const merged = mergeCityItineraries(
      legs,
      [cityResult("Rome", 2, ROME), cityResult("Florence", 2, FLORENCE)],
      "2026-09-01",
      { language: "it" }
    );
    // Day count unchanged; Florence day 1 gained the transfer at position 0.
    expect(merged.days).toHaveLength(4);
    const boundary = merged.days[2];
    const transfer = boundary.activities[0];
    expect(transfer.type).toBe("transport");
    expect(transfer.transport_mode).toBe("train");
    expect(transfer.name).toBe("Treno per Florence");
    expect(transfer.start_time).toBe("08:30");
    expect(transfer.estimated_cost?.currency).toBe("EUR");
    // No transfer before the first city.
    expect(merged.days[0].activities.every((a) => a.type !== "transport")).toBe(true);
  });

  it("flags long hops as flights and respects the insertTransfers opt-out", () => {
    const flown = mergeCityItineraries(
      [{ city: "Rome", nights: 1 }, { city: "Lisbon", nights: 1 }],
      [cityResult("Rome", 1, ROME), cityResult("Lisbon", 1, LISBON)],
      "2026-09-01"
    );
    expect(flown.days[1].activities[0]).toMatchObject({
      type: "transport",
      transport_mode: "flight",
      name: "Flight to Lisbon",
    });

    const bare = mergeCityItineraries(
      legs,
      [cityResult("Rome", 2, ROME), cityResult("Florence", 2, FLORENCE)],
      "2026-09-01",
      { insertTransfers: false }
    );
    expect(bare.days.every((d) => d.activities.every((a) => a.type !== "transport"))).toBe(true);
  });

  it("writes the next city's lunch as the meal on arriving, however far the flight moves it", () => {
    const lisbon = cityResult("Lisbon", 1, LISBON);
    lisbon.days[0].activities = [
      { ...act("Jerónimos Monastery", LISBON), type: "museum", start_time: "09:00", duration_minutes: 120 },
      { ...act("Lunch at Taberna da Rua das Flores", LISBON), type: "restaurant", start_time: "11:00", duration_minutes: 60 },
      { ...act("Belém Tower", LISBON), type: "landmark", start_time: "15:00", duration_minutes: 60 },
    ] as Activity[];
    const merged = mergeCityItineraries([{ city: "Rome", nights: 1 }, { city: "Lisbon", nights: 1 }], [cityResult("Rome", 1, ROME), lisbon], "2026-09-01");
    const day = merged.days[1].activities.map((a) => `${a.start_time} ${a.name}`);
    // The flight leaves at 08:30 and is in at 13:30; three hours on from its 11:00, the lunch is still the lunch.
    expect(day.slice(0, 2)).toEqual(["08:30 Flight to Lisbon", "14:00 Lunch at Taberna da Rua das Flores"]);
  });

  it("survives cities with no usable coordinates via the fallback estimate", () => {
    const merged = mergeCityItineraries(
      legs,
      [cityResult("Rome", 2), cityResult("Florence", 2)],
      "2026-09-01"
    );
    expect(merged.days[2].activities[0]).toMatchObject({
      type: "transport",
      duration_minutes: 180,
    });
  });
});

describe("buildJourneyStops", () => {
  it("derives stops with transit labels from the merged transfer legs", () => {
    const merged = mergeCityItineraries(
      [{ city: "Rome", nights: 2 }, { city: "Florence", nights: 1 }],
      [cityResult("Rome", 2, ROME), cityResult("Florence", 1, FLORENCE)],
      "2026-09-01",
      { language: "it" }
    );
    const stops = buildJourneyStops(merged.days, "it");
    expect(stops).toHaveLength(2);
    expect(stops[0]).toMatchObject({ city: "Rome", nights: 2 });
    expect(stops[0].transitFromPrev).toBeUndefined();
    expect(stops[1].nights).toBe(1);
    expect(stops[1].transitFromPrev).toMatch(/^TRENO · \d+h/);
  });

  it("returns plain stops (no label) for pre-P4 trips without transfer legs", () => {
    const days: ItineraryDay[] = [
      { day_number: 1, date: "2026-09-01", activities: [act("A")], city: "Rome" },
      { day_number: 2, date: "2026-09-02", activities: [act("B")], city: "Florence" },
    ];
    const stops = buildJourneyStops(days);
    expect(stops[1]).toEqual({ city: "Florence", nights: 1 });
  });

  it("returns [] for single-city (untagged) trips", () => {
    expect(
      buildJourneyStops([{ day_number: 1, date: "2026-09-01", activities: [act("A")] }])
    ).toEqual([]);
  });
});

describe("splitCities (the un-escaped \\s regex fix)", () => {
  it('no longer eats trailing "s" characters: "Paris, Rome & Milan" stays Paris', () => {
    // The old /s*(?:,|&)s*/ produced ["Pari", "Rome", "Milan"].
    expect(splitCities("Paris, Rome & Milan")).toEqual(["Paris", "Rome", "Milan"]);
  });

  it("splits two-city routes and keeps plain freetext single", () => {
    expect(splitCities("Naples & Rome")).toEqual(["Naples", "Rome"]);
    // No " & " → not a route; "City, Country" freetext stays whole.
    expect(splitCities("Paris, France")).toEqual(["Paris, France"]);
  });
});

const HANOI = { lat: 21.0285, lng: 105.8542 };
const HA_LONG = { lat: 20.9101, lng: 107.1839 };
const PLACEHOLDER = { lat: 48.0012, lng: 10.0034 };
const timed = (name: string, start: string, minutes: number): Activity => ({ ...act(name), start_time: start, duration_minutes: minutes });

describe("transfer modes", () => {
  it("knows where trains are the usual way between cities", () => {
    expect(inRailRegion(ROME)).toBe(true);
    expect(inRailRegion({ lat: 35.68, lng: 139.69 })).toBe(true);
    expect(inRailRegion(HANOI)).toBe(false);
    expect(inRailRegion({ lat: 13.75, lng: 100.5 })).toBe(false);
  });

  it("crosses to and between islands by sea or air, and takes a train only on an island with a railway", () => {
    const at = (lat: number, lng: number) => ({ lat, lng });
    const leg = (from: { lat: number; lng: number }, to: { lat: number; lng: number }, toCity: string) =>
      buildTransferActivity({
        fromCity: "From",
        toCity,
        fromDays: [{ day_number: 1, date: "2026-11-01", activities: [act("there", from)] }],
        toDays: [{ day_number: 2, date: "2026-11-02", activities: [act("here", to)] }],
        currency: "EUR",
      });
    const ATHENS = at(37.9755, 23.7348);
    const SANTORINI = at(36.4167, 25.4318);
    expect(leg(ATHENS, SANTORINI, "Santorini")).toMatchObject({ transport_mode: "ground", name: "Transfer to Santorini" });
    expect(leg(SANTORINI, at(37.4467, 25.3289), "Mykonos").transport_mode).toBe("ground");
    expect(leg(at(41.3874, 2.1686), at(39.5696, 2.6502), "Palma").transport_mode).toBe("ground");
    expect(leg(at(35.5138, 24.018), at(35.3387, 25.1442), "Heraklion").transport_mode).toBe("ground");
    expect(leg(at(37.5665, 126.978), at(33.4996, 126.5312), "Jeju").transport_mode).toBe("flight");
    expect(leg(at(51.5072, -0.1276), at(53.3498, -6.2603), "Dublin").transport_mode).toBe("flight");
    // Trains run on Mallorca, Sardinia and Ireland, and on the mainland as before.
    expect(leg(at(39.5696, 2.6502), at(39.7667, 2.7154), "Sóller").transport_mode).toBe("train");
    expect(leg(at(39.2238, 9.1217), at(40.9235, 9.4964), "Olbia").transport_mode).toBe("train");
    expect(leg(at(53.3498, -6.2603), at(51.8985, -8.4756), "Cork").transport_mode).toBe("train");
    expect(leg(ROME, FLORENCE, "Florence").transport_mode).toBe("train");
  });

  it("names no mode for a ground hop elsewhere, and flies the long ones", () => {
    expect(estimateTransfer(150, false)).toMatchObject({ mode: "ground", durationMinutes: 180 });
    expect(estimateTransfer(600, false).mode).toBe("flight");
    expect(estimateTransfer(null, false)).toMatchObject({ mode: "ground", durationMinutes: 180 });
  });

  it("calls Hanoi to Ha Long a transfer, not a train, on the card and the ribbon", () => {
    const merged = mergeCityItineraries(
      [{ city: "Hanoi", nights: 1 }, { city: "Ha Long Bay", nights: 1 }],
      [cityResult("Hanoi", 1, HANOI), cityResult("Ha Long Bay", 1, HA_LONG)],
      "2026-11-01"
    );
    expect(merged.days[1].activities[0]).toMatchObject({ transport_mode: "ground", name: "Transfer to Ha Long Bay" });
    expect(buildJourneyStops(merged.days)[1].transitFromPrev).toMatch(/^TRANSFER · /);
  });

  it("prices the hop in USD when the trip's currency isn't dollar-sized", () => {
    const leg = (currency: string) =>
      buildTransferActivity({ fromCity: "Hanoi", toCity: "Ha Long Bay", fromDays: [], toDays: [], currency }).estimated_cost?.currency;
    expect(leg("VND")).toBe("USD");
    expect(leg("EUR")).toBe("EUR");
  });

  it("measures the hop from real pins, not the placeholder point", () => {
    const transfer = buildTransferActivity({
      fromCity: "Cape Town",
      toCity: "Durban",
      fromDays: [{ day_number: 1, date: "2026-11-01", activities: [act("Table Mountain", { lat: -33.96, lng: 18.4 })] }],
      toDays: [{ day_number: 1, date: "2026-11-02", activities: [act("Somewhere", PLACEHOLDER), act("Moses Mabhida", { lat: -29.83, lng: 31.03 })] }],
      currency: "ZAR",
    });
    expect(transfer.transport_mode).toBe("flight");
    expect(transfer.duration_minutes).toBeLessThan(6 * 60);
  });

  // A café the model placed far away was the first point of Seoul's plan: the
  // train from Busan became a flight, and the arrival day lost its places.
  it("measures the hop between the middles of the two cities, so one wrong pin can't move it", () => {
    const busan = [
      { day_number: 1, date: "2026-11-10", activities: [act("Gamcheon", { lat: 35.0975, lng: 129.0106 }), act("Haeundae", { lat: 35.1587, lng: 129.1604 })] },
      { day_number: 2, date: "2026-11-11", activities: [act("Café far away", { lat: 13.75, lng: 100.5 }), act("Jagalchi", { lat: 35.0966, lng: 129.0306 })] },
    ];
    const seoul = [
      { day_number: 1, date: "2026-11-12", activities: [act("Café far away", { lat: 13.75, lng: 100.5 }), act("Gyeongbokgung", { lat: 37.5796, lng: 126.977 }), act("Bukchon", { lat: 37.5826, lng: 126.9831 })] },
    ];
    const transfer = buildTransferActivity({ fromCity: "Busan", toCity: "Seoul", fromDays: busan, toDays: seoul, currency: "KRW" });
    expect(transfer).toMatchObject({ transport_mode: "train", name: "Train to Seoul" });
    expect(transfer.duration_minutes).toBeLessThan(4 * 60);
  });
});

describe("dayWithTransfer", () => {
  const transfer = { ...act("Train to Florence"), type: "transport", start_time: "08:30", duration_minutes: 180 } as Activity;

  it("keeps what ends before leaving or starts after arriving, and moves what overlaps to the first gap that holds it", () => {
    const day = dayWithTransfer(transfer, [
      timed("Breakfast", "07:30", 45),
      timed("Uffizi", "09:00", 120),
      timed("Lunch", "13:00", 60),
      timed("Boboli", "15:00", 120),
      timed("Dinner", "19:30", 90),
    ]);
    expect(day.map((a) => `${a.start_time} ${a.name}`)).toEqual([
      "07:30 Breakfast",
      "08:30 Train to Florence",
      "13:00 Lunch",
      "15:00 Boboli",
      "17:00 Uffizi",
      "19:30 Dinner",
    ]);
    expect(day.find((a) => a.name === "Uffizi")?.time_slot).toBe("evening");
  });

  it("leaves out a meal that would move far from its time, and the plan's own trip from the last city", () => {
    const flight = { ...transfer, name: "Flight to Hoi An", location: "Hanoi", duration_minutes: 200 } as Activity;
    const day = dayWithTransfer(flight, [
      { ...timed("Transfer from Hanoi to Hoi An", "07:30", 60), type: "transport" } as Activity,
      { ...timed("Lunch at Banh Mi Phuong", "12:00", 90), type: "restaurant" } as Activity,
      timed("Japanese Covered Bridge", "13:30", 90),
      timed("Silk Village", "15:00", 150),
      { ...timed("Dinner at Morning Glory", "19:00", 120), type: "restaurant" } as Activity,
    ]);
    expect(day.map((a) => a.name)).toEqual(["Flight to Hoi An", "Japanese Covered Bridge", "Silk Village", "Dinner at Morning Glory"]);
    // A short move keeps it: arriving 12:20, lunch planned at 12:00 can be at 12:20.
    const near = dayWithTransfer(flight, [{ ...timed("Lunch at Banh Mi Phuong", "12:00", 60), type: "restaurant" } as Activity, timed("Bridge", "14:00", 60)]);
    expect(near.map((a) => `${a.start_time} ${a.name}`)).toEqual(["08:30 Flight to Hoi An", "12:20 Lunch at Banh Mi Phuong", "14:00 Bridge"]);
  });

  // Seen on real trips through several cities: "Train to Milan", then a stop of its own at "Milano Centrale Railway
  // Station" for an hour, and "Train to Kyoto" with an hour and a half at "Kyoto Station".
  describe("on a plan being written, the plan's own stop at the station the ride gets in to", () => {
    const milan = { ...transfer, name: "Train to Milan", location: "Florence", duration_minutes: 120 } as Activity;
    const station = (name: string, at: string, more: Partial<Activity> = {}) =>
      ({ ...timed(name, at, 60), type: "transport", ...more }) as Activity;
    const written = (ride: Activity, stops: Activity[]) =>
      arrivalDay(ride, stops, { daytime: true, lunchOnArriving: true, noStationStop: true }).activities.map((a) => `${a.start_time} ${a.name}`);
    const rest = [timed("Duomo di Milano", "12:15", 90), { ...timed("Lunch at Luini", "13:45", 45), type: "restaurant" } as Activity];

    it("goes: the ride stands for it", () => {
      // In at 10:30, planned from 11:00: a stop there at 11:00, or put while the ride still runs, or up to two hours
      // on (the plan was told a slower ride's arrival).
      for (const at of ["11:00", "10:00", "11:15", "12:00", "12:30"]) {
        expect(written(milan, [station("Milano Centrale Railway Station", at), ...rest])).toEqual([
          "08:30 Train to Milan",
          "12:15 Duomo di Milano",
          "13:45 Lunch at Luini",
        ]);
      }
      for (const name of ["Stazione di Milano Porta Garibaldi", "Arrival at Milano Centrale", "Roma Termini", "Zürich HB", "Hauptbahnhof"]) {
        expect(written(milan, [station(name, "11:00"), ...rest])).toHaveLength(3);
      }
      for (const name of ["Estación de Sevilla-Santa Justa", "Estação do Oriente", "Gare de Strasbourg", "京都駅", "Ferry Terminal"]) {
        expect(written(milan, [station(name, "11:00"), ...rest])).toHaveLength(3);
      }
      expect(written(milan, [station("Aeroporto di Linate", "11:00"), station("Narita Airport", "10:45"), ...rest])).toHaveLength(3);
      expect(written(milan, [station("Milano Centrale", "11:00", { type: "transfer" }), ...rest])).toHaveLength(3);
    });

    it("stays when it is a sight, a way somewhere, a ride of its own, a plan they fixed, or away from getting in", () => {
      const kyoto = { ...transfer, name: "Train to Kyoto", location: "Tokyo", duration_minutes: 150 } as Activity;
      // In at 11:00, planned from 11:30.
      expect(
        written(kyoto, [
          { ...timed("Kyoto Station Building", "11:30", 45), type: "landmark" } as Activity,
          { ...timed("Subway from Kyoto Station", "11:35", 20), type: "transport" } as Activity,
          { ...timed("Shinkansen Kyoto Station", "11:40", 20), type: "transport", transport_mode: "train" } as Activity,
          { ...timed("Kyoto Station", "11:42", 30), type: "transport", locked: true } as Activity,
          { ...timed("Ryokan pickup", "11:45", 20), type: "transport" } as Activity,
          { ...timed("Kyoto Station", "18:00", 30), type: "transport" } as Activity,
        ])
      ).toEqual([
        "08:30 Train to Kyoto",
        "11:30 Kyoto Station Building",
        "11:35 Subway from Kyoto Station",
        "11:40 Shinkansen Kyoto Station",
        "11:42 Kyoto Station",
        "11:45 Ryokan pickup",
        "18:00 Kyoto Station",
      ]);
      for (const name of ["Metro: Milano Centrale → Duomo", "Tram via Stazione Centrale", "Bus para la Estación"]) {
        expect(written(milan, [station(name, "11:00"), ...rest])).toHaveLength(4);
      }
      // More than two hours after getting in (10:30), and before the ride leaves (08:30).
      expect(written(milan, [station("Milano Centrale", "12:35")])).toEqual(["08:30 Train to Milan", "12:35 Milano Centrale"]);
      expect(written(milan, [station("Firenze Santa Maria Novella Station", "07:00", { duration_minutes: 30 })])).toEqual([
        "07:00 Firenze Santa Maria Novella Station",
        "08:30 Train to Milan",
      ]);
    });

    it("stays on a day the trip page's assistant changes: there every stop of the day stays, the ride added", () => {
      expect(dayWithTransfer(milan, [station("Milano Centrale", "11:00"), ...rest]).map((a) => a.name)).toEqual([
        "Train to Milan",
        "Milano Centrale",
        "Duomo di Milano",
        "Lunch at Luini",
      ]);
    });
  });

  // Seen on real trips through several cities: a bus in at 13:00 over a morning of sights and a lunch, the sights
  // took the gaps after arriving, the lunch went past its hour and out, and the afternoon left no room for one.
  it("moves the day's meals ahead of the sights the ride pushes on", () => {
    const bus = { ...transfer, name: "Bus to Kraljevo", duration_minutes: 270 } as Activity;
    const morning = [
      timed("National Museum", "09:00", 120),
      timed("Old Town Walk", "11:30", 60),
      { ...timed("Lunch at Restoran Piazza", "12:45", 60), type: "restaurant" } as Activity,
      timed("Square of Serbian Warriors", "14:30", 90),
      { ...timed("Dinner at Kafana", "19:30", 90), type: "restaurant" } as Activity,
    ];
    const expected = [
      "08:30 Bus to Kraljevo",
      "13:30 Lunch at Restoran Piazza",
      "14:30 Square of Serbian Warriors",
      "16:00 National Museum",
      "18:00 Old Town Walk",
      "19:30 Dinner at Kafana",
    ];
    // An edit the traveller timed and a plan being written alike.
    expect(dayWithTransfer(bus, morning).map((a) => `${a.start_time} ${a.name}`)).toEqual(expected);
    expect(arrivalDay(bus, morning, { lunchOnArriving: true }).activities.map((a) => `${a.start_time} ${a.name}`)).toEqual(expected);
  });

  it("makes a plan's lunch the meal on arriving while it can start by half past two, and keeps an edit's to the hour and a half", () => {
    const bus = { ...transfer, name: "Bus to Kraljevo", duration_minutes: 270 } as Activity;
    const lunch = (at: string) => ({ ...timed("Lunch at Restoran Piazza", at, 60), type: "restaurant" }) as Activity;
    const writing = (ride: Activity, stops: Activity[]) => arrivalDay(ride, stops, { lunchOnArriving: true }).activities.map((a) => `${a.start_time} ${a.name}`);
    // Planned at 11:00, it is lunch on arriving at 13:30, two and a half hours on.
    expect(writing(bus, [lunch("11:00"), timed("Square", "15:00", 60)])).toEqual(["08:30 Bus to Kraljevo", "13:30 Lunch at Restoran Piazza", "15:00 Square"]);
    expect(dayWithTransfer(bus, [lunch("11:00"), timed("Square", "15:00", 60)]).map((a) => a.name)).toEqual(["Bus to Kraljevo", "Square"]);
    // Not when lunch would start after half past two, and never a breakfast, which belongs before the ride.
    expect(writing({ ...bus, duration_minutes: 345 } as Activity, [lunch("12:30")])).toEqual(["08:30 Bus to Kraljevo"]);
    expect(writing(bus, [{ ...timed("Breakfast at Kafeterija", "08:00", 60), type: "cafe" } as Activity])).toEqual(["08:30 Bus to Kraljevo"]);
    // A dinner the ride runs into still moves an hour and a half at most.
    const dinner = { ...timed("Dinner at Kafana", "16:00", 60), type: "restaurant" } as Activity;
    expect(writing({ ...bus, duration_minutes: 480 } as Activity, [dinner])).toEqual(["08:30 Bus to Kraljevo", "17:00 Dinner at Kafana"]);
    expect(writing({ ...bus, duration_minutes: 525 } as Activity, [dinner])).toEqual(["08:30 Bus to Kraljevo"]);
  });

  it("leaves out what no gap holds by 20:00", () => {
    // Arriving at 17:00, three hours of museum would run into dinner and past 20:00.
    const day = dayWithTransfer({ ...transfer, duration_minutes: 480 }, [timed("Museum", "09:00", 180), timed("Dinner", "19:00", 90)]);
    expect(day.map((a) => a.name)).toEqual(["Train to Florence", "Dinner"]);
    // Arriving at 16:00, it fits right before dinner.
    const fits = dayWithTransfer({ ...transfer, duration_minutes: 420 }, [timed("Museum", "09:00", 180), timed("Dinner", "19:00", 90)]);
    expect(fits.map((a) => `${a.start_time} ${a.name}`)).toEqual(["08:30 Train to Florence", "16:00 Museum", "19:00 Dinner"]);
  });

  describe("on a plan being written, the ride timed to the day it begins", () => {
    // The travellers' own train from Florence takes 80 minutes: in at 09:50 at half past eight.
    const milan = { ...transfer, name: "Train to Milan", location: "Florence", duration_minutes: 80 } as Activity;
    const lunch = (at: string) => ({ ...timed("Lunch at Luini", at, 60), type: "restaurant" }) as Activity;
    const duomo = timed("Duomo di Milano", "13:45", 90);
    const station = (at: string) => ({ ...timed("Milano Centrale", at, 30), type: "transport" }) as Activity;
    const written = (ride: Activity, stops: Activity[]) =>
      arrivalDay(ride, stops, { daytime: true, lunchOnArriving: true, noStationStop: true, timedToTheDay: true }).activities;
    const times = (day: Activity[]) => day.map((a) => `${a.start_time} ${a.name}`);

    it("leaves as late as gets it in half an hour before the day's first stop, on the quarter hour", () => {
      expect(times(written(milan, [lunch("12:30"), duomo]))).toEqual(["10:30 Train to Milan", "12:30 Lunch at Luini", "13:45 Duomo di Milano"]);
      expect(times(written(milan, [lunch("11:30"), duomo]))).toEqual(["09:30 Train to Milan", "11:30 Lunch at Luini", "13:45 Duomo di Milano"]);
      // The plan's own trip from the last city goes, and doesn't hold the ride back.
      const own = { ...timed("Train from Florence to Milan", "10:00", 90), type: "transport" } as Activity;
      expect(times(written(milan, [own, lunch("12:30")]))).toEqual(["10:30 Train to Milan", "12:30 Lunch at Luini"]);
      // A flight leaving at noon is the afternoon's.
      const flight = { ...milan, name: "Flight to Los Angeles", location: "New York", duration_minutes: 360 } as Activity;
      expect(written(flight, [timed("Dinner at Bestia", "18:30", 90)])[0]).toMatchObject({ start_time: "12:00", time_slot: "afternoon" });
    });

    it("leaves by noon, when rooms are given back, however late the day begins", () => {
      const hop = { ...milan, name: "Flight to Naples", duration_minutes: 60 } as Activity;
      const lateLunch = { ...timed("Lunch at Da Michele", "14:30", 60), type: "restaurant" } as Activity;
      expect(times(written(hop, [lateLunch]))).toEqual(["12:00 Flight to Naples", "14:30 Lunch at Da Michele"]);
    });

    it("on a day with no lunch of its own, still gets in by one o'clock, so lunch follows it there (lib/ai/lunches.ts)", () => {
      expect(times(written(milan, [timed("Duomo di Milano", "15:00", 90)]))).toEqual(["11:30 Train to Milan", "15:00 Duomo di Milano"]);
      const hop = { ...milan, name: "Flight to Naples", duration_minutes: 90 } as Activity;
      expect(times(written(hop, [timed("Dinner at Da Michele", "19:00", 60)]))[0]).toBe("11:30 Flight to Naples");
      // A coffee at half past three is no lunch, as the lunch step counts it.
      const coffee = { ...timed("Caffè Cova", "15:30", 45), type: "cafe" } as Activity;
      expect(times(written(milan, [coffee]))[0]).toBe("11:30 Train to Milan");
      // Nor is the plan's own trip from the last city, which the ride stands for, a visit over midday.
      const own = { ...timed("Train from Florence to Milan", "10:00", 240), type: "transport" } as Activity;
      expect(times(written(milan, [own, timed("Duomo di Milano", "15:00", 90)]))[0]).toBe("11:30 Train to Milan");
      // In at one o'clock at its own time: it keeps it.
      const slow = { ...milan, duration_minutes: 270 } as Activity;
      expect(times(written(slow, [timed("Duomo di Milano", "15:00", 90)]))[0]).toBe("08:30 Train to Milan");
    });

    it("on a day with a lunch of its own, or one it can't get in by one o'clock for, is timed to the day", () => {
      expect(times(written(milan, [lunch("14:00"), timed("Duomo di Milano", "15:30", 90)]))[0]).toBe("12:00 Train to Milan");
      // A food market by half past two is where the day eats.
      const market = { ...timed("Mercato Centrale", "14:30", 90), type: "market" } as Activity;
      expect(times(written(milan, [market]))[0]).toBe("12:00 Train to Milan");
      // In at half past one at its own time: no lunch follows it there, however it's timed.
      const slower = { ...milan, duration_minutes: 300 } as Activity;
      expect(times(written(slower, [timed("Duomo di Milano", "15:00", 90)]))[0]).toBe("09:30 Train to Milan");
    });

    it("keeps its time when a stop is in its way or before it, the day has none, or the day isn't being written", () => {
      // A sight the plan put while the ride runs moves after arriving, as before; one before it stays.
      expect(times(written(milan, [timed("Brera", "09:00", 60), lunch("12:30"), duomo]))).toEqual([
        "08:30 Train to Milan",
        "10:20 Brera",
        "12:30 Lunch at Luini",
        "13:45 Duomo di Milano",
      ]);
      expect(times(written(milan, [timed("Breakfast meeting", "07:30", 45), lunch("12:30")])).slice(0, 2)).toEqual([
        "07:30 Breakfast meeting",
        "08:30 Train to Milan",
      ]);
      expect(times(written(milan, []))).toEqual(["08:30 Train to Milan"]);
      // A ride as slow as the day: in at 12:30 for a lunch at 12:30 moves the lunch, as before.
      expect(times(written({ ...milan, duration_minutes: 240 } as Activity, [lunch("12:30"), duomo]))[0]).toBe("08:30 Train to Milan");
      // The days the trip page's assistant changes, and a plan not timing it.
      expect(times(dayWithTransfer(milan, [lunch("12:30"), duomo]))[0]).toBe("08:30 Train to Milan");
      const untimed = arrivalDay(milan, [lunch("12:30"), duomo], { daytime: true, lunchOnArriving: true, noStationStop: true });
      expect(times(untimed.activities)[0]).toBe("08:30 Train to Milan");
    });

    it("leaves out the plan's stop at the station before timing it: the stop neither holds it back nor stays before it", () => {
      // Up to two hours after the ride gets in at half past eight (09:50).
      for (const at of ["09:00", "11:30", "11:50"]) {
        expect(times(written(milan, [station(at), lunch("12:30"), duomo]))).toEqual([
          "10:30 Train to Milan",
          "12:30 Lunch at Luini",
          "13:45 Duomo di Milano",
        ]);
      }
      expect(times(written(milan, [station("12:00"), lunch("12:30")]))).toEqual([
        "10:00 Train to Milan",
        "12:00 Milano Centrale",
        "12:30 Lunch at Luini",
      ]);
    });
  });
});

// From straight-line distance the card said three and a half hours from Brussels to Paris (82 minutes by the fast
// train), a train from Istanbul to Cappadocia (travellers fly) and a flight from Jaipur to Jaisalmer.
describe("the way travellers make a hop, as answered", () => {
  const BRUSSELS = { lat: 50.8467, lng: 4.3525 };
  const PARIS = { lat: 48.8566, lng: 2.3522 };
  const ISTANBUL = { lat: 41.0082, lng: 28.9784 };
  const GOREME = { lat: 38.6431, lng: 34.8289 };
  const KYOTO = { lat: 35.0116, lng: 135.7681 };
  const OSAKA = { lat: 34.6937, lng: 135.5023 };
  const UBUD = { lat: -8.5069, lng: 115.2625 };
  const GILI = { lat: -8.3494, lng: 116.0384 };
  const AGRA = { lat: 27.1767, lng: 78.0081 };
  const JAIPUR = { lat: 26.9124, lng: 75.7873 };
  const ATHENS = { lat: 37.9755, lng: 23.7348 };
  const SANTORINI = { lat: 36.4167, lng: 25.4318 };
  type Known = Parameters<typeof buildTransferActivity>[0]["known"];
  const leg = (from: { lat: number; lng: number }, to: { lat: number; lng: number }, toCity: string, known?: Known) =>
    buildTransferActivity({
      fromCity: "From",
      toCity,
      fromDays: [{ day_number: 1, date: "2026-11-01", activities: [act("there", from)] }],
      toDays: [{ day_number: 2, date: "2026-11-02", activities: [act("here", to)] }],
      currency: "EUR",
      known,
    });

  it("takes the answer's way and its ride, with the time to get to the station or through the airport", () => {
    expect(leg(BRUSSELS, PARIS, "Paris", { mode: "train", minutes: 82 })).toMatchObject({
      transport_mode: "train",
      name: "Train to Paris",
      duration_minutes: 110,
      estimated_cost: { amount: 40 },
    });
    expect(leg(ISTANBUL, GOREME, "Cappadocia", { mode: "flight", minutes: 80 })).toMatchObject({
      transport_mode: "flight",
      name: "Flight to Cappadocia",
      duration_minutes: 230,
      estimated_cost: { amount: 105 },
    });
  });

  it("names a bus and a ferry, and calls a car a transfer", () => {
    expect(leg(HANOI, HA_LONG, "Ha Long Bay", { mode: "bus", minutes: 150 })).toMatchObject({
      transport_mode: "bus",
      name: "Bus to Ha Long Bay",
      duration_minutes: 180,
      estimated_cost: { amount: 14 },
    });
    expect(leg(UBUD, GILI, "Gili Trawangan", { mode: "ferry", minutes: 120 })).toMatchObject({
      transport_mode: "ferry",
      name: "Ferry to Gili Trawangan",
      duration_minutes: 150,
    });
    expect(leg(AGRA, JAIPUR, "Jaipur", { mode: "car", minutes: 240 })).toMatchObject({
      transport_mode: "ground",
      name: "Transfer to Jaipur",
      duration_minutes: 270,
    });
  });

  it("names them in the trip's language, on the card and the ribbon", () => {
    const NAPLES = { lat: 40.8518, lng: 14.2681 };
    const CAPRI = { lat: 40.5509, lng: 14.2429 };
    const named = (language: string, toCity: string, from: { lat: number; lng: number }, to: { lat: number; lng: number }, mode: "bus" | "ferry", minutes: number) =>
      buildTransferActivity({
        fromCity: "From",
        toCity,
        fromDays: [{ day_number: 1, date: "2026-11-01", activities: [act("there", from)] }],
        toDays: [{ day_number: 2, date: "2026-11-02", activities: [act("here", to)] }],
        currency: "EUR",
        language,
        known: { mode, minutes },
      }).name;
    const languages = ["en", "it", "es", "pt"];
    expect(languages.map((l) => named(l, "Capri", NAPLES, CAPRI, "ferry", 50))).toEqual(["Ferry to Capri", "Traghetto per Capri", "Ferry a Capri", "Barco para Capri"]);
    expect(languages.map((l) => named(l, "Ha Long Bay", HANOI, HA_LONG, "bus", 150))).toEqual([
      "Bus to Ha Long Bay",
      "Autobus per Ha Long Bay",
      "Autobús a Ha Long Bay",
      "Ônibus para Ha Long Bay",
    ]);
    const HUE = { lat: 16.4637, lng: 107.5909 };
    const merged = mergeCityItineraries(
      [{ city: "Hanoi", nights: 1 }, { city: "Ha Long Bay", nights: 1 }, { city: "Hue", nights: 1 }],
      [cityResult("Hanoi", 1, HANOI), cityResult("Ha Long Bay", 1, HA_LONG), cityResult("Hue", 1, HUE)],
      "2026-11-01",
      { language: "it", hops: [{ mode: "bus", minutes: 150 }, { mode: "flight", minutes: 70 }] }
    );
    expect(buildJourneyStops(merged.days, "it").map((s) => s.transitFromPrev)).toEqual([undefined, "AUTOBUS · 3h", "VOLO · 3h 40m"]);
  });

  it("flies a train or bus of more than six hours between places far apart, as the question itself asks", () => {
    const BANGKOK = { lat: 13.7563, lng: 100.5018 };
    const CHIANG_MAI = { lat: 18.7883, lng: 98.9853 };
    // About 580 km on a straight line: under an hour in the air, the airport around it, the afternoon left.
    for (const answer of [{ mode: "train", minutes: 780 }, { mode: "bus", minutes: 600 }] as Known[]) {
      const card = leg(BANGKOK, CHIANG_MAI, "Chiang Mai", answer);
      expect(card, JSON.stringify(answer)).toMatchObject({ transport_mode: "flight", name: "Flight to Chiang Mai", estimated_cost: { amount: 107 } });
      expect(card.duration_minutes).toBeLessThanOrEqual(210);
    }
    // Six hours or less stays as answered, and a drive always does: a road trip keeps its road.
    expect(leg(BANGKOK, CHIANG_MAI, "Chiang Mai", { mode: "train", minutes: 360 })).toMatchObject({ transport_mode: "train", duration_minutes: 390 });
    expect(leg(BANGKOK, CHIANG_MAI, "Chiang Mai", { mode: "car", minutes: 600 })).toMatchObject({ transport_mode: "ground", duration_minutes: 630 });
    // A long bus between places closer than 400 km stays a bus: mountain roads, no airport.
    const SAPA = { lat: 22.3364, lng: 103.8438 };
    expect(leg(HANOI, SAPA, "Sapa", { mode: "bus", minutes: 420 })).toMatchObject({ transport_mode: "bus", duration_minutes: 450 });
  });

  it("keeps the estimate when the answer can't be right for the line between the two places", () => {
    const estimate = leg(BRUSSELS, PARIS, "Paris");
    for (const wrong of [
      { mode: "train", minutes: 30 }, // faster than any train
      { mode: "train", minutes: 1200 }, // slower than any
      { mode: "bus", minutes: 80 }, // a bus at 200 km/h
      { mode: "flight", minutes: 200 }, // a flight slower than a car
      { mode: "train", minutes: 5 },
      { mode: "train", minutes: 1500 },
      { mode: "rocket", minutes: 60 },
    ]) {
      expect(leg(BRUSSELS, PARIS, "Paris", wrong as Known), JSON.stringify(wrong)).toEqual(estimate);
    }
    expect(leg(UBUD, GILI, "Gili Trawangan", { mode: "ferry", minutes: 30 })).toEqual(leg(UBUD, GILI, "Gili Trawangan"));
    expect(leg(HANOI, HA_LONG, "Ha Long Bay", { mode: "bus", minutes: 1200 })).toEqual(leg(HANOI, HA_LONG, "Ha Long Bay"));
    // No train to an island, and no flight between places this close.
    expect(leg(ATHENS, SANTORINI, "Santorini", { mode: "train", minutes: 300 })).toEqual(leg(ATHENS, SANTORINI, "Santorini"));
    expect(leg(KYOTO, OSAKA, "Osaka", { mode: "flight", minutes: 15 })).toEqual(leg(KYOTO, OSAKA, "Osaka"));
  });

  // A hill line winds for hours over a short straight line: the card said 100 minutes from Kandy to Ella, a train of
  // about six and a half hours, because the answer was slower than trains are where they are the usual fast way.
  it("takes a slow hill train where trains aren't the usual fast way between towns, and not where they are", () => {
    const KANDY = { lat: 7.2906, lng: 80.6337 };
    const ELLA = { lat: 6.8667, lng: 81.0466 };
    expect(leg(KANDY, ELLA, "Ella", { mode: "train", minutes: 390 })).toMatchObject({
      transport_mode: "train",
      name: "Train to Ella",
      duration_minutes: 420,
    });
    // Slower still is no train.
    expect(leg(KANDY, ELLA, "Ella", { mode: "train", minutes: 1000 })).toEqual(leg(KANDY, ELLA, "Ella"));
    // Between Brussels and Paris a ride that slow can't be right.
    expect(leg(BRUSSELS, PARIS, "Paris", { mode: "train", minutes: 1100 })).toEqual(leg(BRUSSELS, PARIS, "Paris"));
    // A slow bus or drive is checked as before.
    expect(leg(KANDY, ELLA, "Ella", { mode: "bus", minutes: 600 })).toEqual(leg(KANDY, ELLA, "Ella"));
  });

  it("takes the answer as it is when neither city has a pin to check it by, if it is a ride of ten minutes to a day", () => {
    const unpinned = (known?: Known) => buildTransferActivity({ fromCity: "Lima", toCity: "Cusco", fromDays: [], toDays: [], currency: "USD", known });
    expect(unpinned({ mode: "flight", minutes: 80 })).toMatchObject({ transport_mode: "flight", name: "Flight to Cusco", duration_minutes: 230, estimated_cost: { amount: 40 } });
    expect(unpinned({ mode: "flight", minutes: 5 })).toEqual(unpinned());
    expect(unpinned({ mode: "bus", minutes: 2000 })).toEqual(unpinned());
  });

  it("gives each hop of a trip its own answer, and the estimate where there is none", () => {
    const merged = mergeCityItineraries(
      [{ city: "Brussels", nights: 1 }, { city: "Paris", nights: 1 }, { city: "Lisbon", nights: 1 }],
      [cityResult("Brussels", 1, BRUSSELS), cityResult("Paris", 1, PARIS), cityResult("Lisbon", 1, LISBON)],
      "2026-09-01",
      { hops: [{ mode: "train", minutes: 82 }, undefined] }
    );
    expect(merged.days[1].activities[0]).toMatchObject({ name: "Train to Paris", duration_minutes: 110 });
    const estimated = buildTransferActivity({
      fromCity: "Paris",
      toCity: "Lisbon",
      fromDays: cityResult("Paris", 1, PARIS).days,
      toDays: cityResult("Lisbon", 1, LISBON).days,
      currency: "EUR",
    });
    expect(merged.days[2].activities[0]).toMatchObject({ name: "Flight to Lisbon", duration_minutes: estimated.duration_minutes });
  });
});

// A city's plan can put its best-known sight on its first morning, the one the transfer takes: with no gap after
// arriving, the trip would go there and never see it.
describe("a sight the arrival day can't hold", () => {
  const DELHI = { lat: 28.6139, lng: 77.209 };
  const AGRA = { lat: 27.1751, lng: 78.0421 };
  const stop = (name: string, type: string, start_time: string, duration_minutes: number): Activity =>
    ({ ...act(name, AGRA), type, start_time, duration_minutes }) as Activity;
  const agra = (days: Activity[][]): GeneratedItinerary =>
    ({ ...cityResult("Agra", days.length, AGRA), days: days.map((activities, i) => ({ day_number: i + 1, date: `2027-01-${29 + i}`, activities })) }) as GeneratedItinerary;
  const firstDay = () => [
    stop("Taj Mahal", "landmark", "08:00", 180),
    stop("Pinch of Spice", "restaurant", "11:30", 90),
    stop("Agra Fort", "landmark", "13:30", 150),
    stop("Mehtab Bagh", "park", "16:30", 90),
    stop("Esphahan", "restaurant", "19:00", 90),
  ];
  const secondDay = () => [
    stop("Itimad-ud-Daulah", "landmark", "09:00", 120),
    stop("Joney's Place", "restaurant", "11:30", 90),
    stop("Kinari Bazaar", "market", "13:30", 120),
    stop("Akbar's Tomb", "landmark", "16:00", 120),
    stop("Dasaprakash", "restaurant", "19:00", 90),
  ];
  const trip = (agraDays: Activity[][]) =>
    mergeCityItineraries([{ city: "New Delhi", nights: 1 }, { city: "Agra", nights: agraDays.length }], [cityResult("New Delhi", 1, DELHI), agra(agraDays)], "2027-01-28", {
      // Two hours by train: off at 8:30, in Agra by 11:30.
      hops: [{ mode: "train", minutes: 120 }],
    });
  const timed = (day: { activities: Activity[] }) => day.activities.map((a) => `${a.start_time} ${a.name}`);

  // The day it went to used to take it by pushing its last sight into the evening: Akbar's Tomb at 18:00, after it
  // shuts at sunset, and dinner at 20:20. On trips through several cities, 1 plan in 5 had a museum, a park or a
  // monastery starting after half past seven.
  it("goes to another day of the city at its own time, and a sight it would push into the evening makes way", () => {
    const merged = trip([firstDay(), secondDay()]);
    expect(timed(merged.days[1])).toEqual(["08:30 Train to Agra", "11:30 Pinch of Spice", "13:30 Agra Fort", "16:30 Mehtab Bagh", "19:00 Esphahan"]);
    // Lunch keeps its hour: it goes ahead of the tomb that would have pushed it past 13:30. Dinner keeps its own.
    expect(timed(merged.days[2])).toEqual(["08:00 Taj Mahal", "11:30 Joney's Place", "13:20 Itimad-ud-Daulah", "15:40 Kinari Bazaar", "19:00 Dasaprakash"]);
    expect(merged.days[2].activities[2].time_slot).toBe("afternoon");
  });

  it("goes to the lighter of two days that both keep their sights in the daytime with it", () => {
    const fatehpur = [stop("Fatehpur Sikri", "landmark", "10:00", 180)];
    const evening = [stop("Mehtab Bagh", "park", "15:00", 60)];
    const merged = trip([firstDay(), fatehpur, evening]);
    expect(timed(merged.days[3])).toEqual(["08:00 Taj Mahal", "15:00 Mehtab Bagh"]);
    expect(timed(merged.days[2])).toEqual(["10:00 Fatehpur Sikri"]);
  });

  it("puts a sight that makes way into another day with room for it at its own time", () => {
    // A long morning at the bear rescue: the Taj Mahal can't follow it and still end by six.
    const rescue = [stop("Agra Bear Rescue", "nature", "07:00", 480), stop("Pind Balluchi", "restaurant", "19:00", 90)];
    const merged = trip([firstDay(), secondDay(), rescue]);
    expect(timed(merged.days[2])).toEqual(["08:00 Taj Mahal", "11:30 Joney's Place", "13:20 Itimad-ud-Daulah", "15:40 Kinari Bazaar", "19:00 Dasaprakash"]);
    expect(timed(merged.days[3])).toEqual(["07:00 Agra Bear Rescue", "16:00 Akbar's Tomb", "19:00 Pind Balluchi"]);
  });

  it("leaves a day as it was when making way for it would still push a meal or a sight too far", () => {
    // Its morning sight goes on to the evening even with the afternoon's tomb gone: no day takes it.
    const long = [stop("Fatehpur Sikri", "landmark", "08:00", 420), stop("Pind Balluchi", "restaurant", "19:00", 90)];
    const merged = trip([firstDay(), long]);
    expect(timed(merged.days[2])).toEqual(["08:00 Fatehpur Sikri", "19:00 Pind Balluchi"]);
    expect(merged.days.flatMap((d) => d.activities.map((a) => a.name))).not.toContain("Taj Mahal");
  });

  it("goes to the day with the most room when the city has several", () => {
    const light = [stop("Fatehpur Sikri", "landmark", "10:00", 180)];
    const merged = trip([firstDay(), secondDay(), light]);
    expect(timed(merged.days[3])).toEqual(["08:00 Taj Mahal", "11:20 Fatehpur Sikri"]);
    expect(merged.days[2].activities.map((a) => a.name)).not.toContain("Taj Mahal");
  });

  it("goes to another day of the city when the only gap after arriving is in the evening: a fort shuts by then", () => {
    // The train gets in at 11:00; lunch and the Taj Mahal fill the afternoon, so the fort's gap is 17:00 to 19:00.
    const arrival = [
      stop("Agra Fort", "landmark", "09:00", 120),
      stop("Pinch of Spice", "restaurant", "12:30", 60),
      stop("Taj Mahal", "landmark", "14:00", 180),
      stop("Esphahan", "restaurant", "19:00", 90),
    ];
    const merged = trip([arrival, [stop("Fatehpur Sikri", "landmark", "10:00", 180)]]);
    expect(timed(merged.days[1])).toEqual(["08:30 Train to Agra", "12:30 Pinch of Spice", "14:00 Taj Mahal", "19:00 Esphahan"]);
    expect(timed(merged.days[2])).toEqual(["09:00 Agra Fort", "11:20 Fatehpur Sikri"]);
  });

  it("stays on the arrival day when a gap after arriving keeps it in the daytime", () => {
    const arrival = [stop("Agra Fort", "landmark", "09:00", 120), stop("Pinch of Spice", "restaurant", "12:30", 60), stop("Esphahan", "restaurant", "19:00", 90)];
    const merged = trip([arrival, [stop("Fatehpur Sikri", "landmark", "10:00", 180)]]);
    expect(timed(merged.days[1])).toEqual(["08:30 Train to Agra", "12:30 Pinch of Spice", "13:30 Agra Fort", "19:00 Esphahan"]);
    expect(timed(merged.days[2])).toEqual(["10:00 Fatehpur Sikri"]);
  });

  it("still moves a show, a night out or a shop into the evening gap after arriving", () => {
    const arrival = [
      stop("Mohabbat the Taj", "entertainment", "09:00", 120),
      stop("Pinch of Spice", "restaurant", "12:30", 60),
      stop("Taj Mahal", "landmark", "14:00", 180),
      stop("Esphahan", "restaurant", "19:00", 90),
    ];
    const merged = trip([arrival, [stop("Fatehpur Sikri", "landmark", "10:00", 180)]]);
    expect(timed(merged.days[1])).toEqual([
      "08:30 Train to Agra",
      "12:30 Pinch of Spice",
      "14:00 Taj Mahal",
      "17:00 Mohabbat the Taj",
      "19:00 Esphahan",
    ]);
  });

  it("is left out when no other day of the city has room, and a meal is never carried", () => {
    // A city of one day: nowhere else to go.
    expect(trip([firstDay()]).days[1].activities.map((a) => a.name)).not.toContain("Taj Mahal");
    // A breakfast missed to the train stays missed, even one no gap after arriving could hold.
    const withBreakfast = [stop("Sheroes Hangout", "cafe", "08:30", 90), ...firstDay().slice(1)];
    expect(trip([withBreakfast, secondDay()]).days[2].activities.map((a) => a.name)).not.toContain("Sheroes Hangout");
    // A day that would end past ten at night has no room.
    const full = secondDay().map((s) => ({ ...s, duration_minutes: 200 }) as Activity);
    expect(trip([firstDay(), full]).days[2].activities.map((a) => a.name)).not.toContain("Taj Mahal");
  });
});

describe("dayWithWayBack", () => {
  const back = { time_slot: "morning", start_time: "08:30", duration_minutes: 200, name: "Flight to Bangkok", type: "transport", transport_mode: "flight" } as Activity;
  const stop = (start_time: string, duration_minutes: number) =>
    ({ time_slot: "afternoon", start_time, duration_minutes, name: `Stop at ${start_time}`, type: "attraction" }) as Activity;

  it("leaves after the day's last stop, wherever it sits in the list, when it gets in by ten at night", () => {
    const day = dayWithWayBack(back, [stop("15:00", 60), stop("10:00", 60)]);
    expect(day.at(-1)).toMatchObject({ name: "Flight to Bangkok", start_time: "16:30", time_slot: "afternoon" });
    expect(day).toHaveLength(3);
  });
  it("leaves at five on a day with no timed stops, half an hour after an early last stop", () => {
    expect(dayWithWayBack(back, []).at(-1)).toMatchObject({ start_time: "17:00", time_slot: "evening" });
    expect(dayWithWayBack(back, [stop("12:00", 60)]).at(-1)).toMatchObject({ start_time: "13:30", time_slot: "afternoon" });
  });
  // Kept plans, a week: 26 of 34 ways back left after a full last day and got in after midnight ("Train to London"
  // at 21:05 for 4 h 30). The way back leaves in time to get in by ten; what is still on then gives way.
  it("leaves in time to get in by ten at night, the day's later stops giving way", () => {
    const day = dayWithWayBack(back, [stop("10:00", 60), stop("19:00", 90), stop("23:00", 60)]);
    expect(day.map((a) => `${a.start_time} ${a.name}`)).toEqual(["10:00 Stop at 10:00", "18:40 Flight to Bangkok"]);
    expect(day.at(-1)?.time_slot).toBe("evening");
  });
  it("cuts a visit still on when it must leave, when an hour and half of it remain, else lets it go", () => {
    const day = dayWithWayBack(back, [stop("16:00", 180), stop("18:00", 90)]);
    expect(day.map((a) => `${a.start_time} ${a.name} ${a.duration_minutes}`)).toEqual(["16:00 Stop at 16:00 130", "18:40 Flight to Bangkok 200"]);
    // Half of it wouldn't remain, or less than an hour would: it goes.
    expect(dayWithWayBack(back, [stop("17:00", 180)]).map((a) => a.name)).toEqual(["Flight to Bangkok"]);
    expect(dayWithWayBack(back, [stop("17:20", 90)]).map((a) => a.name)).toEqual(["Flight to Bangkok"]);
    // A stop with no time stays.
    const untimed = { ...stop("10:00", 60), start_time: undefined, name: "Souvenir shopping" } as unknown as Activity;
    expect(dayWithWayBack(back, [untimed, stop("19:00", 90)]).map((a) => a.name)).toEqual(["Souvenir shopping", "Flight to Bangkok"]);
  });
  it("adds no way back too long to follow a day there", () => {
    const long = { ...back, duration_minutes: 400 } as Activity;
    const stops = [stop("10:00", 60), stop("19:00", 90)];
    expect(dayWithWayBack(long, stops)).toEqual(stops);
  });
});

describe("rideIn", () => {
  const LONDON = { lat: 51.5074, lng: -0.1278 };
  const EDINBURGH = { lat: 55.9533, lng: -3.1883 };
  const PARIS = { lat: 48.8566, lng: 2.3522 };
  const ROME = { lat: 41.9028, lng: 12.4964 };
  const LISBON = { lat: 38.7223, lng: -9.1393 };
  const SYDNEY = { lat: -33.8688, lng: 151.2093 };

  it("gets in when the ride that leaves at 08:30 ends, to the quarter hour", () => {
    // 534 km by rail: 4 h 40 with getting to the station, in at 13:10, so 13:15.
    expect(rideIn(LONDON, EDINBURGH)).toEqual({ mode: "train", at: "13:15" });
    // 1,105 km is a flight: 4 h with the airports, in at 12:30.
    expect(rideIn(PARIS, ROME)).toEqual({ mode: "flight", at: "12:30" });
    // 580 km where trains aren't the usual way between cities: a flight, 3 h 20 with the airports, in by noon.
    expect(rideIn({ lat: 13.7563, lng: 100.5018 }, { lat: 18.7883, lng: 98.9853 })).toEqual({ mode: "flight", at: "12:00" });
  });

  it("gets in by a quarter to midnight at the latest, and has no estimate without both points", () => {
    expect(rideIn(LISBON, SYDNEY)).toEqual({ mode: "flight", at: "23:45" });
    expect(rideIn(null, ROME)).toBeNull();
    expect(rideIn(PARIS, null)).toBeNull();
  });
});
