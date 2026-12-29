/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import { cardSizedSrc, isApiImageSrc } from "./proxyUrl";

describe("isApiImageSrc", () => {
  it("is true for our /api/ image routes only", () => {
    expect(isApiImageSrc("/api/images/wikimedia/0123456789abcdef0123-960.jpg?a=X")).toBe(true);
    expect(isApiImageSrc("/api/img/proxy/https%3A%2F%2Fexample.com%2Fa.jpg")).toBe(true);
    expect(isApiImageSrc("/images/destinations/rome.jpg")).toBe(false);
    expect(isApiImageSrc(null)).toBe(false);
  });
});

describe("cardSizedSrc", () => {
  it("takes a stored Wikimedia cover at its card-sized copy, with its credit", () => {
    expect(cardSizedSrc("/api/images/wikimedia/0123456789abcdef0123-1920.jpg?a=X&l=CC0&f=X.jpg")).toBe("/api/images/wikimedia/0123456789abcdef0123-960.jpg?a=X&l=CC0&f=X.jpg");
  });

  it("leaves other srcs unchanged", () => {
    expect(cardSizedSrc("https://images.pexels.com/photos/1/a.jpeg?w=1200")).toBe("https://images.pexels.com/photos/1/a.jpeg?w=1200");
  });
});
