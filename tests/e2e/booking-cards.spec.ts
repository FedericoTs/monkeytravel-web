/**
 * The booking cards on a saved trip and on the page its share link opens, against the real pages, routes and
 * database. The owner opens them from the trip's "Book your trip" chip: the flight to the first city and home from
 * the last, each with the airports near its city's stops, each city's nights, and the train between them, for the
 * people the trip is for. The page a share link opens shows them after the days, with no party filled in. A button
 * opens /api/go, which counts the search (funnel_events booking_link_opened, from a tagged probe session outside
 * production) and forwards to the partner's search for those days.
 *
 * Every test gets a trip of its own, removed afterwards. Needs the fixture owner's session and service credentials:
 *   KEY_FLOWS_AUTH_STATE=.auth/owner.json KEY_FLOWS_TRIP_ID=<manifest tripId> \
 *     npx playwright test tests/e2e/booking-cards.spec.ts --project=chromium
 */
import { test, expect, request as pwRequest, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { PLACES_TO_EAT_CHECKED_AT } from "@/lib/places/kept-trip";
import { envVar } from "./env";
import { removeTrip } from "./remove-trip";

const SUPA_URL = envVar("NEXT_PUBLIC_SUPABASE_URL");
const SERVICE_KEY = envVar("SUPABASE_SERVICE_ROLE_KEY");
const FIXTURE_TRIP_ID = process.env.KEY_FLOWS_TRIP_ID;
const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;

/** A person's browser: the route counts no crawler, and a headless browser reads as one. */
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function iso(offsetDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const stop = (id: string, name: string, location: string, start_time: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type: "landmark",
  description: "Fixture stop.",
  location,
  start_time,
  duration_minutes: 90,
  ...extra,
});

/** A stop's pin, as the planner stores it. */
const pin = (lat: number, lng: number) => ({ coordinates: { lat, lng } });

/** Two nights in Lisbon, the train to Porto on the third day, a night in Porto, each stop pinned where it is. */
function route() {
  return [
    { day_number: 1, date: iso(30), city: "Lisbon", theme: "Belém", activities: [stop("bc-1", "Belém Tower", "Lisbon", "10:00", pin(38.6916, -9.216))] },
    { day_number: 2, date: iso(31), city: "Lisbon", theme: "Alfama", activities: [stop("bc-2", "Alfama walk", "Lisbon", "10:00", pin(38.7114, -9.13))] },
    {
      day_number: 3,
      date: iso(32),
      city: "Porto",
      theme: "On to Porto",
      activities: [
        stop("bc-3", "Train to Porto", "Lisbon", "09:00", { type: "transport", transport_mode: "train", duration_minutes: 180 }),
        stop("bc-4", "Ribeira walk", "Porto", "14:00", pin(41.1406, -8.611)),
      ],
    },
    { day_number: 4, date: iso(33), city: "Porto", theme: "Books", activities: [stop("bc-5", "Livraria Lello", "Porto", "10:00", pin(41.1469, -8.615))] },
  ];
}

async function openTrip(page: Page, tripId: string) {
  // The share prompt and the assistant's first open are timed overlays.
  await page.addInitScript((id) => {
    localStorage.setItem(`share_prompt_dismissed:${id}`, "1");
    localStorage.setItem("mt_ai_assistant_seen", String(Date.now()));
  }, tripId);
  await page.goto(`/en/trips/${tripId}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await essentialOnly(page);
}

async function essentialOnly(page: Page) {
  const button = page.getByRole("button", { name: /essential only/i });
  await button
    .waitFor({ state: "visible", timeout: 4_000 })
    .then(() => button.click())
    .catch(() => {});
}

test.describe("the booking cards", () => {
  test.skip(
    !SUPA_URL || !SERVICE_KEY || !FIXTURE_TRIP_ID || !AUTH_STATE,
    "set SUPABASE_SERVICE_ROLE_KEY, KEY_FLOWS_TRIP_ID and KEY_FLOWS_AUTH_STATE",
  );
  test.use({ storageState: AUTH_STATE });
  test.describe.configure({ timeout: 150_000 });

  let admin: SupabaseClient;
  let ownerId: string;
  let tripId: string;
  let probe: string;

  test.beforeAll(async () => {
    admin = createClient(SUPA_URL, SERVICE_KEY, { auth: { persistSession: false } });
    const { data, error } = await admin.from("trips").select("user_id").eq("id", FIXTURE_TRIP_ID!).single();
    if (error) throw error;
    ownerId = data.user_id as string;
  });

  test.beforeEach(async () => {
    tripId = randomUUID();
    probe = `e2eprobe-booking-cards-${randomUUID()}`;
    const { error } = await admin.from("trips").insert({
      id: tripId,
      user_id: ownerId,
      title: "E2E booking cards (safe to delete)",
      description: "Automated E2E fixture. Safe to delete.",
      start_date: iso(30),
      end_date: iso(33),
      status: "planning",
      visibility: "private",
      itinerary: route(),
      trip_meta: {
        destination: "Lisbon",
        trip_intent: "couple",
        e2e_fixture: true,
        // Neither the places check nor the photo pass runs during the test.
        [PLACES_TO_EAT_CHECKED_AT]: new Date().toISOString(),
        photos_enriched_at: new Date().toISOString(),
      },
    });
    if (error) throw error;
  });

  test.afterEach(async () => {
    await admin.from("funnel_events").delete().eq("session_id", probe);
    await removeTrip(admin, tripId);
  });

  test("the owner opens them from the trip's chip, and a search is counted against the trip", async ({ page, baseURL }) => {
    await openTrip(page, tripId);
    const chip = page.getByTestId("trip-strip-travel");
    await expect(chip).toHaveText(/Book your trip/, { timeout: 60_000 });
    await chip.click();

    const cards = page.getByRole("region", { name: "Book Your Travel" });
    await expect(cards).toBeVisible();
    const flightThere = cards.getByRole("link", { name: "Search flights to Lisbon on Google Flights, in a new tab" });
    await expect(flightThere).toBeVisible();
    await expect(cards.getByRole("link", { name: "Search flights home from Porto on Google Flights, in a new tab" })).toBeVisible();
    // The airports near each end's stops, found on the server: Lisbon's under the flight there, Porto's under the flight home.
    const airports = cards.getByRole("list", { name: "Airports near your stops" });
    await expect(airports).toHaveCount(2);
    await expect(airports.nth(0)).toContainText("LIS");
    await expect(airports.nth(1)).toContainText("OPO");
    // Each is a search of its own through the counting route: to Lisbon's airport, and home from Porto's.
    const toLis = airports.nth(0).getByRole("link", { name: /\(LIS\) on Google Flights, in a new tab$/ });
    expect(Object.fromEntries(new URL((await toLis.getAttribute("href")) ?? "", baseURL).searchParams)).toMatchObject({
      p: "google_flights",
      place: "Lisbon",
      code: "LIS",
      start: iso(30),
      on: "trip",
      trip: tripId,
    });
    const homeFromOpo = airports.nth(1).getByRole("link", { name: /^Search flights home from .*\(OPO\) on Google Flights/ });
    expect(Object.fromEntries(new URL((await homeFromOpo.getAttribute("href")) ?? "", baseURL).searchParams)).toMatchObject({
      p: "google_flights",
      place: "Porto",
      from: "1",
      code: "OPO",
      start: iso(33),
    });
    await expect(cards.getByText("2 nights")).toBeVisible();
    await expect(cards.getByText("1 night", { exact: true })).toBeVisible();
    await expect(cards.getByText("Train, about 3 h")).toBeVisible();
    await expect(cards.getByRole("link", { name: "Trains and buses from Lisbon to Porto on Google Maps, in a new tab" })).toBeVisible();
    // The couple the trip is for.
    await expect(cards.getByText("2 adults").first()).toBeVisible();

    const stay = cards.getByRole("link", { name: "Search stays in Lisbon on Booking.com, in a new tab" });
    const href = (await stay.getAttribute("href")) ?? "";
    const query = new URL(href, baseURL).searchParams;
    expect(new URL(href, baseURL).pathname).toBe("/api/go");
    expect(Object.fromEntries(query)).toMatchObject({
      p: "booking",
      place: "Lisbon",
      start: iso(30),
      end: iso(32),
      adults: "2",
      on: "trip",
      trip: tripId,
    });

    // The click as a person's browser sends it, from a probe session: counted, then on to Booking.com's search.
    const go = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { "user-agent": BROWSER_UA, "sec-fetch-mode": "navigate" } });
    try {
      const res = await go.get(href, { maxRedirects: 0, headers: { cookie: `mt_session_id=${probe}` } });
      expect(res.status()).toBe(302);
      const to = new URL(res.headers()["location"] ?? "");
      expect(`${to.origin}${to.pathname}`).toBe("https://www.booking.com/searchresults.html");
      expect(Object.fromEntries(to.searchParams)).toMatchObject({ ss: "Lisbon", checkin: iso(30), checkout: iso(32), group_adults: "2" });
    } finally {
      await go.dispose();
    }

    await expect
      .poll(
        async () => {
          const { data } = await admin.from("funnel_events").select("event_type, trip_id, metadata").eq("session_id", probe);
          return data ?? [];
        },
        { timeout: 15_000, message: "the search was not counted" },
      )
      .toEqual([
        {
          event_type: "booking_link_opened",
          trip_id: tripId,
          metadata: { partner: "booking", kind: "stay", place: "Lisbon", surface: "trip", navigate: true },
        },
      ]);
  });

  test("the page a share link opens shows them after the days, with no party filled in", async ({ page, browser, baseURL }) => {
    const minted = await page.request.post(`/api/trips/${tripId}/share`);
    expect(minted.status(), "share mint failed").toBe(200);
    const body = await minted.json();
    const token = (body.data ?? body).shareToken as string;
    expect(token, "no shareToken returned").toBeTruthy();

    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    try {
      const shared = await guest.newPage();
      await shared.goto(`/en/shared/${token}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
      await essentialOnly(shared);

      const cards = shared.getByRole("region", { name: "Book Your Travel" });
      await expect(cards).toBeVisible({ timeout: 60_000 });
      const lastStop = shared.getByText("Livraria Lello").first();
      await expect(lastStop).toBeVisible();
      const below = (await cards.boundingBox())!.y > (await lastStop.boundingBox())!.y;
      expect(below, "the cards come after the days").toBe(true);

      // The airports near each end's stops, found on the server: Lisbon's under the flight there, Porto's under the flight home.
      const airports = cards.getByRole("list", { name: "Airports near your stops" });
      await expect(airports).toHaveCount(2);
      await expect(airports.nth(0)).toContainText("LIS");
      await expect(airports.nth(1)).toContainText("OPO");

      // Each person on the link books for themselves.
      await expect(cards.getByText(/\d+ adults?/)).toHaveCount(0);
      const stay = cards.getByRole("link", { name: "Search stays in Porto on Booking.com, in a new tab" });
      const query = Object.fromEntries(new URL((await stay.getAttribute("href")) ?? "", baseURL).searchParams);
      expect(query).toMatchObject({ p: "booking", place: "Porto", start: iso(32), end: iso(33), on: "shared", trip: tripId });
      expect(query).not.toHaveProperty("adults");
    } finally {
      await guest.close();
    }
  });
});
