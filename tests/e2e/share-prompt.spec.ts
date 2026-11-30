import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { acceptEssentialOnly } from "./consent-banner";
import { envVar } from "./env";
import { removeTrip } from "./remove-trip";

/**
 * Share prompt on trip detail — the live half of spec C1.
 *
 * Context
 * -------
 * Commit 0fea966 moved the share ask off the save moment and onto
 * /trips/[id], behind an engagement gate (owner + no share link yet +
 * scrolled past 600px or 25s dwell + not previously dismissed).
 *
 * components/trip/SharePromptOnTrip.vitest.tsx already pins that gate at the
 * unit level, with mutation coverage. What it CANNOT prove is that the
 * component is actually mounted on the real page, reached by real data, and
 * rendered above the fold of a real trip. That is what this spec is for —
 * the gap between "the logic is right" and "the thing appears".
 *
 * Every test gets a trip of its own, owned by the fixture owner and never
 * shared, and removed afterwards. Needs that owner's session and service
 * credentials:
 *   KEY_FLOWS_AUTH_STATE=.auth/owner.json KEY_FLOWS_TRIP_ID=<manifest tripId> \
 *     npx playwright test tests/e2e/share-prompt.spec.ts --project=chromium
 */

const SUPA_URL = envVar("NEXT_PUBLIC_SUPABASE_URL");
const SERVICE_KEY = envVar("SUPABASE_SERVICE_ROLE_KEY");
const FIXTURE_TRIP_ID = process.env.KEY_FLOWS_TRIP_ID;
const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;

/** Engagement threshold from SharePromptOnTrip (SCROLL_PX = 600). */
const SCROLL_PX = 900; // comfortably past it

function iso(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** Three full days: a page long enough to scroll past the threshold. */
function itinerary(firstDay: number) {
  return [1, 2, 3].map((day) => ({
    day_number: day,
    date: iso(firstDay + day - 1),
    title: `Day ${day}`,
    activities: ["09:30", "12:30", "15:00", "19:30"].map((start, slot) => ({
      id: `sp-d${day}a${slot + 1}`,
      name: `Stop ${slot + 1} of day ${day}`,
      start_time: start,
      duration_minutes: 90,
      type: slot === 1 || slot === 3 ? "restaurant" : "landmark",
      location: "Old town",
      description: "Automated E2E fixture.",
    })),
  }));
}

async function openTrip(page: Page, tripId: string) {
  // The assistant opens by itself on a first visit, and the prompt then waits for the next one.
  await page.addInitScript(() => localStorage.setItem("mt_ai_assistant_seen", String(Date.now())));
  await page.goto(`/en/trips/${tripId}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await acceptEssentialOnly(page);
}

/** Scrolls into the plan, past the prompt's threshold. */
async function scrollIntoThePlan(page: Page) {
  await page.evaluate((y) => window.scrollTo(0, y), SCROLL_PX);
  await expect.poll(() => page.evaluate(() => window.scrollY), "the page is too short to scroll into").toBeGreaterThan(600);
}

test.describe("share prompt on trip detail", () => {
  test.skip(
    !SUPA_URL || !SERVICE_KEY || !FIXTURE_TRIP_ID || !AUTH_STATE,
    "set SUPABASE_SERVICE_ROLE_KEY, KEY_FLOWS_TRIP_ID and KEY_FLOWS_AUTH_STATE",
  );
  test.use({ storageState: AUTH_STATE });
  test.describe.configure({ timeout: 150_000 });

  let admin: SupabaseClient;
  let ownerId: string;
  let tripId: string;

  test.beforeAll(async () => {
    admin = createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } });
    const { data, error } = await admin.from("trips").select("user_id").eq("id", FIXTURE_TRIP_ID!).single();
    if (error) throw error;
    ownerId = data.user_id as string;
  });

  test.beforeEach(async () => {
    tripId = randomUUID();
    const { error } = await admin.from("trips").insert({
      id: tripId,
      user_id: ownerId,
      title: "E2E share prompt (safe to delete)",
      description: "Automated E2E fixture. Safe to delete.",
      start_date: iso(60),
      end_date: iso(62),
      status: "planning",
      visibility: "private",
      itinerary: itinerary(60),
      trip_meta: { destination: "Porto", e2e_fixture: true },
    });
    if (error) throw error;
  });

  test.afterEach(async () => {
    await removeTrip(admin, tripId);
  });

  test("does not fire on load, fires after the user scrolls in", async ({
    page,
  }) => {
    const prompt = page.locator('[aria-labelledby="share-after-save-title"]');
    // The page asks whether the trip has a link: until it knows, no prompt says nothing.
    const shareStatus = page.waitForResponse(
      (r) => r.url().endsWith(`/api/trips/${tripId}/share`) && r.request().method() === "GET",
      { timeout: 120_000 },
    );
    await openTrip(page, tripId);
    expect((await shareStatus).ok(), "the page could not read the trip's share status").toBe(true);

    // C1's entire point: the ask must not land before the user has read
    // anything. If this assertion ever fails, the prompt has regressed back
    // to asking at the moment of saving, which most people skip.
    await expect(page.locator("#trip-day-1")).toBeVisible({ timeout: 60_000 });
    // Long enough for the prompt's own code to load, far short of its dwell time.
    await page.waitForTimeout(3_000);
    await expect(prompt).toHaveCount(0);

    await scrollIntoThePlan(page);

    // The modal is dynamically imported, so allow for the chunk fetch.
    await expect(prompt).toBeVisible({ timeout: 15_000 });
  });

  test("dismissal persists for that trip across a reload", async ({
    page,
  }) => {
    const prompt = page.locator('[aria-labelledby="share-after-save-title"]');
    await openTrip(page, tripId);
    await scrollIntoThePlan(page);
    await expect(prompt).toBeVisible({ timeout: 15_000 });

    // The X: it closes the prompt and shares nothing.
    await prompt.getByRole("button", { name: "Close modal" }).click();
    await expect(prompt).toHaveCount(0);

    // Saying no once must not mean being asked again tomorrow.
    await openTrip(page, tripId);
    await scrollIntoThePlan(page);
    await page.waitForTimeout(2_000);
    await expect(prompt).toHaveCount(0);
  });
});
