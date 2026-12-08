/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import en from "@/messages/en/hosts.json";

// The pin search waits for the host to stop typing, on the real clock: on a busy machine that wait and the render
// after it can outlast testing-library's one second, so each lookup here may take up to five. It still returns as
// soon as what it looks for is there.
configure({ asyncUtilTimeout: 5000 });
import { HOST_TIPS_MAX, guestPath, readGuestLink } from "@/lib/hosts/guest-link";
import { hostTag } from "@/lib/hosts/host-key";

const capture = vi.fn();
vi.mock("@/lib/posthog", () => ({ capture: (...args: unknown[]) => capture(...args) }));
const printCard = vi.fn();
vi.mock("@/lib/hosts/print-card", () => ({ printCard: (...args: unknown[]) => printCard(...args), POSTER_PRINT_CSS: "poster styles" }));
import { qrModules, qrPath } from "@/lib/hosts/qr-code";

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
/** The link once its tag is in: a moment after the words, the link gains its &h=. */
const tagged = () => waitFor(() => expect(linkBox().value).toMatch(/&h=[a-z0-9]{8}$/));
/** The card's code once it is drawn for the link now in the box: the card redraws a moment after the link changes. */
const codeForLink = () =>
  waitFor(() => {
    const code = screen.getByRole("img", { name: words.codeAlt });
    expect(code.querySelector("path")?.getAttribute("d")).toBe(qrPath(qrModules(linkBox().value)));
    return code;
  });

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
      `Hi! To help you plan your days in Rome, Italy, here is a free day-by-day planner built around Casa Lucia, with the places I always recommend: ${linkBox().value}`,
    );
  });

  it("doesn't mention picks a host didn't write", () => {
    type(place(), "Casa Lucia");
    type(city(), "Rome");
    expect(messageBox().value).toBe(`Hi! To help you plan your days in Rome, here is a free day-by-day planner built around Casa Lucia: ${linkBox().value}`);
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
    expect(capture).toHaveBeenCalledWith("host_link_copied", { what: "link", places: 1, has_area: true, pinned: false });
  });

  it("copies the message", async () => {
    writeLucia();
    fireEvent.click(screen.getByRole("button", { name: words.copyMessage }));
    expect(writeText).toHaveBeenCalledWith(messageBox().value);
    await waitFor(() => expect(capture).toHaveBeenCalledWith("host_link_copied", { what: "message", places: 1, has_area: true, pinned: false }));
  });

  it("selects the words to copy by hand where there is no clipboard", async () => {
    writeText.mockRejectedValue(new Error("no clipboard"));
    writeLucia();
    await tagged();
    fireEvent.click(screen.getByRole("button", { name: words.copyLink }));
    await waitFor(() => expect(linkBox().selectionEnd).toBe(linkBox().value.length));
    expect(linkBox().selectionStart).toBe(0);
    expect(screen.queryByRole("button", { name: words.copied })).toBeNull();
  });
});

