/**
 * How the owner gets around, on a real page with a real row: a day in a city visitors get around by public
 * transport draws a hop of a few kilometres by public transport; the owner turns it to a car, the hop becomes a
 * drive, the legs' cache is written with the car, and the next open keeps it. Someone else on the trip sees the
 * owner's legs and no switch. Sets the fixture trip's days with the service role, and restores them.
 *
 *   KEY_FLOWS_AUTH_STATE=.auth/owner.json KEY_FLOWS_MATE_STATE=.auth/mate.json KEY_FLOWS_TRIP_ID=<manifest tripId> \
 *     npx playwright test tests/e2e/getting-around.spec.ts --project=chromium
 */
import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { PLACES_TO_EAT_CHECKED_AT } from "@/lib/places/kept-trip";
import { envVar } from "./env";

const SUPA_URL = envVar("NEXT_PUBLIC_SUPABASE_URL");
const SERVICE_KEY = envVar("SUPABASE_SERVICE_ROLE_KEY");
const TRIP_ID = process.env.KEY_FLOWS_TRIP_ID;
const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;
const MATE_STATE = process.env.KEY_FLOWS_MATE_STATE;

function inDays(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** Two stops about 3 km apart across Paris: more than a walk, a short ride. */
function parisDay(date: string) {
  return {
    day_number: 1,
    date,
    theme: "Across Paris",
    activities: [
      {
        id: "e2e-getaround-1",
        name: "Louvre Museum",
        type: "attraction",
        description: "Fixture stop.",
        location: "Paris",
        start_time: "10:00",
        duration_minutes: 120,
        coordinates: { lat: 48.8606, lng: 2.3376 },
      },
      {
        id: "e2e-getaround-2",
        name: "Sacré-Cœur",
        type: "attraction",
        description: "Fixture stop.",
        location: "Paris",
        start_time: "14:00",
        duration_minutes: 90,
        coordinates: { lat: 48.8867, lng: 2.3431 },
      },
    ],
  };
}

/** The owner's page writing the legs' cache, for the legs drawn one way (the hash ends with the days by public transport). */
const legsCached = (page: Page, hash: RegExp) =>
  page.waitForResponse(
    (r) => {
      if (!r.url().endsWith(`/api/trips/${TRIP_ID}/travel-cache`) || r.request().method() !== "POST") return false;
      const body = r.request().postDataJSON() as { travel_distances_hash?: string } | null;
      return hash.test(String(body?.travel_distances_hash ?? ""));
    },
    { timeout: 30_000 }
  );

test.describe("getting around on a saved trip", () => {
  test.skip(!SUPA_URL || !SERVICE_KEY || !TRIP_ID || !AUTH_STATE, "set SUPABASE_SERVICE_ROLE_KEY, KEY_FLOWS_TRIP_ID and KEY_FLOWS_AUTH_STATE");
  test.use({ storageState: AUTH_STATE });
  test.describe.configure({ timeout: 120_000 });

  test("the owner turns public transport into a car, and the next open keeps it", async ({ page, browser }) => {
    const admin = createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } });
    const { data: original, error } = await admin
      .from("trips")
      .select("start_date, end_date, itinerary, trip_meta")
      .eq("id", TRIP_ID!)
      .single();
    expect(error, error?.message).toBeNull();

    const meta: Record<string, unknown> = {
      ...((original!.trip_meta as Record<string, unknown>) ?? {}),
      destination: "Paris, France",
      // Neither the places check nor the photo pass runs during the test.
      [PLACES_TO_EAT_CHECKED_AT]: new Date().toISOString(),
      photos_enriched_at: new Date().toISOString(),
    };
    delete meta.getting_around;
    delete meta.travel_distances;
    delete meta.travel_distances_hash;
    const readMeta = async () => {
      const { data, error: readErr } = await admin.from("trips").select("trip_meta").eq("id", TRIP_ID!).single();
      expect(readErr, readErr?.message).toBeNull();
      return (data!.trip_meta ?? {}) as Record<string, unknown>;
    };

    const group = page.getByRole("group", { name: "Getting around" });
    const leg = page.locator("[data-leg-mode]").first();

    try {
      const { error: upErr } = await admin
        .from("trips")
        .update({ start_date: inDays(10), end_date: inDays(10), itinerary: [parisDay(inDays(10))], trip_meta: meta })
        .eq("id", TRIP_ID!);
      expect(upErr, upErr?.message).toBeNull();

      // No choice saved: the page's own for Paris, by public transport.
      const firstCache = legsCached(page, /\|transit:1$/);
      await page.goto(`/trips/${TRIP_ID}`, { waitUntil: "domcontentloaded" });
      await expect(group.getByRole("button", { name: "Public transport" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
      await expect(leg).toHaveAttribute("data-leg-mode", "TRANSIT");
      await firstCache;

      // The owner has a car.
      const carCache = legsCached(page, /\|transit:$/);
      await group.getByRole("button", { name: "Car" }).click();
      await expect(group.getByRole("button", { name: "Car" })).toHaveAttribute("aria-pressed", "true");
      await expect(group.getByRole("button", { name: "Public transport" })).toHaveAttribute("aria-pressed", "false");
      await expect(leg).toHaveAttribute("data-leg-mode", "DRIVING");
      await carCache;
      const saved = await readMeta();
      expect(saved.getting_around).toBe("car");
      // The legs' cache was written after the choice, with the car's legs.
      expect(String(saved.travel_distances_hash)).toMatch(/\|transit:$/);

      // The next open keeps the car.
      await page.goto(`/trips/${TRIP_ID}`, { waitUntil: "domcontentloaded" });
      await expect(group.getByRole("button", { name: "Car" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
      await expect(leg).toHaveAttribute("data-leg-mode", "DRIVING");

      // Someone else on the trip sees the owner's legs, and no switch.
      if (MATE_STATE) {
        const mate = await browser.newContext({ storageState: MATE_STATE });
        try {
          const matePage = await mate.newPage();
          await matePage.goto(`/trips/${TRIP_ID}`, { waitUntil: "domcontentloaded" });
          await expect(matePage.locator("[data-leg-mode]").first()).toHaveAttribute("data-leg-mode", "DRIVING", { timeout: 30_000 });
          await expect(matePage.getByRole("group", { name: "Getting around" })).toHaveCount(0);
        } finally {
          await mate.close();
        }
      }
    } finally {
      await admin
        .from("trips")
        .update({ start_date: original!.start_date, end_date: original!.end_date, itinerary: original!.itinerary, trip_meta: original!.trip_meta })
        .eq("id", TRIP_ID!);
    }
  });
});
