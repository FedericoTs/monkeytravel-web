import { describe, expect, it } from "vitest";
import { bareCoverImage } from "./og-image";
import { withCredit } from "@/lib/images/wikimedia-credit";

/** A link preview shows its image with no credit beside it, so a trip's cover goes there only when its licence asks for none. */

describe("a trip cover as a bare link-preview image", () => {
  it("is a stock photo, whose licence asks for no credit", () => {
    const stock = "https://images.pexels.com/photos/1/a.jpeg?auto=compress&w=1200";
    expect(bareCoverImage(stock)).toBe(stock);
  });

  it("is never a Commons or Google photo, which needs its credit where it shows", () => {
    const commons = withCredit("/api/images/wikimedia/0123456789abcdef0123-1920.jpg", { author: "A. Photographer", license: "CC BY-SA 2.0", file: "Belém Tower.jpg" });
    for (const url of [
      commons,
      "/api/images/wikimedia/0123456789abcdef0123-1920.jpg",
      "/api/places/photo?name=places%2FX%2Fphotos%2FY&w=1200&h=630",
      "https://maps.googleapis.com/maps/api/place/photo?photoreference=x",
      "https://lh3.googleusercontent.com/places/x",
      "https://example.com/https://images.pexels.com/photos/1/a.jpeg",
      "",
      null,
      undefined,
    ]) {
      expect(bareCoverImage(url), String(url)).toBeNull();
    }
  });
});
