/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import DestinationHero from "./DestinationHero";
import { atStoredWidth, withCredit } from "@/lib/images/wikimedia-credit";

vi.mock("next-intl", () => {
  const t = (key: string, values?: { count?: number; author?: string; license?: string }) =>
    values?.author !== undefined
      ? `Photo: ${values.author} · ${values.license}`
      : values?.count === undefined
        ? key
        : `${values.count} activities`;
  // The credit with its two links, worded as the messages word it.
  t.rich = (key: string, v: { author: string; license: string; source: (c: ReactNode) => ReactNode; deed: (c: ReactNode) => ReactNode }) => key === "stockLinked" ? <>Photo: {v.source("Pexels")}</> : (
    <>
      Photo: {v.source(v.author)} · {v.deed(v.license)}
    </>
  );
  return { useTranslations: () => t };
});
vi.mock("@/lib/locale", () => ({
  useCurrency: () => ({ convert: (amount: number, currency: string) => ({ formatted: `${amount} ${currency}` }) }),
}));

const hero = (counts: { days?: number; nights?: number; activitiesCount?: number }) =>
  render(<DestinationHero destination="Lisbon, Portugal" title="Lisbon Trip" disableApiCalls {...counts} />).container;

/** The stat chips print counts; a zero must print nothing, not a stray "0". */
describe("DestinationHero counts", () => {
  it("shows a one-day trip as 1D, with no nights", () => {
    const text = hero({ days: 1, nights: 0, activitiesCount: 2 }).textContent;
    expect(text).toContain("1D");
    expect(text).not.toContain("1D0");
    expect(text).toContain("2 activities");
  });

  it("joins days and nights when both are set", () => {
    expect(hero({ days: 3, nights: 2 }).textContent).toContain("3D · 2N");
  });

  it("prints nothing for zero days, nights and activities", () => {
    expect(hero({ days: 0, nights: 0, activitiesCount: 0 }).textContent).not.toMatch(/\d/);
  });
});

/**
 * The budget switches to the visitor's currency after load, so its width
 * changes then. As the last chip in the row, that moves no other chip.
 */
describe("DestinationHero budget chip", () => {
  it("comes last in the stat row", () => {
    const { getByText } = render(
      <DestinationHero
        destination="Lisbon, Portugal"
        title="Lisbon Trip"
        disableApiCalls
        dateRange="May 1 – 3"
        days={3}
        nights={2}
        activitiesCount={4}
        weatherNote="Mild and sunny"
        budget={{ total: 900, currency: "EUR" }}
      />
    );
    const chip = getByText("900 EUR");
    expect(chip.parentElement?.children.length).toBeGreaterThan(3);
    expect(chip.parentElement?.lastElementChild).toBe(chip);
  });

  it("says whom the total is for, and what it counts, when the page says so", () => {
    const hint = "What the plan's activities and meals cost, per person.";
    const { container } = render(
      <DestinationHero
        destination="Lisbon, Portugal"
        title="Lisbon Trip"
        disableApiCalls
        budget={{ total: 900, currency: "EUR" }}
        budgetNote="per person"
        budgetHint={hint}
      />
    );
    const chip = container.querySelector(`[title="${hint}"]`);
    expect(chip?.textContent).toContain("900 EUR");
    expect(chip?.querySelector(".font-normal")?.textContent).toBe("per person");
    expect(chip?.querySelector(".sr-only")?.textContent).toBe(hint);
  });
});

/**
 * The cover is the trip page's LCP image. Wikimedia covers are stored at 1920px,
 * so the hero offers smaller sizes a phone can pick, and a retry after a
 * failed load must bust the cache on whichever size the browser picked.
 */
