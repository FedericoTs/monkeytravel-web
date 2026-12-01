/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import en from "@/messages/en/hosts.json";
import { HOST_TIPS_MAX, guestPath, readGuestLink } from "@/lib/hosts/guest-link";

const capture = vi.fn();
vi.mock("@/lib/posthog", () => ({ capture: (...args: unknown[]) => capture(...args) }));

import HostLinkBuilder, { messageFor, type HostLinkLabels } from "./HostLinkBuilder";

/** Where a host makes their link: it appears as they type, with a message to paste, and nothing is sent to make it. */

const words = en.builder;
const labels: HostLinkLabels = { ...words, tipExamples: [words.tipExample1, words.tipExample2, words.tipExample3] };

const writeText = vi.fn();
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const place = () => screen.getByLabelText(words.place);
const city = () => screen.getByLabelText(words.city);
const area = () => screen.getByLabelText(new RegExp(`^${words.area}`));
const tip = (n: number) => screen.getByLabelText(`Place ${n}`);
const linkBox = () => screen.getByLabelText(words.linkLabel) as HTMLInputElement;
const messageBox = () => screen.getByLabelText(words.messageLabel) as HTMLTextAreaElement;

const lucia = { place: "Casa Lucia", area: "Trastevere", city: "Rome, Italy", tips: ["Da Enzo al 29"] };
function writeLucia() {
  type(place(), lucia.place);
  type(city(), lucia.city);
  type(area(), lucia.area);
  type(tip(1), lucia.tips[0]);
}

beforeEach(() => {
  capture.mockReset();
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.stubGlobal("fetch", vi.fn());
  render(<HostLinkBuilder labels={labels} />);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the link", () => {
  it("waits for a place and its city", () => {
    expect(screen.getByText(words.needed)).toBeTruthy();
    type(place(), "Casa Lucia");
    expect(screen.getByText(words.needed)).toBeTruthy();
    expect(screen.queryByLabelText(words.linkLabel)).toBeNull();
    type(city(), "Rome");
    expect(screen.queryByText(words.needed)).toBeNull();
    expect(linkBox().value).toBe(`${window.location.origin}${guestPath({ place: "Casa Lucia", area: "", city: "Rome", tips: [] })}`);
  });

  it("leads to the guest's page with everything the host wrote", () => {
    writeLucia();
    const url = new URL(linkBox().value);
    expect(url.origin).toBe(window.location.origin);
    expect(`${url.pathname}${url.search}`).toBe(guestPath(lucia));
    expect(readGuestLink({ s: url.searchParams.getAll("s"), c: url.searchParams.getAll("c"), a: url.searchParams.getAll("a"), t: url.searchParams.getAll("t") })).toEqual(lucia);
  });

  it("is made without sending anything anywhere", () => {
    writeLucia();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("opens as a guest would see it, in another tab", () => {
    writeLucia();
    const preview = screen.getByRole("link", { name: words.preview }) as HTMLAnchorElement;
    expect(preview.href).toBe(linkBox().value);
    expect(preview.target).toBe("_blank");
  });
});

describe("the places a host recommends", () => {
  it("start as three boxes and grow to the most a link holds", () => {
    expect(screen.queryByLabelText("Place 4")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: words.addTip }));
    fireEvent.click(screen.getByRole("button", { name: words.addTip }));
    expect(tip(HOST_TIPS_MAX)).toBeTruthy();
    expect(screen.queryByRole("button", { name: words.addTip })).toBeNull();
  });

  it("go into the link in the order they were written, without the empty boxes", () => {
    type(place(), "Casa Lucia");
    type(city(), "Rome");
    type(tip(3), "Villa Farnesina");
    type(tip(1), "Da Enzo al 29");
    expect(new URL(linkBox().value).searchParams.getAll("t")).toEqual(["Da Enzo al 29", "Villa Farnesina"]);
  });

  it("says when words can't go in a link, and leaves them out of it", () => {
    type(place(), "Casa Lucia");
    type(city(), "Rome");
    expect(screen.queryByRole("alert")).toBeNull();
    type(tip(1), "book at https://example.test");
    type(tip(2), "Da Enzo al 29");
    expect(screen.getByRole("alert").textContent).toBe(words.notPlain);
    expect(new URL(linkBox().value).searchParams.getAll("t")).toEqual(["Da Enzo al 29"]);
  });
});

describe("the message to paste", () => {
  it("names the city and the place, mentions the host's picks and ends with the link", () => {
    writeLucia();
    expect(messageBox().value).toBe(
      `Hi! To help you plan your days in Rome, Italy, here is a free day-by-day planner that starts from Casa Lucia and includes the places I always recommend: ${linkBox().value}`,
    );
  });

  it("doesn't mention picks a host didn't write", () => {
    type(place(), "Casa Lucia");
    type(city(), "Rome");
    expect(messageBox().value).toBe(`Hi! To help you plan your days in Rome, here is a free day-by-day planner that starts from Casa Lucia: ${linkBox().value}`);
  });

  it("keeps a name as written, whatever signs it holds", () => {
    expect(messageFor("{place} in {city}: {link}", { place: "Cash $& Carry", city: "$1 Town", link: "L" })).toBe("Cash $& Carry in $1 Town: L");
  });
});

describe("copying", () => {
  it("copies the link, says so, and counts it without the host's words", async () => {
    writeLucia();
    fireEvent.click(screen.getByRole("button", { name: words.copyLink }));
    expect(writeText).toHaveBeenCalledWith(linkBox().value);
    await waitFor(() => expect(screen.getByRole("button", { name: words.copied })).toBeTruthy());
    expect(screen.getByRole("status").textContent).toBe(words.copied);
    expect(capture).toHaveBeenCalledWith("host_link_copied", { what: "link", places: 1, has_area: true });
  });

  it("copies the message", async () => {
    writeLucia();
    fireEvent.click(screen.getByRole("button", { name: words.copyMessage }));
    expect(writeText).toHaveBeenCalledWith(messageBox().value);
    await waitFor(() => expect(capture).toHaveBeenCalledWith("host_link_copied", { what: "message", places: 1, has_area: true }));
  });

  it("selects the words to copy by hand where there is no clipboard", async () => {
    writeText.mockRejectedValue(new Error("no clipboard"));
    writeLucia();
    fireEvent.click(screen.getByRole("button", { name: words.copyLink }));
    await waitFor(() => expect(linkBox().selectionEnd).toBe(linkBox().value.length));
    expect(linkBox().selectionStart).toBe(0);
    expect(screen.queryByRole("button", { name: words.copied })).toBeNull();
  });
});
