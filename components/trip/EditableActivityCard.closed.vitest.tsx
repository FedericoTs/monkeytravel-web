import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import enTrips from "@/messages/en/trips.json";
import type { Activity } from "@/types";

const capture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/posthog/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/posthog/events")>()),
  capture,
}));
vi.mock("@/lib/locale", () => ({
  useCurrency: () => ({ convert: (amount: number, from: string) => ({ formatted: `${from} ${amount}` }) }),
}));

import EditableActivityCard from "./EditableActivityCard";

// Planned on Tuesday 15 December 2026, the day of the week the Louvre shuts.
const louvre: Activity = {
  id: "a1",
  time_slot: "morning",
  start_time: "10:00",
  duration_minutes: 120,
  name: "Louvre Museum",
  type: "museum",
  description: "Paintings and antiquities.",
  location: "Paris",
  tips: [],
  booking_required: false,
  estimated_cost: { amount: 22, currency: "EUR", tier: "moderate" },
  closing: { dates: ["2026-12-15"], source: "https://www.louvre.fr/en/visit/hours-admission" },
};
const days = [
  { dayNumber: 1, date: "2026-12-14", count: 3 },
  { dayNumber: 2, date: "2026-12-15", count: 2 },
  { dayNumber: 3, date: "2026-12-16", count: 1 },
];

const card = (isEditMode: boolean, onMoveToDay = vi.fn(), currentDayIndex = 1) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ common: enCommon, trips: enTrips }}>
      <EditableActivityCard
        activity={louvre}
        index={0}
        currency="USD"
        showGallery={false}
        isEditMode={isEditMode}
        onDelete={() => {}}
        onUpdate={() => {}}
        onMoveToDay={onMoveToDay}
        onRegenerate={() => {}}
        availableDays={[1, 2, 3]}
        currentDayIndex={currentDayIndex}
        dayOptions={days}
      />
    </NextIntlClientProvider>
  );

afterEach(() => {
  cleanup();
  capture.mockClear();
});

// The note says a stop is planned on a day its place is shut. Where the trip can be edited, it moves the stop too.
describe("a stop planned on a day its place is shut", () => {
  it("moves from the note to a day the place is open, with the shut days marked", () => {
    const onMoveToDay = vi.fn();
    card(true, onMoveToDay);
    fireEvent.click(screen.getByRole("button", { name: enCommon.activity.closedMove }));
    expect(capture).toHaveBeenCalledWith("closing_note_move_opened", { days_shut: 1 });
    expect(screen.getByTestId("move-to-day-2").textContent).toContain(enTrips.editActivity.moveSheetClosed);
    expect(screen.getByTestId("move-to-day-3").textContent).not.toContain(enTrips.editActivity.moveSheetClosed);
    fireEvent.click(screen.getByTestId("move-to-day-3"));
    expect(onMoveToDay).toHaveBeenCalledWith(2);
  });

  it("only says it once the stop is on a day the place is open", () => {
    // Moved to Wednesday 16: the note still names the Tuesday, with nothing left to move.
    const { container } = card(true, vi.fn(), 2);
    expect(container.textContent).toContain("Closed Tue, Dec 15");
    expect(screen.queryByRole("button", { name: enCommon.activity.closedMove })).toBeNull();
  });

  it("only says it where the trip can't be edited", () => {
    const { container } = card(false);
    expect(container.textContent).toContain("Closed Tue, Dec 15");
    expect(screen.queryByRole("button", { name: enCommon.activity.closedMove })).toBeNull();
  });
});
