import { describe, expect, it } from "vitest";
import { findCuratedImage, shownCover } from "./curated-destinations";

const COMMONS = "/api/images/wikimedia/0123456789abcdef0123-960.jpg?a=X&l=CC+BY-SA+4.0&f=X.jpg";
const GOOGLE = "/api/places/photo?name=places%2FX%2Fphotos%2FY&w=1920&h=1200";

describe("shownCover", () => {
  it("is the trip's own cover when the site may show it", () => {
    expect(shownCover(COMMONS, "Paris, France")).toBe(COMMONS);
  });

  it("is the destination's stock photo in place of one it may not show, or of none", () => {
    const paris = findCuratedImage("Paris, France");
    expect(paris).toMatch(/^https:\/\/images\.pexels\.com\//);
    for (const url of [GOOGLE, COMMONS.replace("4.0", "3.0"), null, undefined]) expect(shownCover(url, "Paris, France")).toBe(paris);
  });

  it("is none for a destination without a stock photo of its own", () => {
    expect(shownCover(GOOGLE, "Holmes County, Ohio")).toBeNull();
    expect(shownCover(GOOGLE, null)).toBeNull();
  });
});
