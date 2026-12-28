/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import itCommon from "@/messages/it/common.json";
import { CreditedThumb, PhotoCredit } from "./PhotoCredit";
import { withCredit } from "@/lib/images/wikimedia-credit";

/**
 * A Wikimedia photo shows its author, linked to its Commons page, and its
 * licence, linked to the licence itself; other photos show nothing.
 */

const photo = withCredit("/api/images/wikimedia/0123456789abcdef0123-500.jpg", { author: "A. Photographer", license: "CC BY-SA 4.0", file: "Belém Tower.jpg" });
const page = "https://commons.wikimedia.org/wiki/File:Bel%C3%A9m_Tower.jpg";
const deed = "https://creativecommons.org/licenses/by-sa/4.0/";

const inEnglish = (ui: ReactNode) => render(<NextIntlClientProvider locale="en" messages={{ common: enCommon }}>{ui}</NextIntlClientProvider>);

describe("PhotoCredit", () => {
  it("credits a Wikimedia photo: its author linked to its page, its licence to the licence", () => {
    const { container, getByRole } = inEnglish(<PhotoCredit src={photo} />);
    expect(container.textContent).toBe("Photo: A. Photographer · CC BY-SA 4.0, cropped");
    expect(getByRole("link", { name: "A. Photographer" }).getAttribute("href")).toBe(page);
    expect(getByRole("link", { name: "CC BY-SA 4.0" }).getAttribute("href")).toBe(deed);
  });

  it("says it in the page's language", () => {
    const { container } = render(
      <NextIntlClientProvider locale="it" messages={{ common: itCommon }}>
        <PhotoCredit src={photo} />
      </NextIntlClientProvider>,
    );
    expect(container.textContent).toBe("Foto: A. Photographer · CC BY-SA 4.0, ritagliata");
  });

  it("names a licence it can't link without a link, and an unnamed author as Wikimedia Commons", () => {
    const pd = withCredit("/api/images/wikimedia/0123456789abcdef0123-500.jpg", { author: "", license: "Public domain", file: "Belém Tower.jpg" });
    const { container, getAllByRole } = inEnglish(<PhotoCredit src={pd} />);
    expect(container.textContent).toBe("Photo: Wikimedia Commons · Public domain, cropped");
    expect(getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([page]);
  });

  it("doesn't let a click on either link reach the card underneath", () => {
    const onCard = vi.fn();
    const { getAllByRole } = inEnglish(
      <div onClick={onCard}>
        <PhotoCredit src={photo} />
      </div>,
    );
    for (const link of getAllByRole("link")) fireEvent.click(link);
    expect(onCard).not.toHaveBeenCalled();
  });

  it("keeps the licence in view: a long credit wraps rather than being cut off", () => {
    const { container } = inEnglish(<PhotoCredit src={photo} />);
    const box = container.firstElementChild as HTMLElement;
    expect(box.className).not.toContain("truncate");
    expect(box.className).toContain("max-w-[85%]");
  });

  it("stays the size of its words on a phone, whatever the page's rule for tap targets", () => {
    const { getAllByRole } = inEnglish(<PhotoCredit src={photo} />);
    for (const link of getAllByRole("link")) {
      expect(link.className).toContain("min-h-0!");
      expect(link.className).toContain("min-w-0!");
    }
  });

  it("links a stock photo to its page on Pexels", () => {
    const { container, getByRole } = inEnglish(<PhotoCredit src="https://images.pexels.com/photos/27348447/pexels-photo-27348447.jpeg?w=800" />);
    expect(container.textContent).toBe("Photo: Pexels");
    expect(getByRole("link", { name: "Pexels" }).getAttribute("href")).toBe("https://www.pexels.com/photo/27348447/");
  });

  it("shows nothing for any other photo", () => {
    for (const src of ["/api/places/photo?name=places%2FX%2Fphotos%2FY&w=600&h=400", "/images/a.jpg", undefined]) {
      expect(inEnglish(<PhotoCredit src={src} />).container.innerHTML).toBe("");
    }
  });
});

describe("CreditedThumb", () => {
  it("links a small Wikimedia photo to its page, the credit in its title", () => {
    const { getByRole } = inEnglish(
      <CreditedThumb src={photo}>
        <span>Belém Tower</span>
      </CreditedThumb>,
    );
    expect(getByRole("link").getAttribute("title")).toBe("Photo: A. Photographer · CC BY-SA 4.0, cropped");
    expect(getByRole("link").getAttribute("href")).toBe(page);
  });

  it("leaves any other photo as it is", () => {
    const { container } = inEnglish(
      <CreditedThumb src="/api/places/photo?name=x&w=600&h=400">
        <span>x</span>
      </CreditedThumb>,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe("x");
  });
});
