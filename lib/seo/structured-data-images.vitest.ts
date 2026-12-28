import { describe, expect, it } from "vitest";
import { generateTouristAttractionSchema } from "./structured-data";

/** A search engine shows a page's data without the credit beside the photo: only a stock one, which asks for none, goes in. */
describe("a stop's image in the page's structured data", () => {
  const image = (image_url: string) => generateTouristAttractionSchema({ name: "Belém Tower", image_url } as Parameters<typeof generateTouristAttractionSchema>[0]).image;

  it("is a stock photo's", () => {
    expect(image("https://images.pexels.com/photos/1/a.jpeg")).toBe("https://images.pexels.com/photos/1/a.jpeg");
  });

  it.each(["/api/images/wikimedia/0123456789abcdef0123-500.jpg?a=X&l=CC+BY-SA+4.0&f=X.jpg", "/api/places/photo?name=places%2Fx%2Fphotos%2Fp&w=600&h=400"])("is left out for %s", (url) => {
    expect(image(url)).toBeUndefined();
  });
});
