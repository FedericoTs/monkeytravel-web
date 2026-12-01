import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MARKETING_CLIENT_NAMESPACES } from "@/lib/i18n/client-messages";

/**
 * The home page's destination box. A browser that kept a plan gets it where the starters were: one tap opens it in the
 * wizard by its link. The button's words come to the browser with the interface's (common.keptPlan), so the page the
 * server sends, and its own files, stay as they are for everyone else.
 */

const push = vi.fn();
vi.mock("@/lib/i18n/routing", () => ({ useRouter: () => ({ push }) }));
const capture = vi.fn();
vi.mock("@/lib/posthog/events", () => ({ capture: (...args: unknown[]) => capture(...args) }));

const { default: HeroTripInput } = await import("./HeroTripInput");

const TOKEN = "LISBONxxxxxxxxxxxxxxxx";
const kept = (destination = "Lisbon, Portugal") =>
  JSON.stringify([{ token: TOKEN, destination, startDate: "2027-05-12", endDate: "2027-05-15", dayCount: 4, expiresAt: "2099-01-01T00:00:00.000Z" }]);

const WORDS = { common: { keptPlan: { open: "Open your {place} plan ({dates})" } } };

function hero({ words = true, starters = ["Paris", "Tokyo"] }: { words?: boolean; starters?: string[] } = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={words ? WORDS : {}} onError={() => {}}>
      <HeroTripInput placeholder="Where to?" cta="Plan" startersLabel="Popular:" starters={starters} />
    </NextIntlClientProvider>
  );
}

/** The starters' row, as the server draws it for every browser. */
const startersRow = () => screen.getByText("Popular:").parentElement as HTMLElement;
const classes = (el: Element) => el.className.split(/\s+/);

beforeEach(() => {
  localStorage.clear();
  push.mockReset();
  capture.mockReset();
});
afterEach(cleanup);

describe("HeroTripInput", () => {
  it("offers the starters to a browser with no kept plan, in the row as it always was", () => {
    hero();
    expect(screen.getByRole("button", { name: "Paris" })).toBeTruthy();
    expect(startersRow().className).toBe("mt-3 flex flex-wrap items-center justify-center gap-2 lg:justify-start");
    expect(screen.queryByRole("button", { name: /^Open your/ })).toBeNull();
  });

  it("offers the latest kept plan in their place, and opens it by its link", () => {
    localStorage.setItem("mt_kept_plans", kept());
    hero();
    fireEvent.click(screen.getByRole("button", { name: "Open your Lisbon plan (May 12 – May 15)" }));
    expect(push).toHaveBeenCalledWith(`/trips/new#plan=${TOKEN}`);
    expect(capture).toHaveBeenCalledWith("home_kept_plan_opened");
  });

  // The server drew the starters, two lines of them on a phone. Taking them out for a one-line button pulled
  // everything below it up as the page woke: they keep their place, unseen, and the button sits over them.
  it("keeps the starters' place under the button, unseen, so nothing below moves", () => {
    localStorage.setItem("mt_kept_plans", kept());
    hero();
    const row = startersRow();
    expect(classes(row)).toEqual(expect.arrayContaining(["invisible", "relative"]));
    expect(screen.getByRole("button", { name: "Paris" }).parentElement).toBe(row);
    const button = screen.getByRole("button", { name: /^Open your Lisbon plan/ });
    expect(button.parentElement).toBe(row);
    expect(classes(button)).toEqual(expect.arrayContaining(["visible", "absolute"]));
  });

  it("keeps the starters where the browser has no words for a kept plan", () => {
    localStorage.setItem("mt_kept_plans", kept());
    hero({ words: false });
    expect(screen.getByRole("button", { name: "Paris" })).toBeTruthy();
    expect(classes(startersRow())).not.toContain("invisible");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Plan", "Paris", "Tokyo"]);
  });

  it("has its words in every language, among those a marketing page sends to the browser", () => {
    expect(MARKETING_CLIENT_NAMESPACES).toContain("common.keptPlan");
    for (const locale of ["en", "es", "it", "pt"]) {
      const common = JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "common.json"), "utf8"));
      expect(common.keptPlan.open, locale).toContain("{place}");
      expect(common.keptPlan.open, locale).toContain("{dates}");
    }
  });

  it("gives the kept plan a row of its own on a page with no starters", () => {
    localStorage.setItem("mt_kept_plans", kept());
    hero({ starters: [] });
    const button = screen.getByRole("button", { name: "Open your Lisbon plan (May 12 – May 15)" });
    expect(classes(button)).not.toContain("absolute");
    fireEvent.click(button);
    expect(push).toHaveBeenCalledWith(`/trips/new#plan=${TOKEN}`);
  });
});
