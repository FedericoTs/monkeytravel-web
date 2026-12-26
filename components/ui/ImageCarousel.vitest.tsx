import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import common from "@/messages/en/common.json";
import esCommon from "@/messages/es/common.json";
import itCommon from "@/messages/it/common.json";
import ptCommon from "@/messages/pt/common.json";
import ImageCarousel from "./ImageCarousel";

const images = [
  { url: "https://example.com/a.jpg", alt: "First" },
  { url: "https://example.com/b.jpg", alt: "Second" },
];

const carousel = (onClose = () => {}) => (
  <NextIntlClientProvider locale="en" messages={{ common }}>
    <ImageCarousel images={images} onClose={onClose} placeName="Belém Tower" />
  </NextIntlClientProvider>
);

// jsdom has no element.scrollTo (the thumbnail strip scrolls to the current image).
const scrollTo = Element.prototype.scrollTo;
beforeAll(() => {
  Element.prototype.scrollTo = () => {};
});
afterAll(() => {
  Element.prototype.scrollTo = scrollTo;
});
afterEach(cleanup);

describe("ImageCarousel", () => {
  it("renders nothing in the server HTML (it is a portal)", () => {
    expect(renderToString(carousel())).toBe("");
  });

  it("opens on its first client render, takes focus and closes on Escape", async () => {
    const onClose = vi.fn();
    render(carousel(onClose));
    const dialog = screen.getByRole("dialog", { name: "Belém Tower" });
    expect(dialog.parentElement).toBe(document.body);

    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(dialog.contains(document.activeElement)).toBe(true);

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("steps through the photos with the arrow keys and stops at either end", () => {
    const three = [...images, { url: "https://example.com/c.jpg", alt: "Third" }];
    render(
      <NextIntlClientProvider locale="en" messages={{ common }}>
        <ImageCarousel images={three} onClose={() => {}} />
      </NextIntlClientProvider>
    );
    const press = (key: string) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key })));

    press("ArrowRight");
    press("ArrowRight");
    press("ArrowRight");
    expect(screen.getByAltText("Third")).toBeTruthy();

    press("ArrowLeft");
    expect(screen.getByAltText("Second")).toBeTruthy();
    press("ArrowLeft");
    press("ArrowLeft");
    expect(screen.getByAltText("First")).toBeTruthy();
  });

  it("lets go of the zoom when another photo is shown", () => {
    render(carousel());
    const zoomed = () =>
      [...document.querySelectorAll<HTMLElement>("[style]")].some((el) => el.style.transform.startsWith("scale("));
    fireEvent.click(screen.getByAltText("First"));
    fireEvent.click(screen.getByAltText("First"));
    expect(zoomed()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "View photo 2" }));
    expect(screen.getByAltText("Second")).toBeTruthy();
    expect(zoomed()).toBe(false);
  });
});

// Google's photo policy: the author, linked to their profile; Google Maps named in its own words; the
// photo's own page on Google Maps one tap away.
describe("ImageCarousel's photo credit", () => {
  const PROFILE = "https://maps.google.com/maps/contrib/1";
  const ON_MAPS = "https://www.google.com/maps/place//photo-a";
  const google = [
    { url: "https://example.com/a.jpg", alt: "First", attribution: "Ana Pereira", authors: [{ name: "Ana Pereira", uri: PROFILE }], mapsUri: ON_MAPS },
    { url: "https://example.com/b.jpg", alt: "Second", attribution: "Rui Costa", authors: [{ name: "Rui Costa" }, { name: "Inês Lopes", uri: `${PROFILE}2` }] },
  ];
  const MESSAGES = { en: common, es: esCommon, it: itCommon, pt: ptCommon };
  const open = (props: Partial<ComponentProps<typeof ImageCarousel>> = {}, locale: keyof typeof MESSAGES = "en") =>
    render(
      <NextIntlClientProvider locale={locale} messages={{ common: MESSAGES[locale] }}>
        <ImageCarousel images={google} onClose={() => {}} fromGoogleMaps {...props} />
      </NextIntlClientProvider>
    );
  const credit = (text: string) => screen.getByText((_, el) => el?.tagName === "P" && el.textContent === text);

  it("names the author with a link to their profile, then Google Maps and the photo's page there", () => {
    open({ placeName: "Belém Tower" });
    const author = screen.getByRole("link", { name: "Ana Pereira" });
    expect(credit("Photo: Ana Pereira").contains(author)).toBe(true);
    expect(author.getAttribute("href")).toBe(PROFILE);
    expect(author.getAttribute("target")).toBe("_blank");
    expect(author.getAttribute("rel")).toBe("noopener noreferrer");
    const maps = screen.getByText("Google Maps");
    expect(maps.getAttribute("translate")).toBe("no");
    expect(maps.closest("a")).toBeNull();
    const original = screen.getByRole("link", { name: "Original photo" });
    expect(original.getAttribute("href")).toBe(ON_MAPS);
    expect(original.getAttribute("target")).toBe("_blank");
    expect(original.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("draws Google Maps as Google asks: one line, regular weight, 12 px, white", () => {
    open();
    const classes = screen.getByText("Google Maps").className.split(" ");
    expect(classes).toEqual(expect.arrayContaining(["whitespace-nowrap", "font-sans", "text-[12px]", "font-normal", "tracking-normal", "text-white"]));
  });

  it("follows the photo on screen: every author, plain text when there is no profile, no page link when Google gave none", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "View photo 2" }));
    expect(credit("Photo: Rui Costa, Inês Lopes")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Rui Costa" })).toBeNull();
    expect(screen.getByRole("link", { name: "Inês Lopes" }).getAttribute("href")).toBe(`${PROFILE}2`);
    expect(screen.queryByRole("link", { name: "Original photo" })).toBeNull();
    expect(screen.getByText("Google Maps")).toBeTruthy();
  });

  const WORDS = {
    es: ["Foto: Ana Pereira", "Foto original"],
    it: ["Foto: Ana Pereira", "Foto originale"],
    pt: ["Foto: Ana Pereira", "Foto original"],
  } as const;
  it.each(["es", "it", "pt"] as const)("keeps the words Google Maps in %s and says the rest in the traveller's language", (locale) => {
    const [line, original] = WORDS[locale];
    open({}, locale);
    expect(credit(line).contains(screen.getByRole("link", { name: "Ana Pereira" }))).toBe(true);
    expect(screen.getByText("Google Maps")).toBeTruthy();
    expect(screen.getByRole("link", { name: original }).getAttribute("href")).toBe(ON_MAPS);
  });

  it("credits the photo with no place name, and names Google Maps only for Google's photos", () => {
    open({ fromGoogleMaps: false });
    expect(screen.getByRole("link", { name: "Ana Pereira" })).toBeTruthy();
    expect(screen.queryByText("Google Maps")).toBeNull();
  });

  it("falls back to the short credit when no authors are given", () => {
    open({ images: [{ url: "https://example.com/c.jpg", alt: "Third", attribution: "Google" }] });
    expect(credit("Photo: Google")).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByText("Google Maps")).toBeTruthy();
  });

  it("shows no credit line for a photo with none, and still names Google Maps for Google's", () => {
    open({ images: [{ url: "https://example.com/d.jpg", alt: "Fourth" }], fromGoogleMaps: false });
    expect(screen.queryByText(/^Photo:/)).toBeNull();
    cleanup();
    open({ images: [{ url: "https://example.com/d.jpg", alt: "Fourth" }] });
    expect(screen.queryByText(/^Photo:/)).toBeNull();
    expect(screen.getByText("Google Maps")).toBeTruthy();
  });
});
