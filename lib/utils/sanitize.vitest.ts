import { describe, expect, it } from "vitest";
import { sanitizeItinerary } from "./sanitize";

type Day = { day_number: number; activities: Array<{ name: string; type: string; locked?: boolean }> };

const typesOf = (days: Day[]) => (sanitizeItinerary({ days }) as { days: Day[] }).days.map((d) => d.activities.map((a) => a.type));

describe("sanitizeItinerary", () => {
  it("puts each activity's type on the app's list, reading a vibe from the name", () => {
    expect(
      typesOf([
        {
          day_number: 1,
          activities: [
            { name: "Dinner at Locavore", type: "foodie" },
            { name: "Borough Market", type: "food_market" },
            { name: "Museo Nazionale", type: "museum" },
            { name: "Shibuya Crossing", type: "urban" },
          ],
        },
      ])
    ).toEqual([["restaurant", "market", "museum", "attraction"]]);
  });

  it("leaves a locked activity, the traveller's own commitment, as it is", () => {
    expect(typesOf([{ day_number: 1, activities: [{ name: "Hotel Aurora", type: "lodging", locked: true }] }])).toEqual([["lodging"]]);
  });

  it("keeps the city a stay is searched in", () => {
    const out = sanitizeItinerary({
      days: [],
      booking_links: { flights: [], hotels: [{ provider: "Booking.com", url: "https://www.booking.com/searchresults.html?ss=Lisboa", label: "x", city: "Lisboa" }] },
    }) as { booking_links: { hotels: { city?: string }[] } };
    expect(out.booking_links.hotels[0].city).toBe("Lisboa");
  });

  it("keeps a plan's tours and its way between cities, with what each names, and adds neither to a plan without them", () => {
    const out = sanitizeItinerary({
      days: [],
      booking_links: {
        flights: [],
        hotels: [],
        tours: [{ provider: "GetYourGuide", url: "https://www.getyourguide.com/s/?q=Lyon", label: "x", city: "Lyon" }],
        rides: [{ provider: "Google Maps", url: "https://www.google.com/maps/dir/?api=1&origin=Paris&destination=Lyon&travelmode=transit", label: "x", city: "Paris → Lyon" }],
      },
    }) as { booking_links: { tours?: { provider: string; url: string; city?: string }[]; rides?: { url: string; city?: string }[] } };
    expect(out.booking_links.tours).toEqual([{ provider: "GetYourGuide", url: "https://www.getyourguide.com/s/?q=Lyon", city: "Lyon" }]);
    expect(out.booking_links.rides?.[0].city).toBe("Paris → Lyon");
    expect(out.booking_links.rides?.[0].url).toContain("travelmode=transit");
    const plain = sanitizeItinerary({ days: [], booking_links: { flights: [], hotels: [] } }) as { booking_links: Record<string, unknown> };
    expect(Object.keys(plain.booking_links)).toEqual(["flights", "hotels"]);
    // A link that isn't one is emptied, as a stay's is.
    const bad = sanitizeItinerary({ days: [], booking_links: { flights: [], hotels: [], tours: [{ provider: "x", url: "javascript:alert(1)" }] } }) as {
      booking_links: { tours: { url: string }[] };
    };
    expect(bad.booking_links.tours[0].url).not.toContain("javascript");
  });
});
