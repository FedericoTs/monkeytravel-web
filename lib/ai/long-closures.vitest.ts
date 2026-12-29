import { describe, expect, it } from "vitest";
import { closedOn, closuresFor, isClosedPlace, LONG_CLOSURES, longClosuresLine, withoutLongClosures } from "./long-closures";
import { buildUserPrompt } from "./trip-prompt";
import type { TripCreationParams } from "@/types";

/**
 * Plans sent people to places shut for long works: the Centre Pompidou, closed
 * for renovation until 2030, was in nearly half the saved Paris trips ahead.
 */

const paris = { destination: "Paris, France", startDate: "2026-12-24", endDate: "2026-12-27" };
const berlin = { destination: "Berlin, Germany", startDate: "2027-03-10", endDate: "2027-03-13" };

describe("which closures a trip gets", () => {
  it("those of its city that cover every day of the trip", () => {
    expect(closuresFor(paris).map((c) => c.label)).toEqual(["Centre Pompidou (closed for renovation until 2030)"]);
    expect(closuresFor(berlin).map((c) => c.label)).toEqual(["Pergamonmuseum (closed for renovation until 4 June 2027)"]);
    expect(closuresFor({ ...paris, destination: "London, United Kingdom" })).toEqual([]);
  });

  it("in the planner's four languages", () => {
    expect(closuresFor({ ...paris, destination: "Parigi, Francia" })).toHaveLength(1);
    expect(closuresFor({ ...paris, destination: "París, Francia" })).toHaveLength(1);
    expect(closuresFor({ ...berlin, destination: "Berlino, Germania" })).toHaveLength(1);
    expect(closuresFor({ ...berlin, destination: "Berlín, Alemania" })).toHaveLength(1);
    expect(closuresFor({ ...berlin, destination: "Berlim, Alemanha" })).toHaveLength(1);
  });

  it("none when the place is open on some day of the trip, or the dates aren't dates", () => {
    // The Pergamonmuseum opens again on 4 June 2027.
    expect(closuresFor({ ...berlin, startDate: "2027-06-01", endDate: "2027-06-05" })).toEqual([]);
    expect(closuresFor({ ...berlin, startDate: "2027-06-04", endDate: "2027-06-08" })).toEqual([]);
    expect(closuresFor({ ...berlin, startDate: "2027-05-30", endDate: "2027-06-03" })).toHaveLength(1);
    // A trip that ends on the reopening day has a day it is open.
    expect(closuresFor({ ...berlin, startDate: "2027-05-31", endDate: "2027-06-04" })).toEqual([]);
    expect(closuresFor({ ...paris, startDate: "2030-02-01", endDate: "2030-02-04" })).toEqual([]);
    expect(closuresFor({ ...paris, startDate: "next week", endDate: "2026-12-27" })).toEqual([]);
  });

  it("each with the official page that gives its dates", () => {
    for (const c of LONG_CLOSURES) {
      expect(c.source).toMatch(/^https:\/\//);
      expect(c.from < c.until).toBe(true);
    }
  });
});

describe("which stops are the place", () => {
  const shut = [...closuresFor(paris), ...closuresFor(berlin)];

  it("what plans call it, in four languages", () => {
    for (const name of [
      "Centre Pompidou",
      "Centre Georges Pompidou",
      "Centre Pompidou (Musée National d'Art Moderne)",
      "Pompidou Center",
      "Centro Pompidou",
      "Pergamon Museum",
      "Pergamonmuseum",
      "Museo di Pergamo",
      "Museo de Pérgamo",
      "Museu de Pérgamo",
    ]) {
      expect(isClosedPlace(name, shut), name).toBe(true);
    }
  });

  it("never a look-alike that is open", () => {
    for (const name of [
      "Place Georges Pompidou",
      "Beaubourg and Le Marais walk",
      "Centre Pompidou-Metz",
      "Centre Pompidou Málaga",
      "Pergamonmuseum. Das Panorama",
      "Neues Museum",
      undefined,
    ]) {
      expect(isClosedPlace(name, shut), String(name)).toBe(false);
    }
  });
});

describe("on a given day", () => {
  it("is shut on a date inside the closure, in its city, and open outside either", () => {
    expect(closedOn("Centre Pompidou", "Paris, France", "2026-12-10")).toBe(true);
    expect(closedOn("Centre Pompidou", "Paris, France", "2031-03-01")).toBe(false);
    expect(closedOn("Centre Pompidou", "Málaga, Spain", "2026-12-10")).toBe(false);
    expect(closedOn("Musée d'Orsay", "Paris, France", "2026-12-10")).toBe(false);
    expect(closedOn(undefined, "Paris, France", "2026-12-10")).toBe(false);
  });

  it("is shut from its first day to the day before it opens again", () => {
    const works = LONG_CLOSURES.find((c) => c.label.startsWith("Centre Pompidou"))!;
    expect(closedOn("Centre Pompidou", "Paris, France", works.from)).toBe(true);
    expect(closedOn("Centre Pompidou", "Paris, France", works.until)).toBe(false);
  });
});

describe("telling the planner", () => {
  const params = (over: Partial<TripCreationParams> = {}): TripCreationParams =>
    ({ ...paris, budgetTier: "balanced", pace: "moderate", vibes: ["cultural"], interests: [], ...over }) as TripCreationParams;

  it("a line in the travel details, only for a trip it covers", () => {
    expect(longClosuresLine(paris)).toBe("Closed for the whole trip, never plan a visit: Centre Pompidou (closed for renovation until 2030).");
    expect(buildUserPrompt(params())).toContain(
      "- Closed for the whole trip, never plan a visit: Centre Pompidou (closed for renovation until 2030).\n"
    );
    expect(buildUserPrompt(params({ destination: "Porto, Portugal" }))).not.toContain("Closed for the whole trip");
  });

  it("and the place travellers kept is not offered again", () => {
    const knownPlaces = [
      { name: "Centre Pompidou", type: "museum" },
      { name: "Musée d'Orsay", type: "museum" },
    ];
    const prompt = buildUserPrompt(params(), { knownPlaces } as never);
    expect(prompt).toContain("- Musée d'Orsay (museum)");
    expect(prompt).not.toContain("- Centre Pompidou (museum)");
  });
});

describe("taking it out of a plan", () => {
  const plan = () => ({
    destination: { name: "Paris" },
    days: [
      { day_number: 1, activities: [{ name: "Louvre Museum" }, { name: "Centre Pompidou" }, { name: "Le Georges" }] },
      { day_number: 2, activities: [{ name: "Musée d'Orsay" }] },
    ],
  });

  it("drops the stop and keeps the rest, the days that didn't have it unchanged", () => {
    const before = plan();
    const { itinerary, removed } = withoutLongClosures(before, paris);
    expect(removed).toBe(1);
    expect(itinerary.days[0].activities.map((a) => a.name)).toEqual(["Louvre Museum", "Le Georges"]);
    expect(itinerary.days[1]).toBe(before.days[1]);
    expect(itinerary.destination).toBe(before.destination);
  });

  it("leaves a fixed plan at the place: it is the traveller's own", () => {
    const fixed = { name: "Centre Pompidou, the library entrance", locked: true };
    const before = { days: [{ day_number: 1, activities: [{ name: "Centre Pompidou" }, fixed, { name: "Le Georges" }] }] };
    const { itinerary, removed } = withoutLongClosures(before, paris);
    expect(removed).toBe(1);
    expect(itinerary.days[0].activities).toEqual([fixed, { name: "Le Georges" }]);
    // A plan whose only stop there is fixed is the same plan.
    const only = { days: [{ day_number: 1, activities: [fixed] }] };
    expect(withoutLongClosures(only, paris)).toEqual({ itinerary: only, removed: 0 });
  });

  it("is the same plan for a trip nothing covers", () => {
    const before = plan();
    expect(withoutLongClosures(before, { ...paris, startDate: "2030-03-01", endDate: "2030-03-04" })).toEqual({ itinerary: before, removed: 0 });
    expect(withoutLongClosures(before, { ...paris, destination: "Rome, Italy" }).itinerary).toBe(before);
  });
});

describe("Dubai's Museum of the Future, shut since September 2026 with no reopening date yet", () => {
  const dubai = { destination: "Dubai, United Arab Emirates", startDate: "2026-12-12", endDate: "2026-12-16" };

  it("is kept out of a winter trip, in the planner's languages", () => {
    expect(closuresFor(dubai).map((c) => c.label)).toEqual(["Museum of the Future (temporarily closed, no reopening date yet)"]);
    expect(closuresFor({ ...dubai, destination: "Dubái, Emiratos Árabes Unidos" })).toHaveLength(1);
    expect(isClosedPlace("Museum of the Future", closuresFor(dubai))).toBe(true);
    expect(isClosedPlace("Museo del Futuro", closuresFor(dubai))).toBe(true);
  });

  it("stays out over New Year and through February", () => {
    expect(closuresFor({ ...dubai, startDate: "2026-12-29", endDate: "2027-01-02" })).toHaveLength(1);
    expect(closuresFor({ ...dubai, startDate: "2027-02-24", endDate: "2027-02-28" })).toHaveLength(1);
  });

  it("is left to a trip that reaches into spring, when it may be open again", () => {
    expect(closuresFor({ ...dubai, startDate: "2027-02-26", endDate: "2027-03-01" })).toEqual([]);
    expect(closuresFor({ ...dubai, startDate: "2027-03-10", endDate: "2027-03-14" })).toEqual([]);
  });
});

describe("Bangkok's Vimanmek Mansion and Ananta Samakhom Throne Hall, shut since 2016 and 2017", () => {
  const bangkok = { destination: "Bangkok, Thailand", startDate: "2026-12-25", endDate: "2026-12-30" };
  const labels = (destination: string) => closuresFor({ ...bangkok, destination }).map((c) => c.label);
  const both = [
    "Vimanmek Mansion (closed since 2016, not reopening to the public)",
    "Ananta Samakhom Throne Hall (closed inside since 2017; its outside is seen from the Royal Plaza)",
  ];

  it("are kept out of a trip to Bangkok, however it is written, or to Thailand as a whole", () => {
    for (const destination of ["Bangkok, Thailand", "Bkk", "Bangkok, Chiang Mai & Krabi", "Banguecoque, Tailândia", "Thailand", "Tailandia"]) {
      expect(labels(destination), destination).toEqual(both);
    }
  });

  it("not out of a trip to another Thai place", () => {
    expect(labels("Phuket, Thailand")).toEqual([]);
    expect(labels("Chiang Mai")).toEqual([]);
  });

  it("whatever the plan calls them", () => {
    const shut = closuresFor(bangkok);
    for (const name of [
      "Vimanmek Mansion",
      "Mansión Vimanmek",
      "Palazzo Vimanmek",
      "Vimarnmek Mansion",
      "Ananta Samakhom Throne Hall",
      "Salón del Trono Ananta Samakhom",
      "Anantasamakhom Throne Hall",
      "Ananda Samakhom Throne Hall",
    ]) {
      expect(isClosedPlace(name, shut), name).toBe(true);
    }
  });

  it("but the throne hall seen from outside stays", () => {
    const shut = closuresFor(bangkok);
    for (const name of [
      "Royal Plaza & Ananta Samakhom Throne Hall",
      "Ananta Samakhom Throne Hall (exterior)",
      "Ananta Samakhom Throne Hall from outside",
      "Wat Benchamabophit",
    ]) {
      expect(isClosedPlace(name, shut), name).toBe(false);
    }
  });

  it("are taken out of a Bangkok plan", () => {
    const plan = {
      days: [
        { day_number: 1, activities: [{ name: "Vimanmek Mansion" }, { name: "Ananta Samakhom Throne Hall" }, { name: "Wat Benchamabophit" }] },
      ],
    };
    const { itinerary, removed } = withoutLongClosures(plan, bangkok);
    expect(removed).toBe(2);
    expect(itinerary.days[0].activities.map((a) => a.name)).toEqual(["Wat Benchamabophit"]);
  });
});

describe("Lisbon's Azulejo Museum, shut for works since November 2025 with no date to reopen", () => {
  const lisbon = { destination: "Lisbon, Portugal", startDate: "2026-12-21", endDate: "2026-12-25" };

  it("is kept out of a trip this winter, whatever the plan calls it", () => {
    const shut = closuresFor(lisbon);
    expect(shut.map((c) => c.label)).toEqual(["National Azulejo Museum (closed for refurbishment, no reopening date yet)"]);
    for (const name of ["National Azulejo Museum", "Museu Nacional do Azulejo", "National Tile Museum", "Museo Nacional del Azulejo", "Museo Nazionale dell'Azulejo"]) {
      expect(isClosedPlace(name, shut), name).toBe(true);
    }
    expect(closuresFor({ ...lisbon, destination: "Lisboa, Portugal" })).toHaveLength(1);
    expect(closedOn("National Azulejo Museum", "Lisbon", "2026-12-22")).toBe(true);
  });

  it("not a workshop that paints azulejos, nor on a trip to another Portuguese city", () => {
    expect(isClosedPlace("Azulejo painting workshop", closuresFor(lisbon))).toBe(false);
    expect(closuresFor({ ...lisbon, destination: "Porto, Portugal" })).toEqual([]);
  });

  it("is left to a trip that runs past the winter, when it may be open again", () => {
    expect(closuresFor({ ...lisbon, startDate: "2027-03-30", endDate: "2027-04-02" })).toEqual([]);
    expect(closuresFor({ ...lisbon, startDate: "2027-05-10", endDate: "2027-05-14" })).toEqual([]);
    expect(closedOn("National Azulejo Museum", "Lisbon", "2027-04-01")).toBe(false);
  });

  it("is taken out of a Lisbon plan, and the rest of the day stays", () => {
    const plan = { days: [{ activities: [{ name: "National Azulejo Museum" }, { name: "Cervejaria Ramiro" }] }, { activities: [{ name: "São Jorge Castle" }] }] };
    const { itinerary, removed } = withoutLongClosures(plan, lisbon);
    expect(removed).toBe(1);
    expect(itinerary.days[0].activities.map((a) => a.name)).toEqual(["Cervejaria Ramiro"]);
    expect(itinerary.days[1]).toBe(plan.days[1]);
  });
});
