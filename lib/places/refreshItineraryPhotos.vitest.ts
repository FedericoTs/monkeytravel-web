/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ItineraryDay } from "@/types";
import { curatedFor } from "@/lib/images/curated";

/**
 * A stored trip is read with only the photos the site may show, and with the Wikimedia photos found for its
 * places since it was planned: for that read only, and never over a photo of the place itself.
 */

const WIKI = "/api/images/wikimedia/abc-500.jpg?a=X&l=CC0&f=Y.jpg";
const OWN = "/api/images/wikimedia/def-500.jpg?a=X&l=CC+BY-SA+4.0&f=Z.jpg";
const OLDER = "/api/images/wikimedia/def-500.jpg?a=X&l=CC+BY-SA+3.0&f=Z.jpg";
const GOOGLE = "/api/places/photo?name=places%2Fx%2Fphotos%2Fp&w=600&h=400";
const STOCK = "https://images.pexels.com/photos/1/a.jpeg";

let cached: Map<string, string | null>;
let failing = false;
const cachedLandmarkPhotos = vi.fn(async (keys: string[]) => {
  if (failing) throw new Error("cache down");
  return new Map([...cached].filter(([key]) => keys.includes(key)));
});
vi.mock("@/lib/images/landmark-photos", () => ({ cachedLandmarkPhotos: (keys: string[]) => cachedLandmarkPhotos(keys) }));

const { refreshItineraryPhotos, refreshTripItinerary } = await import("./refreshItineraryPhotos");
const { normalizeActivityKey } = await import("@/lib/images/activity");

const PRAGUE = "Prague, Czechia";
const days = (...stops: Array<{ name: string; type?: string; image_url?: string }>) =>
  [{ day_number: 1, activities: stops.map((a, i) => ({ id: `a${i}`, type: "attraction", ...a })) }] as unknown as ItineraryDay[];
const photos = (shown: ItineraryDay[]) => shown.flatMap((d) => d.activities.map((a) => a.image_url));

beforeEach(() => {
  cached = new Map([
    [normalizeActivityKey("Charles Bridge", PRAGUE), WIKI],
    [normalizeActivityKey("Prague Castle", PRAGUE), WIKI],
    [normalizeActivityKey("Lokál", PRAGUE), null],
  ]);
  failing = false;
  cachedLandmarkPhotos.mockClear();
});

describe("refreshItineraryPhotos", () => {
  it("leaves out Google's photos and older licences, with a generic table on a meal, and keeps the rest", async () => {
    const stored = days(
      { name: "Charles Bridge", image_url: GOOGLE },
      { name: "Prague Castle", image_url: OLDER },
      { name: "Lokál", type: "restaurant", image_url: GOOGLE },
      { name: "Petřín Hill", image_url: OWN },
      { name: "Old Town", image_url: STOCK },
      { name: "Letná Park" },
    );
    const before = structuredClone(stored);
    expect(photos(await refreshItineraryPhotos(stored))).toEqual([null, null, curatedFor("Lokál", "restaurant"), OWN, STOCK, undefined]);
    // The stored copy is not changed.
    expect(stored).toEqual(before);
  });

  it("gives back a trip with nothing to leave out as it is, and takes odd shapes", async () => {
    const fine = days({ name: "Petřín Hill", image_url: OWN });
    expect(await refreshItineraryPhotos(fine)).toBe(fine);
    expect(await refreshItineraryPhotos(null)).toEqual([]);
    const odd = [{ day_number: 1 }, ...days({ name: "Charles Bridge", image_url: GOOGLE })] as unknown as ItineraryDay[];
    expect((await refreshItineraryPhotos(odd))[0]).toEqual({ day_number: 1 });
  });
});

describe("refreshTripItinerary with the trip's destination", () => {
  it("shows the photos found in place of stand-ins and of photos left out, never over a photo of the place", async () => {
    const stored = days(
      { name: "Charles Bridge", image_url: GOOGLE },
      { name: "Prague Castle", image_url: OWN },
      { name: "Lokál", type: "restaurant", image_url: STOCK },
      { name: "Charles Bridge" },
    );
    expect(photos(await refreshTripItinerary(stored, PRAGUE))).toEqual([WIKI, OWN, STOCK, WIKI]);
    expect(stored[0].activities[0].image_url).toBe(GOOGLE);
    expect([...cachedLandmarkPhotos.mock.calls[0][0]].sort()).toEqual([normalizeActivityKey("Charles Bridge", PRAGUE), normalizeActivityKey("Lokál", PRAGUE)].sort());
  });

  it("reads nothing without a destination or a stop to fill, and shows the stand-ins when the cache can't be read", async () => {
    const stored = () => days({ name: "Charles Bridge", image_url: STOCK });
    expect(photos(await refreshTripItinerary(stored()))).toEqual([STOCK]);
    expect(photos(await refreshTripItinerary(days({ name: "Prague Castle", image_url: OWN }), PRAGUE))).toEqual([OWN]);
    expect(cachedLandmarkPhotos).not.toHaveBeenCalled();
    failing = true;
    expect(photos(await refreshTripItinerary(stored(), PRAGUE))).toEqual([STOCK]);
  });

  // The found photos are kept by name: two stops can share one.
  it("keeps a stop's own photo when its namesake shows a stand-in", async () => {
    const stored = days({ name: "Charles Bridge", image_url: STOCK }, { name: "Charles Bridge", image_url: OWN });
    expect(photos(await refreshTripItinerary(stored, PRAGUE))).toEqual([WIKI, OWN]);
  });
});
