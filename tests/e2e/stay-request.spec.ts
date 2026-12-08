import { test, expect, type Page } from "@playwright/test";
import { acceptEssentialOnly } from "./consent-banner";
import { stubGeneration } from "./generation-stub";
import { isolate } from "./wizard-draft";

/**
 * Where the traveller is staying reaches the plan: a stay picked from the
 * suggestions near the destination sends its words and its place, typed words
 * go on their own. The suggestions and the generation are answered by the
 * test, so neither Photon nor a model is called.
 */

async function pickPopular(page: Page) {
  await page.goto("/trips/new");
  await acceptEssentialOnly(page);
  const pick = page.getByRole("group", { name: "Popular right now" }).getByRole("button").first();
  await pick.click();
}

async function generate(page: Page, onStep2?: () => Promise<void>) {
  // As in daylight-request.spec.ts: the footer's button, pressed until step 2 shows.
  const travelStyle = page.getByRole("heading", { name: "Set your travel style" });
  await expect(async () => {
    if (await travelStyle.isVisible()) return;
    await page.getByTestId("wizard-continue").click({ timeout: 3_000 });
    await expect(travelStyle).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await onStep2?.();
  const foodie = page.getByText("Foodie Journey", { exact: true }).filter({ visible: true }).first();
  const generateButton = page.getByRole("button", { name: "Generate Itinerary" });
  await expect(async () => {
    if (await generateButton.isDisabled()) await foodie.click();
    await expect(generateButton).toBeEnabled({ timeout: 1_500 });
  }).toPass({ timeout: 15_000 });
  await generateButton.click();
}

test.describe("where they're staying, for the plan", () => {
  test("a stay picked near the destination goes with the plan, its place too", async ({ page }) => {
    await isolate(page);
    const { streamed } = await stubGeneration(page);
    const searched: Array<{ input: string; near: { latitude: number; longitude: number } }> = [];
    // Whichever city "Popular right now" offers first, the hotel is a short walk from its centre.
    const nearby = ({ latitude, longitude }: { latitude: number; longitude: number }) => ({ lat: latitude + 0.01, lng: longitude + 0.01 });
    await page.route("**/api/places/stay-search", async (route) => {
      const asked = route.request().postDataJSON();
      searched.push(asked);
      await route.fulfill({
        json: { places: [{ name: "Riverside Hotel", detail: "Main Street 27", ...nearby(asked.near) }] },
      });
    });
    await pickPopular(page);

    await page.getByRole("button", { name: "+ Add where you’re staying" }).click();
    const stayBox = page.getByRole("combobox", { name: "Where are you staying?" });
    await stayBox.fill("riverside");
    await page.getByRole("option", { name: /Riverside Hotel/ }).click();
    await expect(stayBox).toHaveValue("Riverside Hotel");
    expect(typeof searched[0]?.near.latitude).toBe("number");
    const { lat, lng } = nearby(searched[0].near);

    await generate(page);
    await expect.poll(() => streamed.length).toBe(1);
    expect(streamed[0]).toMatchObject({ stay: "Riverside Hotel", stayCoords: { latitude: lat, longitude: lng } });
  });

  test("typed words go on their own, with no place", async ({ page }) => {
    await isolate(page);
    const { streamed } = await stubGeneration(page);
    await page.route("**/api/places/stay-search", (route) => route.fulfill({ json: { places: [] } }));
    await pickPopular(page);

    await page.getByRole("button", { name: "+ Add where you’re staying" }).click();
    const stayBox = page.getByRole("combobox", { name: "Where are you staying?" });
    await stayBox.fill("an apartment near the Rossio");
    await stayBox.press("Tab");

    await generate(page);
    await expect.poll(() => streamed.length).toBe(1);
    expect(streamed[0].stay).toBe("an apartment near the Rossio");
    expect(streamed[0]).not.toHaveProperty("stayCoords");
  });

  test("a stay a link carries is in the box, unsearched, and goes with the plan as words", async ({ page }) => {
    await isolate(page);
    const { streamed } = await stubGeneration(page);
    let searches = 0;
    await page.route("**/api/places/stay-search", (route) => {
      searches += 1;
      return route.fulfill({ json: { places: [{ name: "Somewhere Else", detail: "Another street", lat: 38.71, lng: -9.13 }] } });
    });
    const stayBox = page.getByRole("combobox", { name: "Where are you staying?" });

    // The stay alone is enough for the link to be read.
    await page.goto("/trips/new?destination=lisbon&stay=Casa%20Lucia%2C%20Alfama&from=host");
    await acceptEssentialOnly(page);
    await expect(stayBox).toHaveValue("Casa Lucia, Alfama");

    // A place the planner knows, so there is somewhere to search near: nobody typed the stay, so nothing is searched.
    await page.goto("/trips/new?destination=lisbon&days=3&stay=Casa%20Lucia%2C%20Alfama&from=host");
    await expect(page.locator("input[role='combobox']").first()).toHaveValue("Lisbon");
    await expect(stayBox).toHaveValue("Casa Lucia, Alfama");

    await generate(page);
    await expect.poll(() => streamed.length).toBe(1);
    expect(streamed[0].stay).toBe("Casa Lucia, Alfama");
    expect(streamed[0]).not.toHaveProperty("stayCoords");
    expect(searches).toBe(0);
  });
});

test.describe("when they arrive and leave, for the plan", () => {
  test("the first and last day's answers on step 2 go with the plan", async ({ page }) => {
    await isolate(page);
    const { streamed } = await stubGeneration(page);
    await pickPopular(page);
    await generate(page, async () => {
      const arriving = page.getByRole("combobox", { name: "Arriving" });
      const leaving = page.getByRole("combobox", { name: "Leaving" });
      await expect(arriving).toHaveValue("");
      await arriving.selectOption({ label: "In the evening" });
      await leaving.selectOption({ label: "In the morning" });
    });
    await expect.poll(() => streamed.length).toBe(1);
    expect(streamed[0]).toMatchObject({ arrival: "evening", departure: "morning" });
  });
});
