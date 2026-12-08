/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import type { ItineraryDraft } from "@/hooks/useItineraryDraft";
import type { SessionTripSnapshot } from "@/hooks/useSessionTripStack";
import type { GeneratedItinerary } from "@/types";
import { tripParamsFromBody } from "@/lib/ai/generation-caller";
import { parseKeptPlan } from "@/lib/plans/kept-plan";
import { insertTrip, type PersistInput } from "@/lib/trips/persistTrip";
import { FRESH_ANSWERS, keptPlanOf, linkedOccasion, occasionEvening, occasionsFor, tripOccasion, type WizardAnswers } from "./answers";
import { applyDraft, applyKeptPlan, applySessionTrip, type KeptPlanTargets } from "./apply-draft";
import { generationRequest } from "./generation-request";

/**
 * A special trip (honeymoon, anniversary, birthday) travels with its plan through every place below, as "Who's
 * coming?" does. A couple is offered all three, anyone else who said who's coming a birthday; a day goes with an
 * anniversary or a birthday when it's a real date. Each place drops anything else: a body, a stored draft or a tray
 * entry can hold any value.
 */

const trip = { destination: "Lisbon, Portugal", startDate: "2027-05-10", endDate: "2027-05-12" };

// Who's coming, the special trip and its day as sent or stored, and what a place keeps of them.
const KEPT: Array<[string, unknown, unknown, { occasion: string; occasionDate?: string }]> = [
  ["couple", "honeymoon", undefined, { occasion: "honeymoon" }],
  ["couple", "honeymoon", "2027-05-11", { occasion: "honeymoon" }],
  ["couple", "anniversary", "2027-05-11", { occasion: "anniversary", occasionDate: "2027-05-11" }],
  ["couple", "birthday", undefined, { occasion: "birthday" }],
  ["group", "birthday", "2027-05-12", { occasion: "birthday", occasionDate: "2027-05-12" }],
  ["family", "birthday", "2027-05-10", { occasion: "birthday", occasionDate: "2027-05-10" }],
  ["solo", "birthday", "May 11", { occasion: "birthday" }],
];
const DROPPED: Array<[string, unknown, unknown]> = [
  ["family", "honeymoon", undefined],
  ["solo", "anniversary", "2027-05-11"],
  ["group", "honeymoon", undefined],
  ["unspecified", "birthday", "2027-05-11"],
  ["couple", "proposal", undefined],
  ["couple", "Anniversary", undefined],
  ["couple", ["birthday"], undefined],
  ["couple", null, "2027-05-11"],
];

const itinerary = {
  destination: { name: "Lisbon", description: "", weather_note: "", best_for: [] },
  days: [{ day_number: 1, activities: [{ id: "a0", name: "A0", type: "attraction" }] }],
  trip_summary: { total_estimated_cost: 900, currency: "EUR", highlights: [], packing_suggestions: [] },
  booking_links: {},
} as unknown as GeneratedItinerary;

const answers = (tripIntent: string, occasion: unknown, occasionDate: unknown): WizardAnswers =>
  ({ ...FRESH_ANSWERS, ...trip, tripIntent, occasion, occasionDate }) as WizardAnswers;

function targets() {
  return {
    setDestination: vi.fn(),
    setStartDate: vi.fn(),
    setEndDate: vi.fn(),
    setPace: vi.fn(),
    setSelectedVibes: vi.fn(),
    setBudgetTier: vi.fn(),
    setTravelStyle: vi.fn(),
    setAnchors: vi.fn(),
    setMustDos: vi.fn(),
    setDietary: vi.fn(),
    setTripIntent: vi.fn(),
    setChildrenAges: vi.fn(),
    setOccasion: vi.fn(),
    setOccasionDate: vi.fn(),
    setArrival: vi.fn(),
    setDeparture: vi.fn(),
    setStay: vi.fn(),
    setFlexibleDates: vi.fn(),
    setGeneratedItinerary: vi.fn(),
    registerRestore: vi.fn(),
    setDestinationCoords: vi.fn(),
    setMultiCityMode: vi.fn(),
  } satisfies KeptPlanTargets;
}

