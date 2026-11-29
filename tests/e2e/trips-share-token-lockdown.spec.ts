import { test, expect, request as pwRequest } from "@playwright/test";
import { envVar } from "./env";

/**
 * trips lockdown — the blanket share_token read must stay closed.
 *
 * WHAT IT GUARDS
 * --------------
 * A trips SELECT policy must never pass a row just because it HAS a
 * share_token (a bare `OR (share_token IS NOT NULL)` with nothing comparing
 * a caller-supplied token). Every such row would be readable by anyone
 * holding the anon key — which ships in the browser bundle and is public by
 * design — private trips included, with their itinerary, notes, budget,
 * emergency_contacts and live claim_token.
 *
 * claim_token is the worse half: /api/trips/claim needs only any authenticated
 * session plus the token string to transfer ownership permanently.
 *
 * WHY THIS SPEC ASSERTS ON DATA, NOT STATUS
 * -----------------------------------------
 * RLS never errors — it returns fewer rows. An open and a closed policy both
 * answer 200. Only the CONTENT distinguishes them, so every assertion here is
 * about which rows and which columns actually came back.
 *
 * THE PROBE TRIP COMES FIRST
 * --------------------------
 * A database holding no private trip with a token answers "nothing leaked"
 * whatever its policy says. So an anonymous trip is minted before any read,
 * the way the product mints it: the row the public key must not see is there.
 *
 * THE SECOND HALF MATTERS AS MUCH AS THE FIRST
 * --------------------------------------------
 * Closing the hole must not break the anonymous-share loop, which deliberately
 * stores those trips as visibility='private' and relies on holding the token.
 * So the probe's share page must still render. A fix that passes the lockdown
 * half and fails this one is a regression, not a fix.
 *
 * CI runs it on its local database. By hand, against production's policies:
 *   BASE_URL=https://monkeytravel.app npx playwright test trips-share-token-lockdown
 */

const PROBE_TITLE = "E2E share lockdown probe";

function anonCreds() {
  return { url: envVar("NEXT_PUBLIC_SUPABASE_URL"), key: envVar("NEXT_PUBLIC_SUPABASE_ANON_KEY") };
}

/**
 * Service credentials, for cleanup only. The anonymous trip this spec mints
 * has no owner, so nothing else ever deletes it; without this cleanup each
 * run would leave an "E2E share lockdown probe" row behind.
 */
function serviceCreds(): { url: string; key: string } | null {
  const url = envVar("NEXT_PUBLIC_SUPABASE_URL");
  const key = envVar("SUPABASE_SERVICE_ROLE_KEY");
  return url && key ? { url, key } : null;
}

/** Deletes the probe trip: matched on its token, no owner, and its title. */
async function deleteProbeTrip(token: string): Promise<boolean> {
  const creds = serviceCreds();
  if (!creds) return false;
  const api = await pwRequest.newContext({
    extraHTTPHeaders: { apikey: creds.key, Authorization: `Bearer ${creds.key}` },
  });
  try {
    const match =
      `share_token=eq.${encodeURIComponent(token)}&user_id=is.null` +
      `&title=eq.${encodeURIComponent(PROBE_TITLE)}`;
    const found = await api.get(`${creds.url}/rest/v1/trips?select=id&${match}`);
    const rows = found.ok() ? ((await found.json()) as Array<{ id: string }>) : [];
    for (const { id } of rows) {
      await api.delete(`${creds.url}/rest/v1/trip_views?trip_id=eq.${id}`);
      await api.delete(`${creds.url}/rest/v1/trips?id=eq.${id}`);
    }
    return rows.length > 0;
  } finally {
    await api.dispose();
  }
}

