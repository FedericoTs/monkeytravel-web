/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import { withCredit } from "@/lib/images/wikimedia-credit";
import type { ExploreTripCard } from "@/lib/explore/types";

/**
 * A Wikimedia photo on a public trip card shows its credit, the author linked
 * to the photo's page and the licence to the licence, while the card still
 * opens the trip; a stock photo shows none.
 */

// next/image needs a Next runtime jsdom does not provide: the stand-in only notes what it is asked to draw.
const drawn = vi.hoisted((): string[] => []);
vi.mock("next/image", () => ({
  default: ({ src }: { src: string }) => {
    drawn.push(src);
    return null;
  },
}));
vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { readFileSync } = await import("fs");
  const { join } = await import("path");
  const common = JSON.parse(readFileSync(join(process.cwd(), "messages", "en", "common.json"), "utf8"));
  return {
    getTranslations: async ({ namespace }: { namespace: string }) =>
      createTranslator({ locale: "en", messages: { common }, namespace: namespace as never, onError: () => {} }),
  };
});

const { default: TripCard } = await import("./explore/TripCard");
const { default: CreatorProfile } = await import("./creator/CreatorProfile");

const commons = withCredit("/api/images/wikimedia/0123456789abcdef0123-1920.jpg", {
  author: "A. Photographer",
  license: "CC BY-SA 4.0",
  file: "Belém Tower.jpg",
});
const stock = "https://images.pexels.com/photos/1/a.jpeg";
const page = "https://commons.wikimedia.org/wiki/File:Bel%C3%A9m_Tower.jpg";
const deed = "https://creativecommons.org/licenses/by-sa/4.0/";

const inEnglish = (ui: ReactNode) => render(<NextIntlClientProvider locale="en" messages={{ common: enCommon }}>{ui}</NextIntlClientProvider>);

const exploreTrip = (coverImage: string | null): ExploreTripCard => ({
  id: "t1",
  title: "Three days in Lisbon",
  description: null,
  publicSlug: "three-days-in-lisbon",
  destination: "Lisbon",
  countryCode: "PT",
  durationDays: 3,
  coverImage,
  tags: [],
  budgetTier: null,
  trendingScore: 0,
  viewCount: 0,
  copyCount: 0,
  likeCount: 0,
  saveCount: 0,
  forkCount: 0,
  author: { displayName: "Ana" },
  authorNote: null,
  isEditorsPick: false,
  travelStyle: "classic",
  sharedAt: null,
});

const creator = (coverImage: string | null) => ({
  username: "ana",
  displayName: "Ana",
  avatarUrl: null,
  bio: null,
  publicTripCount: 1,
  totalLikes: 0,
  trips: [{ id: "t1", publicSlug: "three-days-in-lisbon", title: "Three days in Lisbon", destination: "Lisbon", coverImage, likeCount: 0, saveCount: 0 }],
});

const hrefs = (container: HTMLElement) => [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));

describe("the trip cards on public pages", () => {
  it("credit a Wikimedia cover on the explore and destination pages' cards, which still open the trip", () => {
    const { container, getByRole } = inEnglish(<TripCard trip={exploreTrip(commons)} />);
    expect(getByRole("link", { name: "A. Photographer" }).getAttribute("href")).toBe(page);
    expect(getByRole("link", { name: "CC BY-SA 4.0" }).getAttribute("href")).toBe(deed);
    expect(hrefs(container)).toContain("/trip/three-days-in-lisbon");
  });

  it("credit a Wikimedia cover on a creator's cards, whose stretched link opens the trip without holding the credit", async () => {
    const { container, getByRole } = inEnglish(await CreatorProfile({ creator: creator(commons), locale: "en" }));
    expect(getByRole("link", { name: "A. Photographer" }).getAttribute("href")).toBe(page);
    expect(getByRole("link", { name: "CC BY-SA 4.0" }).getAttribute("href")).toBe(deed);
    const card = getByRole("link", { name: "Three days in Lisbon" });
    expect(card.getAttribute("href")).toBe("/trip/three-days-in-lisbon");
    expect(card.querySelector("a")).toBeNull();
    expect(container.querySelector("a a")).toBeNull();
  });

  it("draw the destination's own cover, or none, where a stored list still has a photo we don't show", () => {
    const older = commons.replace("4.0", "3.0");
    for (const stored of [older, "/api/places/photo?name=places%2Fa%2Fphotos%2Fb", "https://example.com/a.jpg"]) {
      drawn.length = 0;
      const known = inEnglish(<TripCard trip={exploreTrip(stored)} />);
      expect(drawn).toHaveLength(1);
      expect(decodeURIComponent(drawn[0])).toContain("images.pexels.com");
      expect(known.queryByRole("link", { name: "A. Photographer" })).toBeNull();
      expect(known.getByRole("link", { name: /Pexels/ }).getAttribute("href")).toContain("https://www.pexels.com/photo/");
      known.unmount();
      drawn.length = 0;
      inEnglish(<TripCard trip={{ ...exploreTrip(stored), destination: "Nowhere in particular" }} />);
      expect(drawn).toEqual([]);
    }
  });

  it("show no credit for a stock photo", async () => {
    expect(hrefs(inEnglish(<TripCard trip={exploreTrip(stock)} />).container)).not.toContain(page);
    const { container } = inEnglish(await CreatorProfile({ creator: creator(stock), locale: "en" }));
    expect(hrefs(container).some((h) => h?.includes("wikimedia.org") || h?.includes("creativecommons.org"))).toBe(false);
  });
});
