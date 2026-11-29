/**
 * Moving an activity between days — the two ways a traveller can do it:
 *
 *   1. the card's ⋯ → "Move to another day…" sheet (every device)
 *   2. dragging a card onto another day's header (pointer devices)
 *
 * Both must land the card in the other day, confirm with a toast that offers
 * Undo, undo cleanly, and survive a reload through the ambient auto-save.
 *
 * Isolation: every test creates its OWN throwaway trip for the e2e owner
 * (same shape as scripts/e2e-fixtures.mts, no collaborators — so it gets the
 * ambient editor that solo owners have) and deletes
 * it afterwards. Nothing on the shared fixture trip is touched, and the two
 * projects can run in parallel. Needs the owner's storage state
 * (npx tsx scripts/e2e-login.mts) and the fixture trip id (only to find the
 * owner's user id).
 *
 *   KEY_FLOWS_AUTH_STATE=.auth/owner.json KEY_FLOWS_TRIP_ID=<manifest tripId> \
 *   BASE_URL=http://localhost:3001 \
 *     npx playwright test tests/e2e/move-between-days.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { envVar } from "./env";
import { removeTrip } from "./remove-trip";

const SUPA_URL = envVar("NEXT_PUBLIC_SUPABASE_URL");
const SERVICE_KEY = envVar("SUPABASE_SERVICE_ROLE_KEY");
const FIXTURE_TRIP_ID = process.env.KEY_FLOWS_TRIP_ID;
const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;

function iso(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/** Three days, four activities, all ids prefixed `m-` so nothing collides with other specs. */
function planningItinerary() {
  return [
    {
      day_number: 1,
      date: iso(30),
      title: "Alfama and the river",
      activities: [
        { id: "m-d1a1", name: "Castelo de São Jorge", start_time: "10:00", duration_minutes: 90, type: "landmark", location: "Alfama", address: "Alfama, Lisboa", coordinates: { lat: 38.7139, lng: -9.1335 } },
        { id: "m-d1a2", name: "Time Out Market lunch", start_time: "13:00", duration_minutes: 90, type: "restaurant", location: "Cais do Sodré", address: "Av. 24 de Julho, Lisboa", coordinates: { lat: 38.707, lng: -9.1459 } },
      ],
    },
    {
      day_number: 2,
      date: iso(31),
      title: "Belém",
      activities: [
        { id: "m-d2a1", name: "Jerónimos Monastery", start_time: "09:30", duration_minutes: 90, type: "landmark", location: "Belém", address: "Praça do Império, Lisboa", coordinates: { lat: 38.6979, lng: -9.2065 } },
      ],
    },
    {
      day_number: 3,
      date: iso(32),
      title: "Sintra",
      activities: [
        { id: "m-d3a1", name: "Pena Palace", start_time: "10:00", duration_minutes: 150, type: "landmark", location: "Sintra", address: "Sintra", coordinates: { lat: 38.7876, lng: -9.3905 } },
      ],
    },
  ];
}

async function declineConsent(page: Page) {
  const btn = page.getByRole("button", { name: /essential only|solo essenziali|solo esenciales|apenas essenciais/i });
  try {
    await btn.waitFor({ state: "visible", timeout: 4000 });
    await btn.click();
  } catch {
    /* already decided */
  }
}

/**
 * A solo owner gets the editor ambiently; if a trip ever lands in the legacy
 * mode (collaborative), flip the "Edit Trip" toggle.
 */
async function ensureEditing(page: Page) {
  const actions = page.getByTestId("activity-actions").first();
  try {
    await actions.waitFor({ state: "visible", timeout: 15_000 });
    return;
  } catch {
    /* legacy mode */
  }
  await page.getByTitle(/edit trip/i).first().click();
  await actions.waitFor({ state: "visible", timeout: 10_000 });
}

/**
 * Solo trips auto-save (debounced PATCH); collaborative ones need the Save
 * button. Either way the PATCH must land before we reload.
 */