describe("DestinationHero cover", () => {
  const STORED = "/api/images/wikimedia/0123456789abcdef0123-1920.jpg?a=X&l=CC+BY-SA+4.0&f=X.jpg";
  const heroImg = (container: HTMLElement) => container.querySelector<HTMLImageElement>('img[alt="Lisbon, Portugal"]')!;
  const renderWith = (coverImageUrl: string) =>
    render(<DestinationHero destination="Lisbon, Portugal" title="Lisbon Trip" disableApiCalls coverImageUrl={coverImageUrl} />).container;
  const widths = (img: HTMLImageElement) => (img.getAttribute("srcset") ?? "").split(", ").map((c) => c.split(" ")[1]);

  it("lets a phone pick a smaller stored photo, still at high priority", () => {
    const img = heroImg(renderWith(STORED));
    expect(img.getAttribute("src")).toBe(STORED);
    expect(widths(img).length).toBeGreaterThan(1);
    expect(widths(img).at(-1)).toBe("1920w");
    expect(img.getAttribute("sizes")).toBe("100vw");
    expect(img.getAttribute("fetchpriority")).toBe("high");
  });

  it("keeps other covers to their single src", () => {
    const container = renderWith("https://images.pexels.com/photos/1/a.jpeg?w=800&h=600");
    expect(heroImg(container).hasAttribute("srcset")).toBe(false);
  });

  it("links a stock cover to its page on Pexels", () => {
    const link = renderWith("https://images.pexels.com/photos/1/a.jpeg?w=800").querySelector("a[href=\"https://www.pexels.com/photo/1/\"]");
    expect(link?.textContent).toBe("Pexels");
  });

  it("retries a failed load with the cache-buster on every size", () => {
    const container = renderWith(STORED);
    fireEvent.error(heroImg(container));
    const retried = heroImg(container);
    expect(retried.getAttribute("src")).toContain("_r=1");
    const candidates = (retried.getAttribute("srcset") ?? "").split(", ");
    expect(candidates.length).toBeGreaterThan(1);
    for (const c of candidates) expect(c).toContain("_r=1");
  });
});

/**
 * Wikimedia photos are free to keep and show, under licences that require a
 * credit where they appear: the cover's credit links its Commons page, and so
 * does each gallery tile.
 */
describe("DestinationHero Wikimedia credits", () => {
  const credit = { author: "Basile Morin", license: "CC BY-SA 4.0", file: "Kyoto street.jpg" };
  const cover = withCredit("/api/images/wikimedia/0123456789abcdef0123-1920.jpg", credit);

  it("credits a stored cover, its author linked to its page and its licence to the licence, and offers phones its 960px copy", () => {
    const { getByRole, container } = render(
      <DestinationHero destination="Kyoto" title="Kyoto Trip" disableApiCalls coverImageUrl={cover} />
    );
    const link = getByRole("link", { name: "Basile Morin" });
    expect(link.getAttribute("href")).toBe("https://commons.wikimedia.org/wiki/File:Kyoto_street.jpg");
    expect(link.getAttribute("rel")).toContain("noopener");
    // The size of its words on a phone, whatever the page's rule for tap targets.
    expect(link.className).toContain("min-h-0!");
    expect(link.className).toContain("min-w-0!");
    expect(getByRole("link", { name: "CC BY-SA 4.0" }).getAttribute("href")).toBe("https://creativecommons.org/licenses/by-sa/4.0/");
    expect(link.parentElement?.textContent).toBe("Photo: Basile Morin · CC BY-SA 4.0");
    const img = container.querySelector<HTMLImageElement>('img[alt="Kyoto"]')!;
    expect(img.getAttribute("srcset")).toBe(`${atStoredWidth(cover, 960)} 960w, ${cover} 1920w`);
  });

  it("credits nothing on a cover from elsewhere", () => {
    const { queryByText } = render(
      <DestinationHero destination="Lisbon" title="Lisbon Trip" disableApiCalls coverImageUrl="/images/destinations/lisbon.jpg" />
    );
    expect(queryByText(/^Photo:/)).toBeNull();
  });

  it("falls back to a stock cover when Wikimedia has none, and hands it over to be kept", async () => {
    const onCoverImageFetched = vi.fn();
    const stock = "https://images.pexels.com/photos/1/holmes.jpeg";
    const fetchMock = vi.fn(async (url: string) =>
      url.startsWith("/api/places")
        ? new Response(JSON.stringify({ coverImageUrl: null, galleryPhotos: [], source: "none" }), { status: 200 })
        : new Response(JSON.stringify({ url: stock, source: "curated" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<DestinationHero destination="Holmes County, Ohio" title="Holmes Trip" near="40.5,-81.9,20" onCoverImageFetched={onCoverImageFetched} />);
    await waitFor(() => expect(container.querySelector("img")?.getAttribute("src") ?? "").toContain("holmes.jpeg"));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/places?destination=Holmes%20County%2C%20Ohio&near=40.5,-81.9,20",
      "/api/images/destination?destination=Holmes%20County%2C%20Ohio&near=40.5,-81.9,20",
    ]);
    expect(onCoverImageFetched).toHaveBeenCalledWith(stock);
    vi.unstubAllGlobals();
  });

  it("shows the generic stock photo, also when the first lookup fails, without keeping it", async () => {
    const onCoverImageFetched = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/api/places")
          ? new Response("{}", { status: 503 })
          : new Response(JSON.stringify({ url: "https://images.pexels.com/photos/2/generic.jpeg", source: "fallback" }), { status: 200 }),
      ),
    );
    const { container } = render(<DestinationHero destination="Nowhere" title="A Trip" onCoverImageFetched={onCoverImageFetched} />);
    await waitFor(() => expect(container.querySelector("img")?.getAttribute("src") ?? "").toContain("generic.jpeg"));
    expect(onCoverImageFetched).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("links each credited gallery tile to its Commons page", async () => {
    const thumb = withCredit("/api/images/wikimedia/aaaaaaaaaaaaaaaaaaaa-330.jpg", { author: "", license: "CC0", file: "Gion.jpg" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ coverImageUrl: cover, galleryPhotos: [{ url: thumb, thumbnailUrl: thumb }] }), { status: 200 })),
    );
    const { findByLabelText } = render(<DestinationHero destination="Kyoto" title="Kyoto Trip" />);
    const tile = await findByLabelText("Photo: Wikimedia Commons · CC0");
    expect(tile.getAttribute("href")).toBe("https://commons.wikimedia.org/wiki/File:Gion.jpg");
    vi.unstubAllGlobals();
  });
});

