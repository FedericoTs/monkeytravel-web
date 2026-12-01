import { test, expect } from "@playwright/test";
import { acceptEssentialOnly } from "./consent-banner";
import { isolate } from "./wizard-draft";

/**
 * A host makes one link for their guests. A guest who opens it sees whose place
 * it is and what the host recommends, and goes on to the planner with the
 * place, the stay and the host's picks filled in. The link is made in the
 * browser: nothing is asked of a server on the way.
 */

test.describe("a host's link for their guests", () => {
  test.beforeEach(async ({ page }) => {
    await isolate(page);
  });

  test("the link a host makes takes a guest to the planner, around the host's place", async ({ page }) => {
    await page.goto("/for-hosts");
    await acceptEssentialOnly(page);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Give every guest a plan that starts at your door");
    await expect(page.getByText("Write your place and its city to get your link.")).toBeVisible();

    await page.getByLabel("Name of your place").fill("Casa Lucia");
    await page.getByLabel("City or town").fill("Lisbon");
    await page.getByLabel(/^Neighbourhood or street/).fill("Alfama");
    await page.getByLabel("Place 1").fill("Time Out Market");

    const link = await page.getByLabel("Your link").inputValue();
    const made = new URL(link);
    expect(made.origin).toBe(new URL(page.url()).origin);
    expect(made.pathname).toMatch(/^\/guests\/casa-lucia-lisbon-[a-z0-9]{4}$/);
    await expect(page.getByLabel("A message you can paste")).toHaveValue(
      `Hi! To help you plan your days in Lisbon, here is a free day-by-day planner that starts from Casa Lucia and includes the places I always recommend: ${link}`,
    );

    // As the guest: the link, opened.
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Plan your days in Lisbon");
    await expect(page.getByRole("heading", { level: 2, name: "Casa Lucia recommends" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Time Out Market" })).toBeVisible();
    await expect(page.locator("meta[name='robots']")).toHaveAttribute("content", /noindex/);
    await expect(page).toHaveTitle("Casa Lucia: plan your stay in Lisbon | MonkeyTravel");

    await page.getByRole("link", { name: "Plan my stay" }).click();
    await expect(page).toHaveURL(/\/trips\/new\?destination=Lisbon&stay=Casa\+Lucia%2C\+Alfama&must=Time\+Out\+Market&from=host$/);
    await expect(page.locator("input[role='combobox']").first()).toHaveValue("Lisbon");
    await expect(page.getByRole("combobox", { name: "Where are you staying?" })).toHaveValue("Casa Lucia, Alfama");
  });

  test("copies the link for the welcome message", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/for-hosts");
    await acceptEssentialOnly(page);
    await page.getByLabel("Name of your place").fill("Casa Lucia");
    await page.getByLabel("City or town").fill("Lisbon");
    const link = await page.getByLabel("Your link").inputValue();

    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  });

  test("the hosts' page and the guest's page speak the visitor's language", async ({ page }) => {
    await page.goto("/it/for-hosts");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dai a ogni ospite un piano che parte dalla tua porta");
    await expect(page.locator("link[rel='canonical']")).toHaveAttribute("href", "https://monkeytravel.app/it/for-hosts");

    await page.goto("/es/guests/casa-lucia-lisbon?c=Lisboa&s=Casa+Lucia&t=Time+Out+Market");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Organiza tus días en Lisboa");
    await expect(page.getByRole("link", { name: "Planificar mi estancia" })).toHaveAttribute(
      "href",
      "/es/trips/new?destination=Lisboa&stay=Casa+Lucia&must=Time+Out+Market&from=host",
    );
  });

  test("a guest who changes language keeps the host's details", async ({ page }) => {
    await page.goto("/guests/casa-lucia-lisbon?c=Lisbon&s=Casa+Lucia&t=Time+Out+Market");
    await acceptEssentialOnly(page);
    await page.getByRole("button", { name: "Select Language" }).click();
    await page.getByRole("button", { name: /Italiano/ }).click();
    await expect(page).toHaveURL(/\/it\/guests\/casa-lucia-lisbon\?c=Lisbon&s=Casa\+Lucia&t=Time\+Out\+Market$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Organizza le tue giornate a Lisbon");
    await expect(page.getByRole("listitem").filter({ hasText: "Time Out Market" })).toBeVisible();
  });

  test("the hosts' page is in the sitemap in each language, and no guest's page is", async ({ request }) => {
    const sitemap = await (await request.get("/sitemap.xml")).text();
    for (const address of ["/for-hosts", "/es/for-hosts", "/it/for-hosts", "/pt/for-hosts"]) {
      expect(sitemap).toContain(`<loc>https://monkeytravel.app${address}</loc>`);
    }
    expect(sitemap).not.toContain("/guests/");
  });

  test("a link without its details still leads to the planner", async ({ page }) => {
    await page.goto("/guests/some-place?c=Lisbon");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link is missing its details");
    await expect(page.getByRole("link", { name: "Start a plan" })).toHaveAttribute("href", "/trips/new");
  });
});