function daysFromNow(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The share token of the anonymous trip minted for this run. */
let probeToken = "";

test.beforeAll(async () => {
  const app = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const startDate = daysFromNow(30);
    // Stored visibility='private' on purpose, with a share token and a claim
    // token: exactly the row an open policy would hand to the public key.
    const created = await app.post("/api/trips/anonymous", {
      data: {
        title: PROBE_TITLE,
        destination: "Lisbon",
        startDate,
        endDate: daysFromNow(32),
        // A bare ARRAY of days, not { days: [...] }: the wrapped form is a 400.
        itinerary: [
          {
            day_number: 1,
            date: startDate,
            theme: "Probe",
            activities: [
              {
                id: "probe-1",
                name: "Probe activity",
                type: "attraction",
                time_slot: "morning",
                start_time: "10:00",
                duration_minutes: 60,
                description: "Probe activity.",
                location: "Lisbon",
              },
            ],
          },
        ],
      },
    });
    expect(created.status(), "anonymous-trip rate limit hit: run again later").not.toBe(429);
    expect(created.ok(), `could not mint an anonymous trip: ${created.status()}`).toBeTruthy();

    // apiSuccess may or may not wrap the payload — accept either shape.
    const raw = (await created.json()) as Record<string, unknown> & { data?: Record<string, unknown> };
    const payload = (raw.data ?? raw) as { shareToken?: string; claimToken?: string };
    expect(payload.shareToken, "anonymous trip response carried no share token").toBeTruthy();
    expect(payload.claimToken, "anonymous trip response carried no claim token").toBeTruthy();
    probeToken = payload.shareToken as string;
  } finally {
    await app.dispose();
  }

  // With the service key the probe is there, private and holding its claim
  // token. Without that, "the public key read nothing" would prove nothing.
  const creds = serviceCreds();
  if (!creds) return;
  const admin = await pwRequest.newContext({
    extraHTTPHeaders: { apikey: creds.key, Authorization: `Bearer ${creds.key}` },
  });
  try {
    const stored = await admin.get(
      `${creds.url}/rest/v1/trips?select=visibility,claim_token&share_token=eq.${probeToken}`
    );
    const [row] = (await stored.json()) as Array<{ visibility: string; claim_token: string | null }>;
    expect(row?.visibility, "the probe is not stored as a private trip").toBe("private");
    expect(row?.claim_token, "the probe is stored without a claim token").toBeTruthy();
  } finally {
    await admin.dispose();
  }
});

test.afterAll(async () => {
  if (probeToken && !(await deleteProbeTrip(probeToken))) {
    test.info().annotations.push({
      type: "warning",
      description: "probe trip left in the database (no service credentials to delete it)",
    });
  }
});

test.describe("trips share_token lockdown — anonymous @prod", () => {
  test("anon cannot read a single private trip", async () => {
    const { url, key } = anonCreds();
    test.skip(!url || !key, "anon credentials unavailable");

    const api = await pwRequest.newContext({
      extraHTTPHeaders: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const res = await api.get(
      `${url}/rest/v1/trips?select=id,visibility&visibility=eq.private`
    );
    expect(res.status(), "PostgREST should answer normally").toBe(200);
    const rows = (await res.json()) as Array<{ id: string; visibility: string }>;

    expect(
      rows.length,
      `anon can read ${rows.length} private trip(s) — the blanket ` +
        "share_token clause is back in trips_select_consolidated"
    ).toBe(0);
    await api.dispose();
  });

  test("anon cannot harvest a single claim_token", async () => {
    const { url, key } = anonCreds();
    test.skip(!url || !key, "anon credentials unavailable");

    const api = await pwRequest.newContext({
      extraHTTPHeaders: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const res = await api.get(
      `${url}/rest/v1/trips?select=id,claim_token&claim_token=not.is.null`
    );
    expect(res.status()).toBe(200);
    const rows = (await res.json()) as Array<{ claim_token: string | null }>;
    const leaked = rows.filter((r) => r.claim_token);

    // Each one is a takeover of somebody's unclaimed trip.
    expect(
      leaked.length,
      `${leaked.length} claim_token(s) are readable by anon — any account ` +
        "could claim those trips permanently"
    ).toBe(0);
    await api.dispose();
  });

  test("every trip anon CAN read is deliberately public", async () => {
    const { url, key } = anonCreds();
    test.skip(!url || !key, "anon credentials unavailable");

    const api = await pwRequest.newContext({
      extraHTTPHeaders: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const res = await api.get(
      `${url}/rest/v1/trips?select=id,visibility,is_hidden,is_template&limit=200`
    );
    expect(res.status()).toBe(200);
    const rows = (await res.json()) as Array<{
      visibility: string;
      is_hidden: boolean | null;
      is_template: boolean | null;
    }>;

    // The Explore feed must keep working, so this is not "zero rows" — it is
    // "every row is public", and a public trip is among them.
    expect(rows.length, "anon reads no trip at all, the public ones included").toBeGreaterThan(0);
    const notPublic = rows.filter(
      (r) => !(r.visibility === "public" && r.is_hidden !== true)
    );
    expect(
      notPublic.length,
      `${notPublic.length} non-public trip(s) leaked into the anon-readable set`
    ).toBe(0);
    await api.dispose();
  });
});

test.describe("the anonymous share loop still works @prod", () => {
  test("a freshly minted private share link still renders its trip", async ({ page }) => {
    // The probe is exactly the row the lockdown above makes unreadable through
    // RLS, so this fails if the share page stops reading with the service
    // role, keyed on the token.
    const res = await page.goto(`/shared/${probeToken}`, {
      waitUntil: "domcontentloaded",
    });
    expect(res?.status(), "the share page must not 404").toBe(200);

    // Assert on CONTENT: a 200 that renders "Trip Not Found" would pass a
    // status check and still mean the share loop is broken.
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/trip not found/i);
    expect(text).toMatch(/Lisbon/i);
  });
});
