/** @vitest-environment jsdom */
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import { withCredit } from "@/lib/images/wikimedia-credit";
import type { Activity } from "@/types";

/**
 * A stop's or a trip's photo inside an account shows as on the public pages: only one the site may show, and a
 * Wikimedia one with its credit.
 */

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/hooks/useSavedTrips", () => ({ useSavedTrips: () => null }));

const { default: ActivityCard } = await import("./ActivityCard");
const { default: StopRow } = await import("./trip/StopRow");
const { ActivityResultRow } = await import("./trip/ActivityResultRow");
const { default: ActivityDetailSheet } = await import("./ui/ActivityDetailSheet");
const { default: CountdownHero } = await import("./timeline/CountdownHero");
const { default: TripCard } = await import("./trips/TripCard");

const commons = (license: string) =>
  withCredit("/api/images/wikimedia/0123456789abcdef0123-500.jpg", { author: "A. Photographer", license, file: "Belém Tower.jpg" });
const SAFE = commons("CC BY-SA 4.0");
const HIDDEN = [
  ["a Google photo", "/api/places/photo?name=places%2Fx%2Fphotos%2Fp&w=600&h=400"],
  ["an older licence", commons("CC BY-SA 3.0")],
  ["another site's photo", "https://example.org/a.jpg"],
] as const;
const CREDIT = "Photo: A. Photographer · CC BY-SA 4.0, cropped";
const PAGE = "https://commons.wikimedia.org/wiki/File:Bel%C3%A9m_Tower.jpg";

const show = (ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ common: enCommon }} onError={() => {}}>
      {ui}
    </NextIntlClientProvider>,
  ).baseElement;
const photos = (root: Element) => [...root.querySelectorAll("img")].map((img) => img.getAttribute("src"));
const stop = (image_url: string) =>
  ({ id: "a1", name: "Belém Tower", type: "attraction", start_time: "10:00", duration_minutes: 60, description: "", location: "", estimated_cost: { amount: 0, currency: "EUR", tier: "free" }, image_url }) as unknown as Activity;

const STOCK = "https://images.pexels.com/photos/77/pexels-photo-77.jpeg";

const CARDS: Array<[string, (image_url: string) => ReactNode]> = [
  ["a stop's card", (url) => <ActivityCard activity={stop(url)} index={0} />],
  ["a stop's row", (url) => <StopRow activity={stop(url)} />],
  ["a stop's sheet", (url) => <ActivityDetailSheet activity={stop(url)} isOpen onClose={() => {}} />],
  ["a search result", (url) => <ActivityResultRow result={{ id: "r1", name: "Belém Tower", type: "attraction", source: "local", image_url: url } as never} onSelect={() => {}} />],
];

describe.each(CARDS)("%s", (_name, card) => {
  it("shows a Wikimedia photo with its credit, in words or in the photo's title", () => {
    const root = show(card(SAFE));
    expect(photos(root).some((src) => src?.startsWith("/api/images/wikimedia/0123456789abcdef0123-"))).toBe(true);
    const titled = [...root.querySelectorAll("img[title]")].map((img) => img.getAttribute("title"));
    expect(root.textContent?.includes(CREDIT) || titled.includes(CREDIT)).toBe(true);
  });

  it("names Pexels for a stock photo, in words or in the photo's title", () => {
    const root = show(card(STOCK));
    expect(photos(root)).toHaveLength(1);
    expect(root.textContent?.includes("Photo: Pexels") || root.querySelector('img[title="Photo: Pexels"]') !== null).toBe(true);
  });

  it.each(HIDDEN)("draws none for %s", (_what, url) => {
    expect(photos(show(card(url)))).toEqual([]);
  });
});

describe("a trip's cover in the account", () => {
  const trip = (cover_image_url: string) => ({ id: "t1", title: "Lisbon Trip", start_date: "2030-01-01", end_date: "2030-01-03", status: "planning", cover_image_url, created_at: "2029-01-01", is_archived: false });
  const myTrips = (url: string) => <TripCard trip={trip(url) as never} t={((key: string) => key) as never} locale="en" getStatusLabel={() => ""} onAction={() => {}} />;

  it("is credited on My Trips, beside the card's link rather than inside it", () => {
    const root = show(myTrips(SAFE));
    expect(root.textContent).toContain(CREDIT);
    expect(root.querySelector(`a[href="${PAGE}"]`)).toBeTruthy();
    expect(root.querySelector("a a")).toBeNull();
  });

  it("is credited on the countdown", () => {
    const root = show(<CountdownHero destination="Lisbon" startDate={new Date("2090-01-01")} tripDays={3} activitiesCount={5} coverImageUrl={SAFE} />);
    expect(root.textContent).toContain(CREDIT);
  });

  it("links to Pexels when it is a stock photo", () => {
    const root = show(myTrips("https://images.pexels.com/photos/1/a.jpeg"));
    expect(root.querySelector('a[href="https://www.pexels.com/photo/1/"]')?.textContent).toBe("Pexels");
  });
});

/** A stored photo's address is never handed on or drawn as it is: it goes through the rule first. */
describe("the code that reads a stored photo", () => {
  const sources = ["app", "components", "hooks"].flatMap((dir) =>
    (readdirSync(join(process.cwd(), dir), { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/vitest|admin/.test(f))
      .map((f) => ({ file: join(dir, f), text: readFileSync(join(process.cwd(), dir, f), "utf8") })),
  );
  const lines = (match: RegExp, fine: RegExp) =>
    sources.flatMap(({ file, text }) => text.split(/\r?\n/).filter((line) => match.test(line) && !fine.test(line)).map((line) => `${file}: ${line.trim()}`));

  it("passes a trip's cover through shownPhoto, shownCover or bareCoverImage", () => {
    expect(sources.length).toBeGreaterThan(300);
    expect(lines(/(:|=)\s*[({]?\(?\w+(\.\w+!?)*\.cover_image_url\b/, /shownPhoto\(|shownCover\(|bareCoverImage\(|const stored = |setImage|useState/)).toEqual([]);
  });

  it("hands on a stop's stored photo through shownPhoto", () => {
    expect(lines(/image_url:\s*\w+\.image_url/, /shownPhoto\(|(result|selectedActivity)\.image_url/)).toEqual([]);
  });

  it("asks no paid photo service for one", () => {
    expect(lines(/api\/places\/photo|places\.googleapis\.com.*photos|maps\/api\/place\/photo/, /^\s*(\/\/|\*)/)).toEqual([]);
  });

  it("draws a stop's photo from shownPhoto only", () => {
    expect(lines(/(proxyImageUrl|cardSizedSrc)\([^)]*image_url|src=\{[^}]*image_url/, /shownPhoto\(/)).toEqual([]);
  });
});