/**
 * Where the dates can be changed and the page gives the words (a saved trip, for its owner before it starts), the date
 * chip says so: travellers rebuilt saved trips in the planner to move them by a few days, the pencil alone being easy
 * to miss.
 */
describe("DestinationHero dates", () => {
  it("says in words that the dates can be changed, and opens the change when pressed", () => {
    const onEditDates = vi.fn();
    const { getByRole } = render(
      <DestinationHero
        destination="Lisbon, Portugal"
        title="Lisbon Trip"
        disableApiCalls
        dateRange="May 1 – 3"
        onEditDates={onEditDates}
        editDatesLabel="Change dates"
        editDatesText="Change dates"
      />
    );
    const button = getByRole("button", { name: "Change dates: May 1 – 3" });
    expect(button.textContent).toBe("May 1 – 3Change dates");
    fireEvent.click(button);
    expect(onEditDates).toHaveBeenCalledTimes(1);
  });

  it("keeps the pencil alone where the page gives no words", () => {
    const { getByRole } = render(
      <DestinationHero
        destination="Lisbon, Portugal"
        title="Lisbon Trip"
        disableApiCalls
        dateRange="May 1 – 3"
        onEditDates={() => {}}
        editDatesLabel="Change dates"
      />
    );
    expect(getByRole("button", { name: "Change dates: May 1 – 3" }).textContent).toBe("May 1 – 3");
  });

  it("shows the dates alone where they can't be changed", () => {
    const { container, queryByRole } = render(
      <DestinationHero
        destination="Lisbon, Portugal"
        title="Lisbon Trip"
        disableApiCalls
        dateRange="May 1 – 3"
        editDatesLabel="Change dates"
        editDatesText="Change dates"
      />
    );
    expect(queryByRole("button", { name: /change dates/i })).toBeNull();
    expect(container.textContent).toContain("May 1 – 3");
    expect(container.textContent).not.toContain("Change dates");
  });
});
