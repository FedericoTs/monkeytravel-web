import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { GeneratedItinerary } from "@/types";

/**
 * After the plan, the plan screen shows the trip's booking cards once they are
 * switched on for it (lib/booking/cards-on.ts), and its list of booking links
 * until then.
 */

const switches = vi.hoisted(() => ({ plan: false, trip: false, shared: false }));
const cards = vi.hoisted(() => [] as Record<string, unknown>[]);

vi.mock("@/lib/booking/cards-on", () => ({ BOOKING_CARDS_ON: switches }));
vi.mock("@/components/booking/TripBookingCards", () => ({
  default: (props: Record<string, unknown>) => {
    cards.push(props);
    return <div data-testid="booking-cards" />;
  },
}));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/lib/locale", () => ({
  useCurrency: () => ({ convert: (n: number) => ({ formatted: String(n) }), format: (n: number) => String(n) }),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/trip/DayHeader", () => ({ default: () => null, DayBudget: () => null }));
vi.mock("@/components/trip/DayTimeline", () => ({ DayTimeline: () => null }));
vi.mock("@/components/wizard/ResultSections", () => ({
  ResultStats: () => null,
  ResultBookingLinks: () => <div data-testid="booking-links" />,
  ResultPacking: () => null,
}));

import ResultItinerary from "./ResultItinerary";

const itinerary = {
  days: [
    { day_number: 1, date: "2026-12-20", activities: [] },
    { day_number: 2, date: "2026-12-21", activities: [] },
  ],
  booking_links: { flights: [], hotels: [] },
  trip_summary: { currency: "EUR", packing_suggestions: [] },
} as unknown as GeneratedItinerary;

const show = () =>
  render(
    <ResultItinerary
      generatedItinerary={itinerary}
      fullDestination="Lisbon, Portugal"
      pace="moderate"
      resultViewMode="cards"
      setResultViewMode={vi.fn()}
      showMap={false}
      setShowMap={vi.fn()}
      travelData={new Map()}
      travelLoading={false}
      handleSaveTrip={vi.fn()}
      loading={false}
      onAskAssistant={vi.fn()}
      party={{ tripIntent: "family", childrenAges: ["3to6"] }}
    />,
  );

afterEach(() => {
  cleanup();
  cards.length = 0;
  switches.plan = false;
});

describe("the plan screen's booking", () => {
  it("lists the booking links while the cards are off", () => {
    show();
    expect(screen.getByTestId("booking-links")).toBeTruthy();
    expect(screen.queryByTestId("booking-cards")).toBeNull();
  });

  it("shows the cards for the plan's days, place and party once they are on, instead of the list", () => {
    switches.plan = true;
    show();
    expect(screen.queryByTestId("booking-links")).toBeNull();
    expect(screen.getByTestId("booking-cards")).toBeTruthy();
    expect(cards[0]).toEqual({
      days: itinerary.days,
      destination: "Lisbon, Portugal",
      tripIntent: "family",
      childrenAges: ["3to6"],
      surface: "plan",
    });
  });
});