describe("the card for the welcome book", () => {
  it("isn't there before a link is", () => {
    expect(screen.queryByText(words.cardLabel)).toBeNull();
    expect(screen.queryByRole("img", { name: words.codeAlt })).toBeNull();
  });

  it("names the city and the place, and its code is the link in the box, square for square", async () => {
    writeLucia();
    await tagged();
    expect(screen.getByText("Plan your days in Rome, Italy")).toBeTruthy();
    expect(screen.getByText(words.cardBody.replace("{place}", "Casa Lucia"))).toBeTruthy();
    expect(screen.getByText("monkeytravel.app")).toBeTruthy();
    const code = await codeForLink();
    const modules = qrModules(linkBox().value);
    const side = modules.length + 8;
    expect(code.getAttribute("viewBox")).toBe(`0 0 ${side} ${side}`);
  });

  it("draws the new link when the host changes a word", async () => {
    writeLucia();
    await screen.findByRole("img", { name: words.codeAlt });
    type(city(), "Florence");
    await waitFor(() =>
      expect(screen.getByRole("img", { name: words.codeAlt }).querySelector("path")?.getAttribute("d")).toBe(qrPath(qrModules(linkBox().value)))
    );
    expect(linkBox().value).toContain("Florence");
  });

  it("prints the card alone, and counts it without the host's words", async () => {
    writeLucia();
    await screen.findByRole("img", { name: words.codeAlt });
    fireEvent.click(screen.getByRole("button", { name: words.printCard }));
    expect(printCard).toHaveBeenCalledTimes(1);
    const printed = printCard.mock.calls[0][0] as HTMLElement;
    expect(printed.textContent).toContain("Plan your days in Rome, Italy");
    expect(printed.querySelector("svg[role=img]")).not.toBeNull();
    expect(printed.textContent).not.toContain(words.printCard);
    expect(printCard.mock.calls[0][3]).toBeUndefined();
    expect(capture).toHaveBeenCalledWith("host_card_printed", { format: "card", places: 1, has_area: true });
  });

  it("prints the same card as an A4 poster for a reception desk, counted as a poster", async () => {
    writeLucia();
    await screen.findByRole("img", { name: words.codeAlt });
    printCard.mockClear();
    fireEvent.click(screen.getByRole("button", { name: words.printPoster }));
    expect(printCard).toHaveBeenCalledTimes(1);
    expect((printCard.mock.calls[0][0] as HTMLElement).textContent).toContain("Plan your days in Rome, Italy");
    expect(printCard.mock.calls[0][3]).toBe("poster styles");
    expect(capture).toHaveBeenCalledWith("host_card_printed", { format: "poster", places: 1, has_area: true });
  });

  it("saves the code as a picture named for the place", async () => {
    const fills: number[][] = [];
    const context = { fillStyle: "", fillRect: (...r: number[]) => fills.push(r) };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done: BlobCallback) => done(new Blob(["png"], { type: "image/png" })));
    const createObjectURL = vi.fn(() => "blob:qr");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const clicked: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    try {
      writeLucia();
      await tagged();
      await codeForLink();
      fireEvent.click(screen.getByRole("button", { name: words.downloadCode }));
      await waitFor(() => expect(clicked).toHaveLength(1));
      expect(clicked[0].download).toBe("qr-casa-lucia.png");
      expect(clicked[0].href).toBe("blob:qr");
      const modules = qrModules(linkBox().value);
      // The white page, sixteen pixels a module with the margins, then one black square a dark module.
      const side = (modules.length + 8) * 16;
      expect(fills[0]).toEqual([0, 0, side, side]);
      expect(fills).toHaveLength(1 + modules.flat().filter(Boolean).length);
      expect(capture).toHaveBeenCalledWith("host_qr_downloaded", { places: 1, has_area: true });
    } finally {
      getContext.mockRestore();
      toBlob.mockRestore();
      click.mockRestore();
    }
  });
});

describe("sending the message", () => {
  // A click on a link would navigate the test page away: kept from happening, as a real browser would leave.
  const press = (link: HTMLElement) => {
    link.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);
  };

  it("isn't offered before there is a link", () => {
    expect(screen.queryByRole("link", { name: words.shareWhatsApp })).toBeNull();
    expect(screen.queryByRole("link", { name: words.shareEmail })).toBeNull();
  });

  it("opens WhatsApp with the message, in a new tab", () => {
    writeLucia();
    const whatsapp = screen.getByRole("link", { name: words.shareWhatsApp });
    expect(whatsapp.getAttribute("href")).toBe(`https://wa.me/?text=${encodeURIComponent(messageBox().value)}`);
    expect(whatsapp.getAttribute("target")).toBe("_blank");
    press(whatsapp);
    expect(capture).toHaveBeenCalledWith("host_link_shared", { channel: "whatsapp", places: 1, has_area: true, pinned: false });
  });

  it("opens an email named for the city, with the message as its body", () => {
    writeLucia();
    const email = screen.getByRole("link", { name: words.shareEmail });
    expect(email.getAttribute("href")).toBe(`mailto:?subject=${encodeURIComponent("Plan your days in Rome, Italy")}&body=${encodeURIComponent(messageBox().value)}`);
    press(email);
    expect(capture).toHaveBeenCalledWith("host_link_shared", { channel: "email", places: 1, has_area: true, pinned: false });
  });

  it("keeps a city with a dollar sign as written in the subject", () => {
    type(place(), "Casa $1");
    type(city(), "Rio $$");
    const email = screen.getByRole("link", { name: words.shareEmail });
    expect(new URL(email.getAttribute("href") ?? "").searchParams.get("subject")).toBe("Plan your days in Rio $$");
  });
});

