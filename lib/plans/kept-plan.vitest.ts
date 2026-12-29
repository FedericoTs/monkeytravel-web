import { describe, expect, it } from "vitest";
import { MUST_DOS_MAX, MUST_DO_MAX_LENGTH, VIBES_MAX } from "@/lib/trips/request-limits";
import { validateTripParams } from "@/lib/trips/request-validation";
import { isKeptToken, parseKeptPlan } from "./kept-plan";

const plan = () => ({
  destination: "Lisbon, Portugal",
  startDate: "2027-03-15",
  endDate: "2027-03-17",
  itinerary: {
    destination: { name: "Lisbon", country: "Portugal", description: "", best_for: [], weather_note: "" },
    days: [
      {
        day_number: 1,
        activities: [
          { name: "Belém Tower", image_url: "https://images.pexels.com/photos/1/belem.jpeg", booking_url: "https://tickets.example/belem" },
          { name: "Tram 28", image_url: "javascript:alert(1)", booking_url: "http://plain.example", official_website: "//evil.example" },
          { name: "Alfama", image_url: "/api/images/wikimedia/abc-500.jpg?a=x&l=CC0&f=x.jpg", official_website: "https://alfama.example" },
        ],
      },
    ],
    trip_summary: { total_estimated_cost: 400, currency: "EUR", highlights: [], packing_suggestions: [] },
    booking_links: {
      flights: [{ url: "https://flights.example", label: "Flights" }, { url: "data:text/html,x", label: "Bad" }],
      hotels: [],
    },
  },
  pace: "moderate",
  vibes: ["foodie", "cultural", "made-up"],
  budgetTier: "balanced",
  travelStyle: "classic",
  tripIntent: "group",
  flexibleDates: true,
  mustDos: ["Pastéis de Belém", 42],
  dietary: ["vegan", "carnivore"],
  stay: { name: " Memmo  Alfama ", coordinates: { lat: 38.7111, lng: -9.1306 } },
});

