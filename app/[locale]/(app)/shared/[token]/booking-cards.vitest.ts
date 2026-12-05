/** @vitest-environment node */
/**
 * The page a share link opens shows the trip's booking cards after the days,
 * once they are switched on for it (lib/booking/cards-on.ts): for the people
 * the link was sent to, each counted against the trip. Each of them books for
 * themselves, so the cards fill in no party, and a family's children's ages
 * stay off a link that can be passed on. Never on the public /trip/[slug] page,
 * the same view with no share link: a trip someone else is taking. Asserted
 * against the source, as the page needs a stored trip to render.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const SRC = readFileSync(join(__dirname, "SharedTripView.tsx"), "utf8").replace(/\r\n/g, "\n");
const PAGE = readFileSync(join(__dirname, "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("the shared trip page's booking cards", () => {
  it("show behind the shared page's switch and its link, for this trip's days and place, with no party", () => {
    expect(SRC).toContain(`{BOOKING_CARDS_ON.shared && shareToken && (
          <TripBookingCards
            days={displayItinerary}
            destination={destination}
            surface="shared"
            tripId={trip.id}
            airports={airports}
            className="mt-12"
          />
        )}`);
  });

  it("name the airports the server found near the trip's cities, only behind the switch: the list stays on the server", () => {
    expect(PAGE).toContain("airports={BOOKING_CARDS_ON.shared ? flightAirports(itinerary, destination) : undefined}");
    expect(PAGE).toContain(`import { flightAirports } from "@/lib/booking/airports";`);
    expect(SRC).not.toMatch(/@\/lib\/booking\/airports"/);
  });

  it("load apart from the page, which the public page shares and never shows them on", () => {
    expect(SRC).toContain(`const TripBookingCards = dynamic(() => import("@/components/booking/TripBookingCards"));`);
    expect(SRC).not.toMatch(/^import TripBookingCards/m);
  });

  it("come after the days and before the journey's essentials", () => {
    const cards = SRC.indexOf("<TripBookingCards");
    expect(cards).toBeGreaterThan(SRC.indexOf("<ReadOnlyItinerary"));
    expect(cards).toBeLessThan(SRC.indexOf("<TripPackingEssentials"));
    expect(SRC.indexOf("<TripBookingCards")).toBe(SRC.lastIndexOf("<TripBookingCards"));
  });
});
