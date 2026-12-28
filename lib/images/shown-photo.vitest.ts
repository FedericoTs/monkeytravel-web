import { describe, expect, it } from "vitest";
import { isPlacePhoto, pexelsPage, shownPhoto } from "./shown-photo";
import { withCredit } from "./wikimedia-credit";

/** The one rule for a photo's address, wherever it was stored: shown only with a licence and a credit we can honour. */
const commons = (license: string, author = "A. Photographer", file = "Belém Tower.jpg") =>
  withCredit("/api/images/wikimedia/0123456789abcdef0123-500.jpg", { author, license, file });

describe("shownPhoto", () => {
  it.each(["CC BY-SA 4.0", "CC BY 4.0", "CC0", "CC0 1.0", "Public domain", "PD-old-100"])("shows a Commons photo under %s", (license) => {
    expect(shownPhoto(commons(license))).toBe(commons(license));
    expect(isPlacePhoto(commons(license))).toBe(true);
  });

  it.each(["CC BY-SA 3.0", "CC BY 2.0", "CC BY-SA 2.5", "CC BY-SA 1.0", "CC BY-SA 3.0 de", "CC BY-NC 4.0", "GFDL", "Free use", ""])(
    "leaves out a Commons photo under %j",
    (license) => {
      expect(shownPhoto(commons(license))).toBeNull();
      expect(isPlacePhoto(commons(license))).toBe(false);
    },
  );

  it("needs the author under an attribution licence, and the file always", () => {
    expect(shownPhoto(commons("CC BY-SA 4.0", " "))).toBeNull();
    expect(shownPhoto(commons("CC0", ""))).toBe(commons("CC0", ""));
    expect(shownPhoto(commons("CC0", "A. Photographer", ""))).toBeNull();
    expect(shownPhoto("/api/images/wikimedia/0123456789abcdef0123-500.jpg")).toBeNull();
  });

  it("shows stock photos and the site's own, which are not photos of the place", () => {
    for (const url of ["https://images.pexels.com/photos/1/a.jpeg?w=600", "/images/destinations/lisbon.jpg"]) {
      expect(shownPhoto(url)).toBe(url);
      expect(isPlacePhoto(url)).toBe(false);
    }
  });

  it.each([
    "/api/places/photo?name=places%2FX%2Fphotos%2FY&w=600&h=400",
    "https://maps.googleapis.com/maps/api/place/photo?photo_reference=x",
    "https://upload.wikimedia.org/wikipedia/commons/a/a.jpg",
    "https://images.pexels.com.example.org/photos/1/a.jpeg",
    "https://example.org/a.jpg",
    "/api/img/proxy/https%3A%2F%2Fexample.org%2Fa.jpg",
    "",
    null,
    undefined,
    7,
  ])("leaves out %j", (url) => {
    expect(shownPhoto(url)).toBeNull();
    expect(isPlacePhoto(url)).toBe(false);
  });
});

describe("pexelsPage", () => {
  it("is the photo's page, by its id", () => {
    expect(pexelsPage("https://images.pexels.com/photos/123/pexels-photo-123.jpeg?w=600")).toBe("https://www.pexels.com/photo/123/");
  });

  it.each(["https://images.pexels.com/users/1/a.jpg", "https://images.pexels.com.example.org/photos/1/a.jpg", "/images/a.jpg", null, undefined])("is none for %s", (url) => {
    expect(pexelsPage(url)).toBeNull();
  });
});
