import { test, expect, type Locator, type Page } from "@playwright/test";
import { isolate } from "./wizard-draft";

/**
 * On a touch screen a link or a button is at least 44 px each way: a default
 * (app/globals.css, in the base layer) that a min-h-* or min-w-* class on the
 * element replaces. So a larger minimum is kept, a smaller one that names its
 * touch size is 44 px there and itself for a mouse, and words in a row stay
 * level with what is beside them. These are real boxes in a browser;
 * app/touch-tap-minimums.vitest.ts reads the source for the same rule.
 */

const PHONE = { width: 390, height: 844 };

/** An element's width and height, to a tenth of a px. */
async function sizeOf(target: Locator): Promise<[number, number]> {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  return [Math.round(box!.width * 10) / 10, Math.round(box!.height * 10) / 10];
}

/** Where the words of an element sit, top to bottom: the middle of its text, not of its box. */
const wordsMiddle = (target: Locator) =>
  target.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rect = range.getBoundingClientRect();
    return rect.top + rect.height / 2;
  });

async function open(page: Page, path: string) {
  await isolate(page);
  await page.goto(path);
}

test.describe("links and buttons on a touch screen", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("one with no minimum of its own is 44 px, and a breadcrumb's words stay level with its slash", async ({ page }) => {
    await open(page, "/destinations");

    // An icon in 8 px of padding: 38 px without the rule.
    expect(await sizeOf(page.getByRole("button", { name: "Toggle menu" }))).toEqual([44, 44]);

    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    const home = crumbs.getByRole("link", { name: "Home" });
    expect((await sizeOf(home))[1]).toBe(44);
    const slash = crumbs.getByText("/", { exact: true }).first();
    expect(Math.abs((await wordsMiddle(home)) - (await wordsMiddle(slash)))).toBeLessThanOrEqual(1);

    expect((await sizeOf(page.getByRole("link", { name: "Romantic", exact: true })))[1]).toBe(44);
  });

  test("one that asks for more than 44 px gets it", async ({ page }) => {
    await open(page, "/blog/bangkok-5-day-itinerary");
    // min-h-[48px]: while the rule sat outside every layer it won, and this button was 45 px.
    expect((await sizeOf(page.getByRole("link", { name: "Generate My Itinerary", exact: true })))[1]).toBe(48);
  });

  test("one that asks for less names its touch size, and is 44 px", async ({ page }) => {
    await open(page, "/trips/new");
    // min-h-[36px] pointer-coarse:min-h-[44px]
    expect((await sizeOf(page.getByRole("button", { name: "Weekend", exact: true })))[1]).toBe(44);
  });
});

test.describe("the same controls for a mouse, on a window as narrow", () => {
  test.use({ viewport: PHONE, hasTouch: false });

  test("keep the size they ask for: the touch minimum is for touch", async ({ page }) => {
    await open(page, "/trips/new");
    expect((await sizeOf(page.getByRole("button", { name: "Weekend", exact: true })))[1]).toBe(36);
  });
});
