/** @vitest-environment node */
/**
 * The saved trip page shows the trip's booking cards after the map, once they
 * are switched on for it (lib/booking/cards-on.ts): for the days on screen, the
 * trip's place, who is coming, and the trip, so a click is counted against it.
 * Asserted against the source, as the page needs a signed-in session to render.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { BOOKING_CARDS_ON } from "@/lib/booking/cards-on";

const SRC = readFileSync(join(__dirname, "TripDetailClient.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("the saved trip page's booking cards", () => {
  it("renders the cards behind the trip page's switch, for this trip's days, place and people", () => {
    expect(SRC).toContain(`{BOOKING_CARDS_ON.trip && (
          <TripBookingCards
            days={displayItinerary}
            destination={destination}
            tripIntent={trip.meta?.trip_intent}
            childrenAges={trip.meta?.children_ages}
            surface="trip"
            tripId={trip.id}
          />
        )}`);
  });

  it("puts them after the map and before the day's view", () => {
    const cards = SRC.indexOf("<TripBookingCards");
    expect(cards).toBeGreaterThan(SRC.indexOf("<TripMap"));
    expect(cards).toBeLessThan(SRC.indexOf("{todayView}"));
  });
});

describe("where the booking cards are on", () => {
  // Switching a surface on is a change to this line and to lib/booking/cards-on.ts together.
  it("is nowhere yet", () => {
    expect(BOOKING_CARDS_ON).toEqual({ plan: false, trip: false, shared: false });
  });
});