async function persist(page: Page, tripId: string) {
  const patch = page.waitForResponse(
    (r) => r.url().includes(`/api/trips/${tripId}`) && r.request().method() === "PATCH",
    { timeout: 20_000 },
  );
  const save = page.getByRole("button", { name: /^save( changes)?$/i }).first();
  if (await save.isVisible().catch(() => false)) await save.click();
  const res = await patch;
  expect(res.ok(), `PATCH /api/trips returned ${res.status()}`).toBeTruthy();
}

/** Waits until the page has stopped scrolling: it scrolls smoothly, to a focused handle too. */
async function atRest(page: Page) {
  await page.waitForFunction(
    () => new Promise<boolean>((done) => {
      const y = window.scrollY;
      setTimeout(() => done(window.scrollY === y), 300);
    }),
  );
}

/**
 * A person's pause after picking a stop up with the keyboard: dnd-kit starts listening for
 * keys a tick after the drag starts, and a key pressed within that tick is lost.
 */
const keyPause = (page: Page) => page.waitForTimeout(300);

const cardIn = (page: Page, dayNumber: number, activityId: string) =>
  page.getByTestId(`day-drop-list-${dayNumber}`).getByTestId(`activity-card-${activityId}`);

const dayOrder = (page: Page, dayNumber: number) =>
  page
    .getByTestId(`day-drop-list-${dayNumber}`)
    .locator('[data-testid^="activity-card-"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));

async function openTrip(page: Page, tripId: string) {
  // The share prompt (after 25s on an unshared trip) and the assistant's first
  // open are timed overlays; on a slow machine they land mid-test.
  await page.addInitScript((id) => {
    localStorage.setItem(`share_prompt_dismissed:${id}`, "1");
    localStorage.setItem("mt_ai_assistant_seen", String(Date.now()));
  }, tripId);
  await page.goto(`/en/trips/${tripId}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await declineConsent(page);
  await ensureEditing(page);
  await expect(cardIn(page, 1, "m-d1a1")).toBeVisible({ timeout: 30_000 });
}

test.describe("Move an activity between days", () => {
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
      title: "E2E move-between-days (safe to delete)",
      description: "Automated E2E fixture. Safe to delete.",
      start_date: iso(30),
      end_date: iso(32),
      status: "planning",
      visibility: "private",
      itinerary: planningItinerary(),
      trip_meta: { destination: "Lisbon", e2e_fixture: true },
    });
    if (error) throw error;
  });

  test.afterEach(async () => {
    await removeTrip(admin, tripId);
  });

  test("⋯ → Move to another day lands the card in its time slot, and Undo brings it back", async ({ page }) => {
    await openTrip(page, tripId);

    const card = cardIn(page, 1, "m-d1a2");
    await card.getByRole("button", { name: /more actions/i }).click();
    await page.getByRole("menuitem", { name: /move to another day/i }).click();

    const sheet = page.getByTestId("move-to-day-list");
    await sheet.waitFor({ state: "visible", timeout: 10_000 });
    await expect(page.getByTestId("move-to-day-1")).toBeDisabled(); // the day it's already on
    await page.getByTestId("move-to-day-3").click();

    // Landed on day 3 — after the 10:00 palace, because it's a 13:00 lunch.
    await expect(cardIn(page, 3, "m-d1a2")).toBeVisible({ timeout: 10_000 });
    await expect(cardIn(page, 1, "m-d1a2")).toHaveCount(0);
    expect(await dayOrder(page, 3)).toEqual(["activity-card-m-d3a1", "activity-card-m-d1a2"]);

    // Confirmed, with a way back — the toast's Undo.
    await expect(page.getByText(/moved to day 3/i)).toBeVisible();
    const undo = page.getByRole("button", { name: /^undo$/i }).last();
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(cardIn(page, 1, "m-d1a2")).toBeVisible({ timeout: 10_000 });
    await expect(cardIn(page, 3, "m-d1a2")).toHaveCount(0);
  });

  test("a move survives a reload", async ({ page }) => {
    await openTrip(page, tripId);

    await cardIn(page, 1, "m-d1a1").getByRole("button", { name: /more actions/i }).click();
    await page.getByRole("menuitem", { name: /move to another day/i }).click();
    await page.getByTestId("move-to-day-2").click();
    await expect(cardIn(page, 2, "m-d1a1")).toBeVisible({ timeout: 10_000 });
    await persist(page, tripId);

    await page.reload({ waitUntil: "domcontentloaded" });
    await declineConsent(page);
    await ensureEditing(page);
    await expect(cardIn(page, 2, "m-d1a1")).toBeVisible({ timeout: 30_000 });
    await expect(cardIn(page, 1, "m-d1a1")).toHaveCount(0);
  });

  test("dragging a card onto another day's header puts it at the start of that day", async ({ page, isMobile }) => {
    test.skip(isMobile, "pointer drag — on touch the sheet is the path");
    // A viewport taller than the whole page: nothing can scroll, so dnd-kit's
    // edge auto-scroll (bottom 20% of the viewport) can't slide the target
    // away from a resting pointer, and no coordinate goes stale.
    const viewport = { width: 1280, height: 6000 };
    await page.setViewportSize(viewport);
    await openTrip(page, tripId);
    await page.evaluate(() => window.scrollTo(0, 0));

    const handle = cardIn(page, 1, "m-d1a1").getByTestId("drag-handle");
    const header = page.getByTestId("day-drop-header-3");
    await handle.scrollIntoViewIfNeeded();
    const from = await handle.boundingBox();
    const to = await header.boundingBox();
    expect(from && to, "handle and target header must be on screen").toBeTruthy();
    expect(to!.y + to!.height, "day 3 header must be inside the viewport").toBeLessThan(viewport.height);
    expect(from!.y, "day 1 handle must be inside the viewport").toBeGreaterThanOrEqual(0);

    const startX = from!.x + from!.width / 2;
    const startY = from!.y + from!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 12, startY + 12, { steps: 4 }); // past the 5px activation distance
    // The plan reflows live while a card crosses days (the preview moves it),
    // so measure the destination header AFTER the drag is under way, then go.
    await page.mouse.move(to!.x + to!.width / 2, to!.y - 40, { steps: 15 });
    await page.waitForTimeout(150);
    const live = await header.boundingBox();
    expect(live, "day 3 header still on screen mid-drag").toBeTruthy();
    const endX = live!.x + live!.width / 2;
    const endY = live!.y + live!.height / 2;
    await page.mouse.move(endX, endY, { steps: 10 });
    // The header highlight is a one-frame state by design: as soon as the
    // pointer crosses it, the preview inserts the card at the top of Day 3
    // and the header slides up, leaving the pointer over the card itself.
    // The outcome after release is what matters.
    await page.waitForTimeout(250);
    await page.mouse.up();

    await expect(cardIn(page, 3, "m-d1a1")).toBeVisible({ timeout: 10_000 });
    expect((await dayOrder(page, 3))[0]).toBe("activity-card-m-d1a1");
    await expect(cardIn(page, 1, "m-d1a1")).toHaveCount(0);
    await expect(page.getByText(/moved to day 3/i)).toBeVisible();
  });

  test("a screen reader hears the stop's name and place as it is picked up and put back", async ({ page, isMobile }) => {
    test.skip(isMobile, "a keyboard on a computer");
    await openTrip(page, tripId);
    const handle = cardIn(page, 1, "m-d1a1").getByTestId("drag-handle");
    const describedBy = await handle.getAttribute("aria-describedby");
    expect(describedBy, "the handle points at its instructions").toBeTruthy();
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(/press space or enter, then use the arrow keys/i);

    const live = page.locator('[id^="DndLiveRegion"]');
    await handle.scrollIntoViewIfNeeded();
    await atRest(page);
    await handle.focus();
    await page.keyboard.press("Space");
    await expect(live).toContainText("Castelo de São Jorge: activity ");
    await keyPause(page);
    await page.keyboard.press("Escape");
    await expect(live).toHaveText("Move cancelled. Castelo de São Jorge is back as activity 1 of 2 on Day 1.");
    expect(await dayOrder(page, 1)).toEqual(["activity-card-m-d1a1", "activity-card-m-d1a2"]);
  });

  test("a stop picked up with the keyboard stays on its day until the keys move it", async ({ page, isMobile }) => {
    test.skip(isMobile, "a keyboard on a computer");
    await openTrip(page, tripId);
    const live = page.locator('[id^="DndLiveRegion"]');
    // Picked up at once, while the page may still be scrolling to the handle.
    await cardIn(page, 1, "m-d1a1").getByTestId("drag-handle").focus();
    await page.keyboard.press("Space");
    await expect(live).toContainText("Castelo de São Jorge: activity ");
    await page.waitForTimeout(1500);
    await expect(live).toContainText("on Day 1.");
    expect(await dayOrder(page, 1)).toEqual(["activity-card-m-d1a1", "activity-card-m-d1a2"]);
    expect(await dayOrder(page, 3)).toEqual(["activity-card-m-d3a1"]);
    await page.keyboard.press("Escape");
    await expect(live).toHaveText("Move cancelled. Castelo de São Jorge is back as activity 1 of 2 on Day 1.");
  });

  test("the arrow keys take a stop to the next day, and space drops it there", async ({ page, isMobile }) => {
    test.skip(isMobile, "a keyboard on a computer");
    await openTrip(page, tripId);
    const handle = cardIn(page, 1, "m-d1a2").getByTestId("drag-handle");
    const live = page.locator('[id^="DndLiveRegion"]');
    await handle.scrollIntoViewIfNeeded();
    await atRest(page);
    await handle.focus();
    await page.keyboard.press("Space");
    await expect(live).toContainText("Time Out Market lunch: activity 2 of 2 on Day 1.");
    await keyPause(page);
    await page.keyboard.press("ArrowDown");
    await expect(live).toContainText("on Day 2.");
    await page.keyboard.press("Space");
    await persist(page, tripId);
    await expect(live).toContainText("Dropped Time Out Market lunch: activity ");
    await expect(cardIn(page, 2, "m-d1a2")).toBeVisible();
    await expect(cardIn(page, 1, "m-d1a2")).toHaveCount(0);
  });

  // The day slider shows one day; the editors still act on that day.
  test.describe("with one day selected in the day slider", () => {
    test("Add activity adds to that day", async ({ page }) => {
      await openTrip(page, tripId);
      await page.locator('button[data-day="3"]').click();
      await expect(page.getByTestId("day-drop-list-1")).toHaveCount(0);

      await page.getByRole("button", { name: /^add activity$/i }).click();
      await expect(page.getByText(/add activity - day 3/i)).toBeVisible();
      // The custom form: the search box would query Google Places.
      await page.getByRole("button", { name: /add custom activity/i }).click();
      const form = page.locator("form").filter({ hasText: /activity name/i });
      await form.locator("input[type='text']").first().fill("Sunset at Cabo da Roca");
      await form.getByRole("button", { name: /^add activity$/i }).click();

      await expect(page.getByTestId("day-drop-list-3").getByText("Sunset at Cabo da Roca")).toBeVisible({ timeout: 10_000 });
      await page.getByRole("button", { name: /^all$/i }).click();
      expect(await dayOrder(page, 1)).toEqual(["activity-card-m-d1a1", "activity-card-m-d1a2"]);
    });

    test("the move sheet marks that day as the current one", async ({ page }) => {
      await openTrip(page, tripId);
      await page.locator('button[data-day="2"]').click();

      await cardIn(page, 2, "m-d2a1").getByRole("button", { name: /more actions/i }).click();
      await page.getByRole("menuitem", { name: /move to another day/i }).click();
      await page.getByTestId("move-to-day-list").waitFor({ state: "visible", timeout: 10_000 });
      await expect(page.getByTestId("move-to-day-2")).toBeDisabled();
      await expect(page.getByTestId("move-to-day-1")).toBeEnabled();
    });
  });
});