describe("parseKeptPlan", () => {
  it("keeps what the planner needs to put a plan back on screen", () => {
    const kept = parseKeptPlan(plan())!;
    expect(kept).toMatchObject({
      destination: "Lisbon, Portugal",
      startDate: "2027-03-15",
      endDate: "2027-03-17",
      pace: "moderate",
      vibes: ["foodie", "cultural"],
      budgetTier: "balanced",
      travelStyle: "classic",
      tripIntent: "group",
      flexibleDates: true,
      mustDos: ["Pastéis de Belém"],
      dietary: ["vegan"],
      stay: { name: "Memmo Alfama", coordinates: { lat: 38.7111, lng: -9.1306 } },
    });
    expect(kept.itinerary.days).toHaveLength(1);
  });

  it("lets through https links and this site's own paths, nothing else", () => {
    const [belem, tram, alfama] = parseKeptPlan(plan())!.itinerary.days[0].activities as unknown as Array<Record<string, unknown>>;
    expect(belem.image_url).toBe("https://images.pexels.com/photos/1/belem.jpeg");
    expect(belem.booking_url).toBe("https://tickets.example/belem");
    expect(tram).not.toHaveProperty("image_url");
    expect(tram).not.toHaveProperty("booking_url");
    expect(tram).not.toHaveProperty("official_website");
    expect(alfama.image_url).toBe("/api/images/wikimedia/abc-500.jpg?a=x&l=CC0&f=x.jpg");
    expect(alfama.official_website).toBe("https://alfama.example");
    expect(parseKeptPlan(plan())!.itinerary.booking_links?.flights.map((l) => l.url)).toEqual(["https://flights.example"]);
  });

  it("leaves out photos the site doesn't show", () => {
    const photos = ["https://upload.wikimedia.org/belem.jpg", "/api/places/photo?name=places%2Fx%2Fphotos%2Fp&w=600&h=400", "/api/images/wikimedia/abc-500.jpg?a=x&l=CC+BY-SA+3.0&f=x.jpg"];
    for (const image_url of photos) {
      const kept = plan() as { itinerary: { days: Array<{ activities: Array<Record<string, unknown>> }> } };
      kept.itinerary.days[0].activities[0].image_url = image_url;
      expect(parseKeptPlan(kept)!.itinerary.days[0].activities[0], image_url).not.toHaveProperty("image_url");
    }
  });

  it("keeps a plan's tours and its way between cities, safe links only, and gives neither to a plan without them", () => {
    expect(Object.keys(parseKeptPlan(plan())!.itinerary.booking_links ?? {})).toEqual(["flights", "hotels"]);
    const withMore = plan() as { itinerary: { booking_links: Record<string, unknown> } };
    withMore.itinerary.booking_links = {
      flights: [],
      hotels: [],
      tours: [{ provider: "GetYourGuide", url: "https://tours.example/lisbon", label: "Tours" }, { provider: "Bad", url: "http://tours.example/plain", label: "Bad" }],
      rides: [{ provider: "Google Maps", url: "https://rides.example/a-b", label: "Ride", city: "Lisbon → Porto" }, { provider: "Bad", url: "data:text/html,x", label: "Bad" }],
    };
    const kept = parseKeptPlan(withMore)!.itinerary.booking_links;
    expect(kept?.tours?.map((l) => l.url)).toEqual(["https://tours.example/lisbon"]);
    expect(kept?.rides).toEqual([{ provider: "Google Maps", url: "https://rides.example/a-b", label: "Ride", city: "Lisbon → Porto" }]);
  });

  it("drops values the planner has no use for", () => {
    const kept = parseKeptPlan({ ...plan(), pace: "frantic", budgetTier: "infinite", travelStyle: "x", tripIntent: "unspecified", flexibleDates: "yes", stay: { name: "  " } })!;
    expect(kept).not.toHaveProperty("stay");
    expect(kept).not.toHaveProperty("pace");
    expect(kept).not.toHaveProperty("budgetTier");
    expect(kept).not.toHaveProperty("travelStyle");
    expect(kept).not.toHaveProperty("tripIntent");
    expect(kept).not.toHaveProperty("flexibleDates");
  });

  it("holds no more than the server takes when the plan is made again", () => {
    const vibes = ["foodie", "cultural", "nature", "urban", "retro", "wellness"];
    const wishes = Array.from({ length: MUST_DOS_MAX + 2 }, (_, i) => `Wish ${i}`);
    const kept = parseKeptPlan({ ...plan(), vibes, mustDos: ["x".repeat(MUST_DO_MAX_LENGTH + 40), ...wishes] })!;
    expect(kept.vibes).toEqual(vibes.slice(0, VIBES_MAX));
    expect(kept.mustDos).toHaveLength(MUST_DOS_MAX);
    expect(kept.mustDos![0]).toHaveLength(MUST_DO_MAX_LENGTH);
    const again = validateTripParams({
      destination: kept.destination,
      startDate: "2099-08-11",
      endDate: "2099-08-15",
      budgetTier: "balanced",
      pace: "moderate",
      interests: [],
      vibes: kept.vibes!,
      mustDos: kept.mustDos,
    });
    expect(again).toEqual({ valid: true });
  });

  it("is not a plan without a place, valid dates and days with activities", () => {
    expect(parseKeptPlan(null)).toBeNull();
    expect(parseKeptPlan({ ...plan(), destination: " " })).toBeNull();
    expect(parseKeptPlan({ ...plan(), startDate: "2027-02-31" })).toBeNull();
    expect(parseKeptPlan({ ...plan(), endDate: "2027-03-14" })).toBeNull();
    const base = plan();
    expect(parseKeptPlan({ ...base, itinerary: { ...base.itinerary, days: [] } })).toBeNull();
    expect(parseKeptPlan({ ...base, itinerary: { ...base.itinerary, days: Array(22).fill({ activities: [] }) } })).toBeNull();
    expect(parseKeptPlan({ ...base, itinerary: { ...base.itinerary, days: [{ day_number: 1 }] } })).toBeNull();
    expect(parseKeptPlan({ ...base, itinerary: { ...base.itinerary, trip_summary: undefined } })).toBeNull();
  });
});

describe("isKeptToken", () => {
  it("is 22 base64url characters", () => {
    expect(isKeptToken("AbCdEfGhIjKlMnOpQrSt_-")).toBe(true);
    expect(isKeptToken("AbCdEfGhIjKlMnOpQrSt_")).toBe(false);
    expect(isKeptToken("AbCdEfGhIjKlMnOpQrSt.x")).toBe(false);
    expect(isKeptToken(null)).toBe(false);
  });
});
