/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import itTrips from "@/messages/it/trips.json";
import itCommon from "@/messages/it/common.json";
import type { TripAnchor } from "@/types";
import AnchorEditor from "./AnchorEditor";

/**
 * A pasted plan the server won't read says why in the traveller's language. The
 * server's own text is English.
 */

const words = itTrips.wizard.anchors.import;
const anchor = { id: "a1", date: "2027-05-10", type: "event", title: "Wedding", slot: "all_day" } as TripAnchor;

function answers(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: status < 400, status, json: async () => body }))
  );
}

/** Pastes a plan and returns what the editor says about it. */
async function pasted() {
  render(
    <NextIntlClientProvider locale="it" messages={{ trips: itTrips, common: itCommon }}>
      <AnchorEditor anchors={[anchor]} onChange={vi.fn()} startDate="2027-05-10" endDate="2027-05-12" destination="Paris" />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: new RegExp(words.cta) }));
  fireEvent.change(screen.getByRole("textbox", { name: words.label }), {
    target: { value: "Day 1: land in Venice at 09:40, then a night in Trieste" },
  });
  fireEvent.click(screen.getByRole("button", { name: words.submit }));
  return (await screen.findByRole("alert")).textContent;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a pasted plan the server won't read", () => {
  it.each([
    ["too little text", 400, { error: "Paste a bit more", reason: "too_short" }, words.tooShort],
    ["no dated plans in it", 400, { error: "We couldn't find any", reason: "nothing_found" }, words.nothingFound],
    ["today's free imports used", 429, { error: "You've used your free plan imports", code: "RATE_LIMIT" }, words.limit],
    ["the model failing", 503, { error: "Couldn't read that plan right now" }, words.error],
    ["the model out of service", 503, { error: "unavailable", code: "MODEL_OUTAGE" }, itCommon.ai.assistant.errors.modelOutage],
    ["anything else refused", 400, { error: "startDate and endDate must be valid ISO dates" }, words.error],
  ])("%s", async (_name, status, body, expected) => {
    answers(status, body);
    expect(await pasted()).toBe(expected);
  });

  it("a dropped connection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Load failed"))));
    expect(await pasted()).toBe(words.error);
  });
});

/**
 * A fixed plan takes the time the traveller gives it. With no time field, a hotel was always put at 21:00, and a
 * family who checked in at 15:00 could change it neither here nor by asking the assistant.
 */
describe("a fixed plan's time", () => {
  const panel = itTrips.wizard.anchors;
  const add = (type: string, time: string, existing: TripAnchor[] = []) => {
    const onChange = vi.fn();
    render(
      <NextIntlClientProvider locale="it" messages={{ trips: itTrips, common: itCommon }}>
        <AnchorEditor anchors={existing} onChange={onChange} startDate="2027-05-10" endDate="2027-05-12" />
      </NextIntlClientProvider>
    );
    const opens = new RegExp(panel.cta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (existing.length === 0) fireEvent.click(screen.getByRole("button", { name: opens }));
    fireEvent.change(screen.getByRole("combobox", { name: panel.type }), { target: { value: type } });
    fireEvent.change(screen.getByRole("textbox", { name: panel.titleLabel }), { target: { value: "Check-in hotel" } });
    const label = type === "lodging" ? panel.checkInTime : panel.time;
    if (time) fireEvent.change(screen.getByLabelText(label), { target: { value: time } });
    fireEvent.click(screen.getByRole("button", { name: panel.add }));
    return onChange.mock.calls.at(-1)?.[0] as TripAnchor[];
  };

  it("keeps the check-in time given for a night's stay", () => {
    const [stay] = add("lodging", "15:00");
    expect(stay).toMatchObject({ type: "lodging", start_time: "15:00" });
  });

  it("keeps a given time for any other plan, which then needs no part of the day", () => {
    const [flight] = add("transport", "07:40");
    expect(flight.start_time).toBe("07:40");
    expect(flight.time_slot).toBeUndefined();
  });

  it("asks for no time: without one, a plan keeps its part of the day as before", () => {
    const [stay] = add("lodging", "");
    expect(stay.start_time).toBeUndefined();
    cleanup();
    const [event] = add("event", "");
    expect(event).toMatchObject({ time_slot: "all_day" });
    expect(event.start_time).toBeUndefined();
  });

  it("shows a plan's time in the list", () => {
    render(
      <NextIntlClientProvider locale="it" messages={{ trips: itTrips, common: itCommon }}>
        <AnchorEditor
          anchors={[{ id: "s1", date: "2027-05-10", type: "lodging", title: "Check-in hotel", start_time: "15:00" } as TripAnchor]}
          onChange={vi.fn()}
          startDate="2027-05-10"
          endDate="2027-05-12"
        />
      </NextIntlClientProvider>
    );
    expect(screen.getByRole("listitem").textContent).toContain("15:00");
  });
});
