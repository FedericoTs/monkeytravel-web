/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import enTrips from "@/messages/en/trips.json";
import type { Activity } from "@/types";
import ActivityCard from "./ActivityCard";
import EditableActivityCard from "./trip/EditableActivityCard";

/** "More" on a stop's card unfolds its tips: without any, there is nothing to unfold on a wide screen. */
const stop = (tips?: string[]) =>
  ({ id: "a1", name: "Belém Tower", type: "attraction", start_time: "10:00", duration_minutes: 60, description: "", location: "Lisbon", estimated_cost: { amount: 0, currency: "EUR", tier: "free" }, tips, booking_required: false }) as unknown as Activity;
const show = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ common: enCommon, trips: enTrips }} onError={() => {}}>
      {ui}
    </NextIntlClientProvider>,
  );
const editable = (tips?: string[]) => (
  <EditableActivityCard activity={stop(tips)} index={0} isEditMode={false} onDelete={() => {}} onUpdate={() => {}} onMoveToDay={() => {}} onRegenerate={() => {}} availableDays={[1]} currentDayIndex={0} />
);
const more = () => screen.queryByRole("button", { name: enCommon.buttons.more });

describe.each([
  ["a plan's card", (tips?: string[]) => <ActivityCard activity={stop(tips)} index={0} />],
  ["a saved trip's card", editable],
])("%s", (_name, card) => {
  it("unfolds the stop's tips", () => {
    show(card(["Go at opening"]));
    expect(more()!.className).not.toContain("hidden");
    expect(screen.queryByText("Go at opening")).toBeNull();
    fireEvent.click(more()!);
    expect(screen.getByText("Go at opening")).toBeTruthy();
  });
});

describe("a stop without tips", () => {
  it.each([[undefined], [[]]])("has nothing to unfold on a saved trip's card (%j)", (tips) => {
    show(editable(tips));
    expect(more()).toBeNull();
  });

  it("keeps More on a phone, where it opens the stop's sheet", () => {
    show(<ActivityCard activity={stop()} index={0} />);
    expect(more()!.className).toContain("sm:hidden");
  });
});
