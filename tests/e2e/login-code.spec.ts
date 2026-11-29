import { test, expect } from "@playwright/test";
import { acceptEssentialOnly } from "./consent-banner";

/**
 * Signing in with an emailed code, as far as a browser goes without an inbox: the code step, and a code pasted the
 * way people paste it. The auth server is answered here, so no email is sent and no account is touched.
 */
test.describe("sign in with an emailed code", () => {
  test("a code pasted with words around it keeps its six digits", async ({ page }) => {
    const asked: Array<Record<string, unknown>> = [];
    await page.route("**/auth/v1/**", async (route) => {
      const request = route.request();
      if (request.url().includes("/auth/v1/otp")) asked.push(request.postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });

    await page.goto("/auth/login");
    await acceptEssentialOnly(page);
    await page.locator("#email").fill("code-check@example.com");
    await page.getByRole("button", { name: "Email me a code" }).click();

    const code = page.getByLabel("Your 6-digit code");
    await expect(code).toBeVisible();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ email: "code-check@example.com", create_user: false });
    // The password steps aside for the code.
    await expect(page.locator("#password")).toHaveCount(0);

    // A field that cuts what is pasted at six characters loses the digits behind the words. Only a browser shows
    // it: a unit test sets the value past any limit.
    await code.fill("Your code: 123 456");
    await expect(code).toHaveValue("123456");
    await expect(page.getByRole("button", { name: "Verify", exact: true })).toBeEnabled();
  });
});
