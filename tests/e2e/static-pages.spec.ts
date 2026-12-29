import { test, expect } from "@playwright/test";

/**
 * Static pages: /contact, /privacy, /terms.
 *
 * Checks that:
 *  - /contact renders with the Navbar and Footer;
 *  - /privacy and /terms titles leave the brand to the root template
 *    "%s | MonkeyTravel", so it never shows twice ("X - MonkeyTravel |
 *    MonkeyTravel"), and each language's page is its own canonical.
 */

test.describe("static pages — chrome + metadata @prod", () => {
  const CONTACT_PATHS = ["/contact", "/it/contact", "/es/contact"] as const;

  for (const path of CONTACT_PATHS) {
    test(`${path} has Navbar + Footer (not orphaned)`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      // Navbar lives at <nav> within <header>; Footer is <footer>. Both
      // must exist so the user has back-to-home links.
      await expect(page.locator("nav").first()).toBeVisible();
      await expect(page.locator("footer")).toBeVisible();
    });
  }

  test("/privacy title is 'Privacy Policy | MonkeyTravel' (no double brand)", async ({
    page,
  }) => {
    await page.goto("/privacy");
    await expect(page).toHaveTitle("Privacy Policy | MonkeyTravel");
  });

  test("/terms title is 'Terms of Service | MonkeyTravel' (no double brand)", async ({
    page,
  }) => {
    await page.goto("/terms");
    await expect(page).toHaveTitle("Terms of Service | MonkeyTravel");
  });

  // The legal text is translated, and each translation says the English applies.
  const LEGAL_PAGES = [
    ["/it/privacy", "Informativa sulla Privacy", "vale la versione inglese"],
    ["/it/terms", "Termini di Servizio", "vale la versione inglese"],
    ["/es/privacy", "Política de Privacidad", "se aplica la versión en inglés"],
  ] as const;

  for (const [path, title, note] of LEGAL_PAGES) {
    test(`${path} is translated, says the English applies, and is its own canonical`, async ({ page }) => {
      await page.goto(path);
      const canonical = await page
        .locator("link[rel='canonical']")
        .getAttribute("href");
      expect(canonical).toBe(`https://monkeytravel.app${path}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.getByText(note)).toBeVisible();
    });
  }
});
