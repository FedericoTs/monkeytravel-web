import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enTrips from "@/messages/en/trips.json";
import type { UpcomingTrip } from "@/hooks/useUpcomingTripTo";

let trip: UpcomingTrip | null = null;
const asked = vi.fn();
const capture = vi.fn();
vi.mock("@/hooks/useUpcomingTripTo", () => ({
  useUpcomingTripTo: (...args: unknown[]) => {
    asked(...args);
    return trip;
  },
}));
vi.mock("@/lib/posthog/events", () => ({ capture: (...args: unknown[]) => capture(...args) }));
vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const { default: SavedTripDates } = await import("./SavedTripDates");
const note = () => (
  <NextIntlClientProvider locale="en" messages={{ trips: enTrips }}>
    <SavedTripDates userId="me" destination="Rome, Italy" locale="en" />
  </NextIntlClientProvider>
);

beforeEach(() => {
  vi.clearAllMocks();
  trip = { id: "trip-1", title: "Rome Trip", start_date: "2027-07-17", end_date: "2027-07-25" };
});
afterEach(cleanup);

describe("SavedTripDates", () => {
  it("names the trip and its dates, and links to that trip's dates", () => {
    const { rerender } = render(note());
    expect(asked).toHaveBeenCalledWith("me", "Rome, Italy");
    expect(screen.getByRole("status").textContent).toContain("You already have “Rome Trip”, Jul 17 – 25, 2027.");
    const link = screen.getByRole("link", { name: enTrips.wizard.changeDates.savedTripLink });
    expect(link.getAttribute("href")).toBe("/trips/trip-1?open=dates");
    rerender(note());
    expect(capture.mock.calls).toEqual([["wizard_saved_trip_dates", { action: "shown" }]]);
    fireEvent.click(link);
    expect(capture).toHaveBeenLastCalledWith("wizard_saved_trip_dates", { action: "opened" });
  });

  it("counts one trip once, when they look at another place and come back", () => {
    const rome = trip;
    const { rerender } = render(note());
    trip = null;
    rerender(note());
    trip = rome;
    rerender(note());
    expect(screen.getByRole("status")).toBeTruthy();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("is nothing without a trip there", () => {
    trip = null;
    const { container } = render(note());
    expect(container.textContent).toBe("");
    expect(capture).not.toHaveBeenCalled();
  });
});