describe("the host's private stats link", () => {
  const statsBox = () => screen.getByLabelText(words.statsLabel) as HTMLInputElement;

  it("comes with the link: the guest link carries the key's fingerprint, only the stats link the key", async () => {
    writeLucia();
    await tagged();
    const stats = new URL(statsBox().value);
    expect(stats.pathname).toBe("/for-hosts/stats");
    const key = stats.searchParams.get("k") ?? "";
    expect(key).toMatch(/^[a-z0-9]{16}$/);
    expect(new URL(linkBox().value).searchParams.get("h")).toBe(await hostTag(key));
    expect(linkBox().value).not.toContain(key);
    expect(messageBox().value).not.toContain(key);
    expect(messageBox().value).toContain(linkBox().value);
  });

  it("keeps the same key when the same link is made again in this browser", async () => {
    writeLucia();
    await tagged();
    const first = statsBox().value;
    cleanup();
    render(<HostLinkBuilder labels={labels} />);
    writeLucia();
    await tagged();
    expect(statsBox().value).toBe(first);
  });

  it("copies the stats link, and counts it as the stats link", async () => {
    writeLucia();
    await tagged();
    fireEvent.click(screen.getByRole("button", { name: words.copyStats }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(statsBox().value));
    expect(capture).toHaveBeenCalledWith("host_link_copied", { what: "stats", places: 1, has_area: true, pinned: false });
  });
});

describe("the place on the map", () => {
  const ROME = { latitude: 41.89332, longitude: 12.48293 };
  const LUNGARETTA = { name: "Via della Lungaretta 12", detail: "Trastevere, Roma", lat: 41.889117, lng: 12.469871 };
  const pinBox = () => screen.getByLabelText(new RegExp(`^${words.pinLabel}`)) as HTMLInputElement;
  const calls = (path: string) =>
    vi.mocked(fetch).mock.calls.filter(([url]) => url === path).map(([, init]) => JSON.parse(String((init as RequestInit).body)));
  /** The city found where the planner finds it, and the places Photon would answer with. */
  const answer = (places: unknown[], city: unknown = { predictions: [{ coordinates: ROME }] }) =>
    vi.mocked(fetch).mockImplementation(async (url) => ({ ok: true, json: async () => (url === "/api/destinations/search" ? city : { places }) }) as Response);
  const pinLungaretta = async () => {
    answer([LUNGARETTA]);
    writeLucia();
    type(pinBox(), "Lungaretta 12");
    fireEvent.click(await screen.findByRole("button", { name: /^Via della Lungaretta 12/ }));
  };

  it("is offered once the city is written, and only then", () => {
    type(place(), "Casa Lucia");
    expect(screen.queryByLabelText(new RegExp(`^${words.pinLabel}`))).toBeNull();
    type(city(), "Rome, Italy");
    expect(pinBox().placeholder).toBe(words.pinPlaceholder);
  });

  it("finds the place near the host's city and puts the very spot in the link, rounded to about a metre", async () => {
    await pinLungaretta();
    expect(calls("/api/destinations/search")).toEqual([{ input: "Rome", limit: 1, locale: "en" }]);
    expect(calls("/api/places/stay-search")).toEqual([{ input: "Lungaretta 12", near: ROME, locale: "en" }]);
    const url = new URL(linkBox().value);
    expect(url.searchParams.get("la")).toBe("41.88912");
    expect(url.searchParams.get("lo")).toBe("12.46987");
    expect(screen.getByText("On the map: Via della Lungaretta 12, Trastevere, Roma")).toBeTruthy();
    expect(capture).toHaveBeenCalledWith("host_place_pinned", { rank: 1, results: 1 });
  });

  it("asks where the city is once, however often the host pauses while typing", async () => {
    answer([LUNGARETTA]);
    writeLucia();
    type(pinBox(), "Lungaretta");
    await screen.findByRole("button", { name: /^Via della Lungaretta 12/ });
    type(pinBox(), "Lungaretta 12");
    await waitFor(() => expect(calls("/api/places/stay-search")).toHaveLength(2));
    expect(calls("/api/destinations/search")).toHaveLength(1);
  });

  it("asks nothing before three letters", async () => {
    answer([LUNGARETTA]);
    writeLucia();
    type(pinBox(), "Lu");
    await new Promise((settled) => setTimeout(settled, 500));
    expect(fetch).not.toHaveBeenCalled();
  });

  it("goes when the city changes, rather than send guests to the old one", async () => {
    await pinLungaretta();
    type(city(), "Florence, Italy");
    expect(new URL(linkBox().value).searchParams.get("la")).toBeNull();
    expect(pinBox().value).toBe("");
  });

  it("can be taken away, which isn't counted as a pin", async () => {
    await pinLungaretta();
    fireEvent.click(screen.getByRole("button", { name: words.removePin }));
    expect(new URL(linkBox().value).searchParams.get("lo")).toBeNull();
    expect(pinBox().value).toBe("");
    expect(capture.mock.calls.filter(([event]) => event === "host_place_pinned")).toHaveLength(1);
  });

  it("names a place without a street line by its name alone, and counts which of the places it was", async () => {
    const villa = { name: "Casa Lucia B&B", detail: "", lat: 41.8892, lng: 12.4701 };
    answer([LUNGARETTA, villa]);
    writeLucia();
    type(pinBox(), "Casa Lucia");
    fireEvent.click(await screen.findByRole("button", { name: "Casa Lucia B&B" }));
    expect(screen.getByText("On the map: Casa Lucia B&B")).toBeTruthy();
    expect(capture).toHaveBeenCalledWith("host_place_pinned", { rank: 2, results: 2 });
  });

  it("shows the places for the latest words, never a slower answer to earlier ones", async () => {
    const slow: Array<(places: unknown[]) => void> = [];
    vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === "/api/destinations/search") return { ok: true, json: async () => ({ predictions: [{ coordinates: ROME }] }) } as Response;
      const places = await new Promise<unknown[]>((settle) => slow.push(settle));
      return { ok: true, json: async () => ({ places }) } as Response;
    });
    writeLucia();
    type(pinBox(), "Lungaretta");
    await waitFor(() => expect(slow).toHaveLength(1));
    type(pinBox(), "Lungaretta 12");
    await waitFor(() => expect(slow).toHaveLength(2));
    slow[1]([LUNGARETTA]);
    await screen.findByRole("button", { name: /^Via della Lungaretta 12/ });
    slow[0]([{ name: "Vicolo del Cinque", detail: "Trastevere", lat: 41.8903, lng: 12.4693 }]);
    await new Promise((settled) => setTimeout(settled, 50));
    expect(screen.queryByRole("button", { name: /^Vicolo del Cinque/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Via della Lungaretta 12/ })).toBeTruthy();
  });

  it("shows nothing for words cut back under three letters", async () => {
    answer([LUNGARETTA]);
    writeLucia();
    type(pinBox(), "Lungaretta");
    await screen.findByRole("button", { name: /^Via della Lungaretta 12/ });
    type(pinBox(), "Lu");
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Via della Lungaretta 12/ })).toBeNull());
    expect(screen.queryByText(words.pinNone)).toBeNull();
  });

  it("shows no places found near the old city once the city changes", async () => {
    let florence: (() => void) | null = null;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (url === "/api/destinations/search") {
        if (JSON.parse(String((init as RequestInit).body)).input === "Florence") await new Promise<void>((go) => (florence = go));
        return { ok: true, json: async () => ({ predictions: [{ coordinates: ROME }] }) } as Response;
      }
      return { ok: true, json: async () => ({ places: [LUNGARETTA] }) } as Response;
    });
    writeLucia();
    type(pinBox(), "Lungaretta");
    await screen.findByRole("button", { name: /^Via della Lungaretta 12/ });
    type(city(), "Florence, Italy");
    await waitFor(() => expect(florence).not.toBeNull());
    expect(screen.queryByRole("button", { name: /^Via della Lungaretta 12/ })).toBeNull();
  });

  it("shows an empty box when the pin is taken away right after the pick", async () => {
    await pinLungaretta();
    fireEvent.click(screen.getByRole("button", { name: words.removePin }));
    expect(screen.queryByRole("button", { name: /^Via della Lungaretta 12/ })).toBeNull();
    expect(screen.queryByText(words.pinNone)).toBeNull();
  });

  it("says when nothing is found, and credits OpenStreetMap for what it finds", async () => {
    answer([]);
    writeLucia();
    type(pinBox(), "Nowhere street");
    expect(await screen.findByText(words.pinNone)).toBeTruthy();
    expect(screen.getByRole("link", { name: words.pinCredit }).getAttribute("href")).toBe("https://www.openstreetmap.org/copyright");
  });

  it("finds nothing near a city the planner doesn't know, and asks nothing more", async () => {
    answer([LUNGARETTA], { predictions: [] });
    writeLucia();
    type(pinBox(), "Lungaretta 12");
    expect(await screen.findByText(words.pinNone)).toBeTruthy();
    expect(calls("/api/places/stay-search")).toHaveLength(0);
  });

  it("is counted with the link when it is copied or sent", async () => {
    await pinLungaretta();
    fireEvent.click(screen.getByRole("button", { name: words.copyLink }));
    await waitFor(() => expect(capture).toHaveBeenCalledWith("host_link_copied", { what: "link", places: 1, has_area: true, pinned: true }));
    const whatsapp = screen.getByRole("link", { name: words.shareWhatsApp });
    whatsapp.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(whatsapp);
    expect(capture).toHaveBeenCalledWith("host_link_shared", { channel: "whatsapp", places: 1, has_area: true, pinned: true });
  });
});