const stored = (tripIntent: string, occasion: unknown, occasionDate: unknown) => ({ ...trip, tripIntent, occasion, occasionDate });
const draft = (who: string, o: unknown, d: unknown) =>
  ({ generatedItinerary: itinerary, pace: "moderate", vibes: [], budgetTier: "balanced", savedAt: 1, ...stored(who, o, d) }) as unknown as ItineraryDraft;
const entry = (who: string, o: unknown, d: unknown) =>
  ({ id: "s1", createdAt: 1, dayCount: 1, itinerary, pace: "moderate", vibes: [], budgetTier: "balanced", ...stored(who, o, d) }) as unknown as SessionTripSnapshot;
const kept = (who: string, o: unknown, d: unknown) => parseKeptPlan({ ...stored(who, o, d), itinerary });
const current = { pace: "moderate", vibes: [], budgetTier: "balanced", tripIntent: "solo" as const };

/** Only the two fields, as a place holds them (nothing when it holds none). */
const pair = (v: { occasion?: unknown; occasionDate?: unknown } | null | undefined) =>
  v?.occasion === undefined || v.occasion === null ? null : { occasion: v.occasion, ...(v.occasionDate ? { occasionDate: v.occasionDate } : {}) };

/** The special trip on the saved trip's row (trip_meta), from the answers the wizard saves with. */
async function savedOccasion(tripIntent: string, occasion: unknown, occasionDate: unknown): Promise<unknown> {
  const rows: Array<Record<string, unknown>> = [];
  const client = {
    rpc: (_fn: string, args: { p_row: Record<string, unknown> }) => {
      rows.push(args.p_row);
      return { single: async () => ({ data: { trip_id: "trip-1", reused: false }, error: null }) };
    },
  };
  const input = {
    itinerary,
    formState: { ...trip, derivedInterests: [], travelStyle: "classic", tripIntent, occasion, occasionDate },
  } as unknown as PersistInput;
  await insertTrip(client as never, input, "user-1");
  return (rows[0].trip_meta as Record<string, unknown>).occasion ?? null;
}

const sent = (a: WizardAnswers) =>
  pair(generationRequest(a, { legs: [], interests: [], seasonalContext: null, requirements: "", locale: "en" }).body as never);

/** Where the plan itself carries the special trip, as its two fields. */
const PLAN: Array<[string, (who: string, o: unknown, d: unknown) => unknown]> = [
  ["the request the wizard sends", (who, o, d) => sent(answers(who, o, d))],
  ["a kept plan, made from the answers", (who, o, d) => pair(keptPlanOf(answers(who, o, d), itinerary))],
  ["a kept plan, read back", (who, o, d) => pair(kept(who, o, d))],
];

/** Where the wizard's fields get it back; none is null for both: what was on screen is replaced. */
const FIELD: Array<[string, (who: string, o: unknown, d: unknown) => unknown]> = [
  ["a restored draft's wizard fields", (who, o, d) => {
    const to = targets();
    applyDraft(draft(who, o, d), to);
    return pair({ occasion: to.setOccasion.mock.calls[0]?.[0], occasionDate: to.setOccasionDate.mock.calls[0]?.[0] });
  }],
  ["a restored draft's tray entry", (who, o, d) => {
    const to = targets();
    applyDraft(draft(who, o, d), to);
    return pair(to.registerRestore.mock.calls[0][0] as never);
  }],
  ["an opened kept plan's wizard fields", (who, o, d) => {
    const to = targets();
    applyKeptPlan(kept(who, o, d)!, to, current);
    return pair({ occasion: to.setOccasion.mock.calls[0]?.[0], occasionDate: to.setOccasionDate.mock.calls[0]?.[0] });
  }],
  ["an opened kept plan's tray entry", (who, o, d) => {
    const to = targets();
    applyKeptPlan(kept(who, o, d)!, to, current);
    return pair(to.registerRestore.mock.calls[0][0] as never);
  }],
  ["a tray entry put back", (who, o, d) => {
    const to = targets();
    applySessionTrip(entry(who, o, d), to);
    return pair({ occasion: to.setOccasion.mock.calls[0]?.[0], occasionDate: to.setOccasionDate.mock.calls[0]?.[0] });
  }],
];

