import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import common from "@/messages/en/common.json";
import { PlaceCacheProvider } from "@/lib/context/PlaceCacheContext";
import PlaceGallery from "./PlaceGallery";

/**
 * Google's terms: its place details and photos, shown without its map, name Google Maps; each photo's
 * author is credited with a link, here in the larger view a thumbnail opens, which also links the
 * photo's own page on Google Maps.
 */

const PROFILE = "https://maps.google.com/maps/contrib/1";
const ON_MAPS = "https://www.google.com/maps/place//photo-a";
const place = {
  placeId: "p1",
  name: "Time Out Market",
  address: "Av. 24 de Julho",
  location: { latitude: 38.7, longitude: -9.1 },
  rating: 4.5,
  photos: [
    {
      url: "https://example.com/a.jpg",
      thumbnailUrl: "https://example.com/a-t.jpg",
      width: 1200,
      height: 800,
      attribution: "Ana Pereira",
      authors: [{ name: "Ana Pereira", uri: PROFILE }],
      mapsUri: ON_MAPS,
    },
  ],
};

// jsdom has no element.scrollTo (the viewer's thumbnail strip scrolls to the current photo).
const scrollTo = Element.prototype.scrollTo;
beforeAll(() => {
  Element.prototype.scrollTo = () => {};
});
afterAll(() => {
  Element.prototype.scrollTo = scrollTo;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function gallery() {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => place })));
  render(
    // Mounted inside the place cache, as every page that shows it is.
    <NextIntlClientProvider locale="en" messages={{ common }}>
      <PlaceCacheProvider>
        <PlaceGallery placeName={place.name} placeAddress={place.address} />
      </PlaceCacheProvider>
    </NextIntlClientProvider>
  );
  return screen.findByRole("button", { name: "Time Out Market photo 1" });
}

describe("PlaceGallery's credit to Google", () => {
  it("names Google Maps under the place's details and photos, as Google asks", async () => {
    await gallery();
    const maps = screen.getByText("Google Maps");
    expect(maps.getAttribute("translate")).toBe("no");
    expect(maps.className.split(" ")).toEqual(
      expect.arrayContaining(["whitespace-nowrap", "font-sans", "text-[12px]", "font-normal", "tracking-normal", "text-[#5E5E5E]"])
    );
  });

  it("opens the photo with its author's link and its page on Google Maps", async () => {
    fireEvent.click(await gallery());
    const viewer = screen.getByRole("dialog", { name: "Time Out Market" });
    expect(within(viewer).getByRole("link", { name: "Ana Pereira" }).getAttribute("href")).toBe(PROFILE);
    expect(within(viewer).getByRole("link", { name: "Original photo" }).getAttribute("href")).toBe(ON_MAPS);
    expect(within(viewer).getByText("Google Maps")).toBeTruthy();
  });
});
