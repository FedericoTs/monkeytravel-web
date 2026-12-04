/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import itTools from "@/messages/it/tools.json";
import PackingListClient from "./PackingListClient";

/**
 * A list that can't be made says why, in the traveller's language where it can.
 * A list that is made leaves the page as the list itself: a PDF made on the spot,
 * or its text through the share sheet.
 */

const words = itTools.packingList;

const pdf = vi.hoisted(() => ({ made: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/export/packing-list-pdf", () => ({
  packingListPdf: (list: unknown) => {
    pdf.made(list);
    return { save: pdf.save };
  },
  packingListFileName: (stem: string, place: string) => `${stem}+${place}.pdf`,
}));

vi.mock("@/lib/i18n/routing", () => ({ Link: ({ children }: { children: ReactNode }) => <a>{children}</a> }));
// The form's own date picker is covered elsewhere; here the dates are simply chosen.
vi.mock("@/components/ui/DateRangePicker", () => ({
  default: ({ onStartDateChange, onEndDateChange }: { onStartDateChange: (d: string) => void; onEndDateChange: (d: string) => void }) => (
    <button
      type="button"
      onClick={() => {
        onStartDateChange("2027-05-10");
        onEndDateChange("2027-05-12");
      }}
    >
      choose dates
    </button>
  ),
}));

function answers(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
}

async function ask() {
  render(
    <NextIntlClientProvider locale="it" messages={{ tools: itTools }}>
      <PackingListClient locale="it" />
    </NextIntlClientProvider>
  );
  fireEvent.change(screen.getByPlaceholderText(words.destinationPlaceholder), { target: { value: "Roma" } });
  fireEvent.click(screen.getByRole("button", { name: "choose dates" }));
  fireEvent.click(screen.getByRole("button", { name: new RegExp(words.generate) }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a packing list that can't be made", () => {
  it("says the tool is down, in its own words, when the server's refusal isn't for this page", async () => {
    answers(503, { error: "Gemini has been disabled by the administrator" });
    await ask();
    expect(await screen.findByText(words.errorModelOutage)).toBeTruthy();
    expect(screen.queryByText("Gemini has been disabled by the administrator")).toBeNull();
  });

  it("says so when the model is out of service", async () => {
    answers(503, { error: "The trip planner is temporarily unavailable", code: "MODEL_OUTAGE" });
    await ask();
    expect(await screen.findByText(words.errorModelOutage)).toBeTruthy();
  });

  it("names the hourly limit", async () => {
    answers(429, { error: "Free hourly limit reached.", code: "RATE_LIMIT" });
    await ask();
    expect(await screen.findByText(words.rateLimitMessage)).toBeTruthy();
  });
});

const LIST = {
  contextNote: "A maggio le serate sono fresche.",
  categories: [
    { id: "documents", label: "Documenti", items: [{ name: "Carta d'identità", essential: true }] },
    { id: "electronics", label: "Elettronica", items: [{ name: "Caricabatterie", note: "Prese tipo F/L" }] },
  ],
};

type Exported = { title: string; dates: string; place: string; categories: { items: { name: string }[] }[] };

describe("a packing list that's made", () => {
  afterEach(() => {
    pdf.made.mockReset();
    pdf.save.mockReset();
    Reflect.deleteProperty(navigator, "share");
    Reflect.deleteProperty(navigator, "clipboard");
    vi.restoreAllMocks();
  });

  it("gives the PDF on the spot and asks for no address", async () => {
    answers(200, { list: LIST });
    await ask();
    fireEvent.click(await screen.findByRole("button", { name: words.pdfDownload }));
    await waitFor(() => expect(pdf.save).toHaveBeenCalledWith(`${words.pdfFileStem}+Roma.pdf`));
    const made = pdf.made.mock.calls[0][0] as Exported;
    expect(made.title).toBe(words.resultTitle.replace("{destination}", "Roma"));
    expect(made.place).toBe("Roma");
    expect(made.dates).toMatch(/10.*12.*2027/);
    expect(made.categories.flatMap((c) => c.items.map((i) => i.name))).toEqual(["Carta d'identità", "Caricabatterie"]);
    expect(document.querySelector('input[type="email"]')).toBeNull();
    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual(["/api/tools/packing-list"]);
  });

  it("says so when the PDF can't be made", async () => {
    pdf.made.mockImplementationOnce(() => {
      throw new Error("no PDF here");
    });
    answers(200, { list: LIST });
    await ask();
    fireEvent.click(await screen.findByRole("button", { name: words.pdfDownload }));
    expect(await screen.findByText(words.pdfFailed)).toBeTruthy();
    expect(pdf.save).not.toHaveBeenCalled();
  });

  it("shares the list itself, not the page's address", async () => {
    const share = vi.fn(async (_: { title?: string; text?: string; url?: string }) => {});
    Object.defineProperty(navigator, "share", { value: share, configurable: true, writable: true });
    answers(200, { list: LIST });
    await ask();
    const buttons = await screen.findAllByRole("button", { name: words.shareCta });
    expect(buttons.length).toBe(2);
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const sent = share.mock.calls[0][0];
    expect(sent.url).toBeUndefined();
    expect(sent.title).toBe(words.resultTitle.replace("{destination}", "Roma"));
    expect(sent.text).toContain(`- Carta d'identità (${words.essentialBadge})`);
    expect(sent.text).toContain("- Caricabatterie: Prese tipo F/L");
    expect(sent.text).toContain(words.makeYourOwn.replace("{url}", `${window.location.origin}${window.location.pathname}`));
  });

  it("copies the list where there's no share sheet", async () => {
    const writeText = vi.fn(async (_: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true, writable: true });
    const told = vi.spyOn(window, "alert").mockImplementation(() => {});
    answers(200, { list: LIST });
    await ask();
    fireEvent.click((await screen.findAllByRole("button", { name: words.shareCta }))[0]);
    await waitFor(() => expect(told).toHaveBeenCalledWith(words.shareCopied));
    expect(writeText.mock.calls[0][0]).toContain("- Caricabatterie: Prese tipo F/L");
  });
});