describe("a special trip as its plan carries it", () => {
  for (const [place, keeps] of [...PLAN, ...FIELD]) {
    it(`${place}: keeps one offered to who's coming, with a real day for an anniversary or a birthday`, () => {
      for (const [who, o, d, want] of KEPT) expect(keeps(who, o, d), `${who} ${o} ${d}`).toEqual(want);
    });
    it(`${place}: drops anything else`, () => {
      for (const [who, o, d] of DROPPED) expect(keeps(who, o, d), `${who} ${JSON.stringify(o)}`).toBeNull();
    });
  }

  it("the saved trip's row keeps the special trip with the evening its plan gave it", async () => {
    expect(await savedOccasion("couple", "anniversary", "2027-05-10")).toEqual({ kind: "anniversary", date: "2027-05-10" });
    // No day asked, or one off the trip: the day before the last, as the planner chose.
    expect(await savedOccasion("couple", "honeymoon", "2027-05-10")).toEqual({ kind: "honeymoon", date: "2027-05-11" });
    expect(await savedOccasion("group", "birthday", undefined)).toEqual({ kind: "birthday", date: "2027-05-11" });
    expect(await savedOccasion("couple", "birthday", "2027-06-01")).toEqual({ kind: "birthday", date: "2027-05-11" });
    for (const [who, o, d] of DROPPED) expect(await savedOccasion(who, o, d), `${who} ${JSON.stringify(o)}`).toBeNull();
  });

  it("the server reads the request into the same evening", () => {
    for (const [who, o, d] of KEPT) {
      const body = sent(answers(who, o, d)) as { occasion: string; occasionDate?: string };
      const read = tripParamsFromBody({ ...trip, tripIntent: who, ...body }, {}).occasion;
      expect(read, `${who} ${o}`).toEqual({ kind: o, date: occasionEvening(body.occasionDate, trip.startDate, trip.endDate) });
    }
  });
});

describe("what each answer to who's coming is offered", () => {
  it("a couple all three, anyone else who said a birthday, nobody before they say", () => {
    expect(occasionsFor("couple")).toEqual(["honeymoon", "anniversary", "birthday"]);
    for (const who of ["solo", "family", "group"]) expect(occasionsFor(who), who).toEqual(["birthday"]);
    for (const who of ["unspecified", undefined, "aliens"]) expect(occasionsFor(who), String(who)).toEqual([]);
    expect(tripOccasion("couple", "anniversary", "2027-02-30")).toEqual({ occasion: "anniversary" });
  });

  it("a link's special trip: kept when the link's who's coming is offered it, else none", () => {
    expect(linkedOccasion("couple", "honeymoon")).toBe("honeymoon");
    expect(linkedOccasion("couple", "anniversary")).toBe("anniversary");
    expect(linkedOccasion("family", "birthday")).toBe("birthday");
    // A honeymoon is a couple's: a family's link, or a link that doesn't say who's coming, opens without it.
    expect(linkedOccasion("family", "honeymoon")).toBeNull();
    expect(linkedOccasion(null, "honeymoon")).toBeNull();
    expect(linkedOccasion("unspecified", "birthday")).toBeNull();
    for (const occasion of [null, "", "Honeymoon", "wedding", "proposal"]) expect(linkedOccasion("couple", occasion), String(occasion)).toBeNull();
  });

  it("the evening: the day asked when it's on the trip, else the day before the last, the last on short trips", () => {
    expect(occasionEvening("2027-05-12", "2027-05-10", "2027-05-12")).toBe("2027-05-12");
    expect(occasionEvening("2027-05-13", "2027-05-10", "2027-05-12")).toBe("2027-05-11");
    expect(occasionEvening(undefined, "2027-05-10", "2027-05-11")).toBe("2027-05-11");
    expect(occasionEvening(undefined, "2027-05-10", "2027-05-10")).toBe("2027-05-10");
  });
});
