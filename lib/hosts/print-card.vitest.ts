/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD_PRINT_CSS, POSTER_PRINT_CSS, printCard } from "./print-card";

/** A host's card printed alone: a copy in a hidden frame with its own page, gone once printing is over. */

function card(): HTMLElement {
  const el = document.createElement("div");
  el.className = "host-card";
  el.innerHTML = '<p class="host-card-title">Plan your days in Rome</p><svg class="host-card-code" viewBox="0 0 33 33"><path d="M4 4h1v1h-1z"></path></svg><p class="host-card-body">Scan me</p>';
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("printCard", () => {
  it("prints a copy of the card alone, styled for paper, in a frame no one sees or tabs to", () => {
    const original = card();
    let printed: Document | null = null;
    printCard(original, document, (view) => {
      printed = view.document;
    });
    const frame = document.querySelector("iframe");
    expect(frame).not.toBeNull();
    expect(frame!.getAttribute("aria-hidden")).toBe("true");
    expect(frame!.tabIndex).toBe(-1);
    expect(frame!.style.width).toBe("0px");
    expect(printed).not.toBeNull();
    const page = printed as unknown as Document;
    expect(page.querySelector("style")?.textContent).toBe(CARD_PRINT_CSS);
    expect(page.body.children).toHaveLength(1);
    expect(page.querySelector(".host-card-title")?.textContent).toBe("Plan your days in Rome");
    expect(page.querySelector(".host-card-code path")?.getAttribute("d")).toBe("M4 4h1v1h-1z");
    // A copy: the page's own card stays where it was.
    expect(page.querySelector(".host-card")).not.toBe(original);
    expect(document.body.contains(original)).toBe(true);
  });

  it("takes the frame away once printing is over", () => {
    printCard(card(), document, () => {});
    const frame = document.querySelector("iframe")!;
    frame.contentWindow!.dispatchEvent(new Event("afterprint"));
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("takes the frame away after a minute when the browser never says printing is over", () => {
    vi.useFakeTimers();
    printCard(card(), document, () => {});
    vi.advanceTimersByTime(59_000);
    expect(document.querySelector("iframe")).not.toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("prints the poster with its own page styles: A4, the code readable from a step away", () => {
    let printed: Document | null = null;
    printCard(card(), document, (view) => {
      printed = view.document;
    }, POSTER_PRINT_CSS);
    expect((printed as unknown as Document).querySelector("style")?.textContent).toBe(POSTER_PRINT_CSS);
    expect(POSTER_PRINT_CSS).toContain("size: A4 portrait");
    expect(POSTER_PRINT_CSS).toContain(".host-card-code { display: block; width: 120mm; height: 120mm;");
  });

  it("sizes the code to read from a hand's length on paper", () => {
    expect(CARD_PRINT_CSS).toContain(".host-card-code { display: block; width: 58mm; height: 58mm;");
    expect(CARD_PRINT_CSS).toContain("break-inside: avoid");
  });
});
