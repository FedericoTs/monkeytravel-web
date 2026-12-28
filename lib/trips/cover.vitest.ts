/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import type { ItineraryDay } from "@/types";
import { pickCoverFromItinerary, tripNear } from "./cover";

const photo = (id: string, width = 500, licence = "CC+BY-SA+4.0") => `/api/images/wikimedia/${id}-${width}.jpg?a=X&l=${licence}&f=X.jpg`;
const day = (...activities: Array<{ type: string; image_url?: string }>) =>
  ({ day_number: 1, activities: activities.map((a, i) => ({ id: `a${i}`, name: `A${i}`, ...a })) }) as unknown as ItineraryDay;

describe("pickCoverFromItinerary", () => {
  it("takes the first sight with a photo of its own, at its larger copy, credit kept", () => {
    const cover = pickCoverFromItinerary([
      day({ type: "restaurant", image_url: photo("aaaaaaaaaaaaaaaaaaaa") }, { type: "attraction", image_url: photo("bbbbbbbbbbbbbbbbbbbb") }),
      day({ type: "museum", image_url: photo("cccccccccccccccccccc") }),
    ]);
    expect(cover).toBe(photo("bbbbbbbbbbbbbbbbbbbb", 960));
  });

  it("falls back to another photo of a place, never transport or lodging", () => {
    const cover = pickCoverFromItinerary([
      day({ type: "transport", image_url: photo("aaaaaaaaaaaaaaaaaaaa") }, { type: "accommodation", image_url: photo("bbbbbbbbbbbbbbbbbbbb") }),
      day({ type: "restaurant", image_url: photo("cccccccccccccccccccc") }),
    ]);
    expect(cover).toBe(photo("cccccccccccccccccccc", 960));
  });

  it("is null when the trip has only stand-ins, photos the site doesn't show, or nothing usable", () => {
    for (const image_url of ["https://images.pexels.com/photos/1/a.jpeg?w=600", "/api/places/photo?name=places%2Fx%2Fphotos%2Fp&w=600&h=400", photo("aaaaaaaaaaaaaaaaaaaa", 500, "CC+BY+2.0"), undefined]) {
      expect(pickCoverFromItinerary([day({ type: "attraction", image_url })]), String(image_url)).toBeNull();
    }
    expect(pickCoverFromItinerary([day({ type: "transport", image_url: photo("aaaaaaaaaaaaaaaaaaaa") })])).toBeNull();
    expect(pickCoverFromItinerary(undefined)).toBeNull();
  });
});

describe("tripNear", () => {
  it("is none without a real point", () => {
    expect(tripNear(undefined)).toBeUndefined();
    expect(tripNear([day({ type: "attraction" })])).toBeUndefined();
  });
});
