/** @vitest-environment node */
/**
 * The saved trip page opens the trip's booking cards from a chip in the row
 * under the header, once they are switched on for it (lib/booking/cards-on.ts),
 * and only while they have something to show: for the days on screen, the
 * trip's place, who is coming, and the trip, so a click is counted against it.
 * The plan comes first on that page, and the cards are taller than a phone's
 * screen, so they are never a block above the days. Asserted against the
 * source, as the page needs a signed-in session to render.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { BOOKING_CARDS_ON } from "@/lib/booking/cards-on";

const SRC = readFileSync(join(__dirname, "TripDetailClient.tsx"), "utf8").replace(/\r\n/g, "\n");
const PAGE = readFileSync(join(__dirname, "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("the saved trip page's booking cards", () => {
  it("open from a chip behind the trip page's switch, for this trip's days, place and people", () => {
    expect(SRC).toContain(`if (BOOKING_CARDS_ON.trip && hasBookingCards(displayItinerary, destination, new Date().toISOString().slice(0, 10))) {
    stripItems.push({
      id: "travel",
      label: t("bookingCards.chip"),
      content: (
        <TripBookingCards
          days={displayItinerary}
          destination={destination}
          tripIntent={trip.meta?.trip_intent}
          childrenAges={trip.meta?.children_ages}
          surface="trip"
          tripId={trip.id}
          airports={airports}
          className=""
        />
      ),
    });
  }`);
  });

  it("name the airports the server found near the trip's cities, only behind the switch: the list stays on the server", () => {
    expect(PAGE).toContain("airports={BOOKING_CARDS_ON.trip ? flightAirports(itinerary, getTripDestination(trip)) : undefined}");
    expect(PAGE).toContain(`import { flightAirports } from "@/lib/booking/airports";`);
    expect(SRC).not.toMatch(/@\/lib\/booking\/airports"/);
  });

  // Its own name: "book" was the list of the stops to book, which stays gone (plan-first.vitest.ts).
  it("put the chip after confirming the trip and before getting ready", () => {
    const chip = SRC.indexOf(`id: "travel"`);
    expect(chip).toBeGreaterThan(SRC.indexOf(`id: "confirm"`));
    expect(chip).toBeLessThan(SRC.indexOf(`id: "ready"`));
  });

  it("are nowhere else on the page", () => {
    expect(SRC.indexOf("<TripBookingCards")).toBe(SRC.lastIndexOf("<TripBookingCards"));
    expect(SRC.indexOf("<TripBookingCards")).toBeLessThan(SRC.indexOf("const todayView"));
  });
});

describe("where the booking cards are on", () => {
  // Switching a surface on is a change to this line and to lib/booking/cards-on.ts together.
  it("is the saved trip and the page its share link opens, not yet the plan screen", () => {
    expect(BOOKING_CARDS_ON).toEqual({ plan: false, trip: true, shared: true });
  });
});
