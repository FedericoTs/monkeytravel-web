import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";

const captured = vi.hoisted(() => vi.fn());
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  useLocale: () => "en",
}));
vi.mock("@/lib/posthog/events", () => ({ captureTripIntentSelected: captured }));

import TripOptions from "./TripOptions";

type Props = ComponentProps<typeof TripOptions>;
const setTravelStyle = vi.fn();
const setTripIntent = vi.fn();
const setChildrenAges = vi.fn();
const setOccasion = vi.fn();
const setOccasionDate = vi.fn();
const options = (over: Partial<Props> = {}) =>
  render(
    <TripOptions
      travelStyle="classic"
      setTravelStyle={setTravelStyle}
      tripIntent="unspecified"
      setTripIntent={setTripIntent}
      childrenAges={[]}
      setChildrenAges={setChildrenAges}
      occasion={null}
      setOccasion={setOccasion}
      occasionDate={null}
      setOccasionDate={setOccasionDate}
      startDate="2027-05-10"
      endDate="2027-05-12"
      {...over}
    />
  );

beforeEach(() => [captured, setTravelStyle, setTripIntent, setChildrenAges, setOccasion, setOccasionDate].forEach((fn) => fn.mockClear()));
afterEach(cleanup);

const ageButtons = () => screen.queryAllByRole("button").filter((b) => /wizard\.step1\.ages\./.test(b.textContent ?? ""));

describe("TripOptions", () => {
  it("shows backpacker mode only while it is on, and switches it off", () => {
    options();
    expect(screen.queryByText("wizard.step1.backpackerModeOn")).toBeNull();
    cleanup();

    options({ travelStyle: "backpacker" });
    const on = screen.getByRole("button", { name: /wizard\.step1\.backpackerModeOn/ });
    expect(on.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(on);
    expect(setTravelStyle).toHaveBeenCalledWith("classic");
  });

  it("records who's coming, and whether the planner changed their answer", () => {
    options();
    fireEvent.click(screen.getByRole("button", { name: /wizard\.step1\.justMe/ }));
    expect(setTripIntent).toHaveBeenLastCalledWith("solo");
    expect(captured).toHaveBeenLastCalledWith({ intent: "solo", changed: false });
    cleanup();

    options({ tripIntent: "solo" });
    expect(screen.getByRole("button", { name: /wizard\.step1\.justMe/ }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /wizard\.step1\.withFriends/ }));
    expect(setTripIntent).toHaveBeenLastCalledWith("group");
    expect(captured).toHaveBeenLastCalledWith({ intent: "group", changed: true });
  });

  it("offers four answers, in order, and records a couple and a family", () => {
    options();
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels.filter((l) => /justMe|couple|family|withFriends/.test(l ?? ""))).toEqual([
      expect.stringContaining("wizard.step1.justMe"),
      expect.stringContaining("wizard.step1.couple"),
      expect.stringContaining("wizard.step1.family"),
      expect.stringContaining("wizard.step1.withFriends"),
    ]);
    fireEvent.click(screen.getByRole("button", { name: /wizard\.step1\.couple/ }));
    expect(setTripIntent).toHaveBeenLastCalledWith("couple");
    fireEvent.click(screen.getByRole("button", { name: /wizard\.step1\.family/ }));
    expect(setTripIntent).toHaveBeenLastCalledWith("family");
    expect(captured).toHaveBeenLastCalledWith({ intent: "family", changed: false });
  });

  it("tells only friends that they can invite each other to vote", () => {
    for (const tripIntent of ["couple", "family"] as const) {
      options({ tripIntent });
      expect(screen.queryByText("wizard.step1.withFriendsHint")).toBeNull();
      cleanup();
    }
  });

  it("tells a group what happens next", () => {
    options({ tripIntent: "group" });
    expect(screen.getByText("wizard.step1.withFriendsHint")).toBeTruthy();
    cleanup();
    options({ tripIntent: "solo" });
    expect(screen.queryByText("wizard.step1.withFriendsHint")).toBeNull();
  });

  it("asks a family how old the children are, and no one else", () => {
    for (const tripIntent of ["unspecified", "solo", "couple", "group"] as const) {
      options({ tripIntent, childrenAges: ["under3"] });
      expect(screen.queryByRole("group", { name: /wizard\.step1\.ages\.label/ }), tripIntent).toBeNull();
      expect(ageButtons(), tripIntent).toEqual([]);
      cleanup();
    }

    options({ tripIntent: "family" });
    expect(screen.getByRole("group", { name: /wizard\.step1\.ages\.label/ })).toBeTruthy();
    expect(screen.getByText("wizard.step1.ages.hint")).toBeTruthy();
    expect(ageButtons().map((b) => b.textContent)).toEqual([
      "wizard.step1.ages.under3",
      "wizard.step1.ages.3to6",
      "wizard.step1.ages.7to12",
      "wizard.step1.ages.teen",
    ]);
  });

  it("shows the ages picked, several at once", () => {
    options({ tripIntent: "family", childrenAges: ["under3", "teen"] });
    expect(ageButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "true"]);
  });

  it("adds an age to those picked, youngest first, and takes one off", () => {
    options({ tripIntent: "family", childrenAges: ["teen"] });
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.ages.3to6" }));
    expect(setChildrenAges).toHaveBeenLastCalledWith(["3to6", "teen"]);
    cleanup();

    options({ tripIntent: "family", childrenAges: ["under3", "7to12"] });
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.ages.under3" }));
    expect(setChildrenAges).toHaveBeenLastCalledWith(["7to12"]);
    expect(setTripIntent).not.toHaveBeenCalled();
  });
});

