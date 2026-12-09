import { afterEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import enCommon from "@/messages/en/common.json";
import { PlaceCacheProvider, usePlaceCache } from "@/lib/context/PlaceCacheContext";
import PlaceGallery from "./PlaceGallery";

/**
 * Outside PlaceCacheProvider the gallery got new cache functions on every render, and its fetch
 * effect lists them: each answer re-rendered it and asked /api/places, a paid call, again.
 */
const PLACE = {
  placeId: "p1",
  name: "Time Out Market",
  address: "Av. 24 de Julho",
  location: { latitude: 38.7, longitude: -9.1 },
  photos: [{ url: "https://example.com/a.jpg", thumbnailUrl: "https://example.com/a-t.jpg", width: 1200, height: 800, attribution: "Google" }],
};
const FIRST_PHOTO = `${PLACE.name} photo 1`;

afterEach(() => vi.unstubAllGlobals());

function stubPlaces() {
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ ...PLACE }) }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const inEnglish = (children: ReactNode) => (
  <NextIntlClientProvider locale="en" messages={{ common: enCommon }}>
    {children}
  </NextIntlClientProvider>
);
const gallery = (key = "first") => <PlaceGallery key={key} placeName={PLACE.name} placeAddress={PLACE.address} />;
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("the place cache outside its provider", () => {
  it("gives the same functions on every render", () => {
    const { result, rerender } = renderHook(() => usePlaceCache());
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it("keeps nothing", () => {
    const { result } = renderHook(() => usePlaceCache());
    result.current.setPlace("k", PLACE);
    expect(result.current.hasPlace("k")).toBe(false);
    expect(result.current.getPlace("k")).toBeNull();
  });

  it("lets a gallery ask for its place once", async () => {
    const fetch = stubPlaces();
    render(inEnglish(gallery()));
    await screen.findByAltText(FIRST_PHOTO);
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("the place cache inside its provider", () => {
  it("lets a gallery ask once, and a second one for the same place not at all", async () => {
    const fetch = stubPlaces();
    const { rerender } = render(inEnglish(<PlaceCacheProvider>{gallery()}</PlaceCacheProvider>));
    await screen.findByAltText(FIRST_PHOTO);
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);

    rerender(inEnglish(<PlaceCacheProvider>{gallery()}{gallery("second")}</PlaceCacheProvider>));
    await waitFor(() => expect(screen.getAllByAltText(FIRST_PHOTO)).toHaveLength(2));
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
