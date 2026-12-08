import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => "pt" }));
// Searches as typed: the settle time is the hook's business, tested on its own.
// A test can hold the settled words back at `held`, as they are for a moment after someone stops typing.
const settling = vi.hoisted(() => ({ held: null as string | null }));
vi.mock("@/hooks/useDebounce", () => ({ useDebounce: <T,>(value: T) => (settling.held === null ? value : (settling.held as T)) }));

import StayField from "./StayField";
import type { TripStay } from "@/types";

/**
 * Step 1's "Where are you staying?": folded until asked for, suggestions near
 * the destination, a pick that carries its place, typed words that don't.
 */

const near = { latitude: 38.7223, longitude: -9.1393 };
const memmo = { name: "Memmo Alfama", detail: "Alfama, Lisbon", lat: 38.7111, lng: -9.1306 };
const fetchMock = vi.fn();
const posted = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
const found = (places: unknown[]) => fetchMock.mockResolvedValue({ ok: true, json: async () => ({ places }) });

function field(stay: TripStay | null = null, at: typeof near | null = near) {
  const onChange = vi.fn();
  const view = render(<StayField stay={stay} onChange={onChange} near={at} />);
  return { onChange, view };
}
const box = () => screen.getByRole("combobox") as HTMLInputElement;

beforeEach(() => {
  settling.held = null;
  fetchMock.mockReset();
  found([]);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("folded until asked for", () => {
  it("is one small link, and opens to the box", () => {
    field();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.stay.add" }));
    expect(box()).toBeTruthy();
    expect(screen.getByText("wizard.step1.stay.hint")).toBeTruthy();
  });

  it("is open with the stay in the box when there is one", () => {
    field({ name: "Memmo Alfama" });
    expect(box().value).toBe("Memmo Alfama");
  });
});

describe("suggestions near the destination", () => {
  it("searches near it for three letters or more, in the page's language", async () => {
    found([memmo]);
    field({ name: "x" });
    fireEvent.change(box(), { target: { value: "me" } });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(box(), { target: { value: "mem" } });
    await screen.findByRole("option");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/places/stay-search");
    expect(posted().at(-1)).toEqual({ input: "mem", near, locale: "pt" });
  });

  it("doesn't search without a destination to search near: typed words still count", async () => {
    const { onChange } = field({ name: "x" }, null);
    fireEvent.change(box(), { target: { value: "Memmo Alfama" } });
    fireEvent.blur(box());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith({ name: "Memmo Alfama" });
  });

  it("a pick carries its place, and asks for nothing more", async () => {
    found([memmo]);
    const { onChange } = field({ name: "x" });
    fireEvent.change(box(), { target: { value: "memmo" } });
    fireEvent.mouseDown(await screen.findByRole("option"));
    expect(onChange).toHaveBeenCalledWith({ name: "Memmo Alfama", coordinates: { lat: 38.7111, lng: -9.1306 } });
    expect(box().value).toBe("Memmo Alfama");
    expect(screen.queryByRole("option")).toBeNull();
    const searches = fetchMock.mock.calls.length;
    fireEvent.blur(box());
    expect(fetchMock.mock.calls.length).toBe(searches);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("picks with the keyboard too", async () => {
    found([memmo, { ...memmo, name: "Memmo Príncipe Real", lat: 38.716, lng: -9.15 }]);
    const { onChange } = field({ name: "x" });
    fireEvent.change(box(), { target: { value: "memmo" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith({ name: "Memmo Príncipe Real", coordinates: { lat: 38.716, lng: -9.15 } });
  });

  it("credits OpenStreetMap under its suggestions, linked to its terms, and only while they show", async () => {
    found([memmo]);
    field({ name: "x" });
    expect(screen.queryByRole("link", { name: "wizard.step1.stay.credit" })).toBeNull();
    fireEvent.change(box(), { target: { value: "memmo" } });
    await screen.findByRole("option");
    const credit = screen.getByRole("link", { name: "wizard.step1.stay.credit" });
    expect(credit.getAttribute("href")).toBe("https://www.openstreetmap.org/copyright");
    expect(credit.getAttribute("target")).toBe("_blank");
    expect(screen.getByRole("listbox").contains(credit)).toBe(false);
    // Pressed, it keeps the box in focus: the suggestions stay while the credit opens.
    expect(fireEvent.mouseDown(credit)).toBe(false);
    fireEvent.mouseDown(screen.getByRole("option"));
    expect(screen.queryByRole("link", { name: "wizard.step1.stay.credit" })).toBeNull();
  });

  it("sits in the page's flow on a phone, so the page can scroll it clear of the bottom bar, and floats from wider screens up", async () => {
    found([memmo]);
    field({ name: "x" });
    fireEvent.change(box(), { target: { value: "memmo" } });
    const list = (await screen.findByRole("listbox")).parentElement as HTMLElement;
    const classes = list.className.split(/\s+/);
    expect(classes).toContain("sm:absolute");
    expect(classes).not.toContain("absolute");
  });

  it("shows nothing when the search fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    field({ name: "x" });
    fireEvent.change(box(), { target: { value: "memmo" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("when the suggestions go", () => {
  // An answer that hasn't come yet.
  const unanswered = () => fetchMock.mockReturnValue(new Promise(() => {}));

  async function withSuggestions(stay: TripStay = { name: "x" }) {
    found([memmo]);
    const onChange = vi.fn();
    const view = render(<StayField stay={stay} onChange={onChange} near={near} />);
    fireEvent.change(box(), { target: { value: "memmo" } });
    await screen.findByRole("option");
    return { onChange, stay, ...view };
  }

  it("with Escape", async () => {
    await withSuggestions();
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("when the words get too short to be a question, and they don't come back for other words", async () => {
    await withSuggestions();
    fireEvent.change(box(), { target: { value: "me" } });
    expect(screen.queryByRole("option")).toBeNull();
    unanswered();
    fireEvent.change(box(), { target: { value: "mex" } });
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("when the destination changes: one place's suggestions aren't shown for another", async () => {
    const { rerender, onChange, stay } = await withSuggestions();
    unanswered();
    const rome = { latitude: 41.9028, longitude: 12.4964 };
    rerender(<StayField stay={stay} onChange={onChange} near={rome} />);
    expect(screen.queryByRole("option")).toBeNull();
    expect(posted().at(-1)).toEqual({ input: "memmo", near: rome, locale: "pt" });
  });

  it("at once on a pick, while the typed letters are still settling", async () => {
    await withSuggestions();
    settling.held = "memmo";
    fireEvent.mouseDown(screen.getByRole("option"));
    expect(box().value).toBe("Memmo Alfama");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("at once when the box is cleared, while the typed letters are still settling", async () => {
    await withSuggestions();
    settling.held = "memmo";
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.stay.clear" }));
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("at once when a stay arrives from outside, while the typed letters are still settling", async () => {
    const { rerender, onChange } = await withSuggestions();
    settling.held = "memmo";
    rerender(<StayField stay={{ name: "Casa Lucia, Alfama" }} onChange={onChange} near={near} />);
    expect(box().value).toBe("Casa Lucia, Alfama");
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("a stay it was handed", () => {
  // Long enough for the search to have answered, had one been made.
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it("isn't searched for when the box opens with it", async () => {
    found([memmo]);
    field({ name: "Memmo Alfama" });
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("isn't searched for when it arrives from outside, as a link's or a restored draft's does", async () => {
    found([memmo]);
    const onChange = vi.fn();
    const { rerender } = render(<StayField stay={null} onChange={onChange} near={near} />);
    rerender(<StayField stay={{ name: "Casa Lucia, Alfama" }} onChange={onChange} near={near} />);
    await settle();
    expect(box().value).toBe("Casa Lucia, Alfama");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("nor when the destination's place arrives after it", async () => {
    found([memmo]);
    const onChange = vi.fn();
    const stay = { name: "Casa Lucia, Alfama" };
    const { rerender } = render(<StayField stay={stay} onChange={onChange} near={null} />);
    rerender(<StayField stay={stay} onChange={onChange} near={near} />);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("is searched once its words are changed", async () => {
    found([memmo]);
    field({ name: "Memmo Alfama" });
    fireEvent.change(box(), { target: { value: "Memmo Alf" } });
    await screen.findByRole("option");
    expect(posted()).toEqual([{ input: "Memmo Alf", near, locale: "pt" }]);
  });

  it("a pick's letters aren't searched again when the destination's place changes", async () => {
    found([memmo]);
    const onChange = vi.fn();
    const stay = { name: "x" };
    const { rerender } = render(<StayField stay={stay} onChange={onChange} near={near} />);
    fireEvent.change(box(), { target: { value: "memmo" } });
    fireEvent.mouseDown(await screen.findByRole("option"));
    const searches = fetchMock.mock.calls.length;
    rerender(<StayField stay={stay} onChange={onChange} near={{ ...near }} />);
    await settle();
    expect(fetchMock.mock.calls.length).toBe(searches);
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("nor are the letters of a box that was cleared", async () => {
    found([memmo]);
    const onChange = vi.fn();
    const stay = { name: "x" };
    const { rerender } = render(<StayField stay={stay} onChange={onChange} near={near} />);
    fireEvent.change(box(), { target: { value: "memmo" } });
    await screen.findByRole("option");
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.stay.clear" }));
    const searches = fetchMock.mock.calls.length;
    rerender(<StayField stay={stay} onChange={onChange} near={{ ...near }} />);
    await settle();
    expect(fetchMock.mock.calls.length).toBe(searches);
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("typed words handed back as the stay aren't searched again", async () => {
    found([memmo]);
    const onChange = vi.fn();
    const { rerender } = render(<StayField stay={null} onChange={onChange} near={near} />);
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.stay.add" }));
    fireEvent.change(box(), { target: { value: "near the Rossio" } });
    await screen.findByRole("option");
    fireEvent.blur(box());
    expect(onChange).toHaveBeenCalledWith({ name: "near the Rossio" });
    const searches = fetchMock.mock.calls.length;
    rerender(<StayField stay={{ name: "near the Rossio" }} onChange={onChange} near={{ ...near }} />);
    await settle();
    expect(fetchMock.mock.calls.length).toBe(searches);
    expect(screen.queryByRole("option")).toBeNull();
  });
});

describe("typed words and clearing", () => {
  it("hands over typed words as the stay, cleaned, when the box is left", () => {
    const { onChange } = field({ name: "x" }, null);
    fireEvent.change(box(), { target: { value: "  near   the Rossio  " } });
    fireEvent.blur(box());
    expect(onChange).toHaveBeenCalledWith({ name: "near the Rossio" });
  });

  it("an emptied box is no stay", () => {
    const { onChange } = field({ name: "Alfama" }, null);
    fireEvent.change(box(), { target: { value: "   " } });
    fireEvent.blur(box());
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("clears with its button", () => {
    const { onChange } = field({ name: "Alfama" });
    fireEvent.click(screen.getByRole("button", { name: "wizard.step1.stay.clear" }));
    expect(onChange).toHaveBeenCalledWith(null);
    expect(box().value).toBe("");
  });

  it("shows a stay set from outside, as a restored draft does", () => {
    const onChange = vi.fn();
    const { rerender } = render(<StayField stay={null} onChange={onChange} near={near} />);
    rerender(<StayField stay={{ name: "Memmo Alfama" }} onChange={onChange} near={near} />);
    expect(box().value).toBe("Memmo Alfama");
    expect(onChange).not.toHaveBeenCalled();
  });
});