const occasionButtons = () =>
  screen.queryAllByRole("button").filter((b) => /wizard\.step1\.occasion\./.test(b.textContent ?? "")).map((b) => b.textContent);

describe("a special trip on step 1", () => {
  it("is offered once who's coming is answered: a couple all three, anyone else a birthday", () => {
    options();
    expect(occasionButtons()).toEqual([]);
    cleanup();
    options({ tripIntent: "couple" });
    expect(screen.getByRole("group", { name: /wizard\.step1\.occasion\.label/ })).toBeTruthy();
    expect(occasionButtons()).toEqual(["wizard.step1.occasion.honeymoon", "wizard.step1.occasion.anniversary", "wizard.step1.occasion.birthday"]);
    for (const who of ["solo", "family", "group"] as const) {
      cleanup();
      options({ tripIntent: who });
      expect(occasionButtons(), who).toEqual(["wizard.step1.occasion.birthday"]);
    }
  });

  it("is picked with a tap and cleared with a second, the day starting over each time", () => {
    options({ tripIntent: "couple" });
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.occasion.anniversary" }));
    expect(setOccasion).toHaveBeenLastCalledWith("anniversary");
    expect(setOccasionDate).toHaveBeenLastCalledWith(null);
    cleanup();
    options({ tripIntent: "couple", occasion: "anniversary", occasionDate: "2027-05-11" });
    const picked = screen.getByRole("button", { name: "wizard.step1.occasion.anniversary" });
    expect(picked.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("wizard.step1.occasion.hint.anniversary")).toBeTruthy();
    fireEvent.click(picked);
    expect(setOccasion).toHaveBeenLastCalledWith(null);
    expect(setOccasionDate).toHaveBeenLastCalledWith(null);
  });

  it("asks an anniversary's or a birthday's day among the trip's days, and none for a honeymoon", () => {
    options({ tripIntent: "couple", occasion: "birthday" });
    const day = screen.getByLabelText("wizard.step1.occasion.day") as HTMLSelectElement;
    expect([...day.options].map((o) => o.value)).toEqual(["", "2027-05-10", "2027-05-11", "2027-05-12"]);
    expect(day.options[2].textContent).toBe('wizard.step1.occasion.dayOption {"n":2,"date":"Tue, May 11"}');
    expect(day.value).toBe("");
    fireEvent.change(day, { target: { value: "2027-05-11" } });
    expect(setOccasionDate).toHaveBeenLastCalledWith("2027-05-11");
    fireEvent.change(day, { target: { value: "" } });
    expect(setOccasionDate).toHaveBeenLastCalledWith(null);
    cleanup();
    // A day picked before the dates changed reads as no day.
    options({ tripIntent: "couple", occasion: "birthday", occasionDate: "2027-06-01" });
    expect((screen.getByLabelText("wizard.step1.occasion.day") as HTMLSelectElement).value).toBe("");
    cleanup();
    options({ tripIntent: "couple", occasion: "honeymoon" });
    expect(screen.queryByLabelText("wizard.step1.occasion.day")).toBeNull();
    cleanup();
    // No day to choose on a one-day trip, or before both dates are in.
    options({ tripIntent: "group", occasion: "birthday", endDate: "2027-05-10" });
    expect(screen.queryByLabelText("wizard.step1.occasion.day")).toBeNull();
    cleanup();
    options({ tripIntent: "group", occasion: "birthday", endDate: "" });
    expect(screen.queryByLabelText("wizard.step1.occasion.day")).toBeNull();
  });

  it("leaves one picked for another answer unshown: a honeymoon isn't a family's", () => {
    options({ tripIntent: "family", occasion: "honeymoon" });
    expect(occasionButtons()).toEqual(["wizard.step1.occasion.birthday"]);
    expect(screen.getByRole("button", { name: "wizard.step1.occasion.birthday" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByText(/wizard\.step1\.occasion\.hint/)).toBeNull();
  });
});
