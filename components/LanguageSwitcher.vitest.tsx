/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const push = vi.fn();
const page = vi.hoisted(() => ({ pathname: "/", locale: "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => page.pathname }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key, useLocale: () => page.locale }));
// The languages only: the real module also sets up the server's side of them.
vi.mock("@/i18n", () => ({
  locales: ["en", "es", "it", "pt"],
  localeNames: { en: "English", es: "Espanol", it: "Italiano", pt: "Português" },
  localeFlags: { en: "", es: "", it: "", pt: "" },
}));

import LanguageSwitcher from "./LanguageSwitcher";

/** Changing language opens the same page in the new language, with everything its address carried. */

function at(address: string, locale = "en") {
  window.history.replaceState({}, "", address);
  page.pathname = window.location.pathname;
  page.locale = locale;
  render(<LanguageSwitcher />);
  fireEvent.click(screen.getByRole("button", { name: "select" }));
}
const choose = (language: string) => fireEvent.click(screen.getByRole("button", { name: new RegExp(language) }));

beforeEach(() => {
  push.mockReset();
  document.cookie = "NEXT_LOCALE=;path=/;max-age=0";
});
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("changing language", () => {
  it("opens the same page under the new language", () => {
    at("/blog/some-guide");
    choose("Italiano");
    expect(push).toHaveBeenCalledWith("/it/blog/some-guide");
  });

  it("goes back to English without a prefix", () => {
    at("/it/blog/some-guide", "it");
    choose("English");
    expect(push).toHaveBeenCalledWith("/blog/some-guide");
  });

  it("swaps one language for another, and the home page for the home page", () => {
    at("/es/contact", "es");
    choose("Português");
    expect(push).toHaveBeenCalledWith("/pt/contact");
    cleanup();
    at("/");
    choose("Espanol");
    expect(push).toHaveBeenLastCalledWith("/es");
    cleanup();
    at("/es", "es");
    choose("English");
    expect(push).toHaveBeenLastCalledWith("/");
  });

  it("keeps what the address carried after its path: a link's details live there", () => {
    at("/guests/casa-lucia-rome?c=Rome&s=Casa+Lucia&t=Da+Enzo+al+29");
    choose("Italiano");
    expect(push).toHaveBeenCalledWith("/it/guests/casa-lucia-rome?c=Rome&s=Casa+Lucia&t=Da+Enzo+al+29");
  });

  it("keeps the place on the page it pointed at", () => {
    at("/it/blog/some-guide?from=share#day-2", "it");
    choose("English");
    expect(push).toHaveBeenCalledWith("/blog/some-guide?from=share#day-2");
  });

  it("remembers the choice for the next visit", () => {
    at("/blog/some-guide");
    choose("Italiano");
    expect(document.cookie).toContain("NEXT_LOCALE=it");
  });
});
