import { test, expect, request as pwRequest } from "@playwright/test";
import { serviceDb } from "./env";

/**
 * Invite-acceptance flow — coverage for the trip_invites RLS lockdown.
 *
 * Context
 * -------
 * anon cannot read trip_invites. The public invite-preview page and
 * /api/invites/[token] go through a SECURITY DEFINER RPC
 * (`get_invite_by_token`) that returns at most one row, and only for
 * invites that are still usable (is_active=true, expires_at>now(),
 * use_count<max_uses). The POST path additionally enforces a
 * recipient_email match against the authenticated user's email
 * (RECIPIENT_MISMATCH, status 403).
 *
 * What this spec verifies with no invite at all:
 *   1. /invite/[bogus-token] renders the invalid-invite shell, not a 500
 *      (the RPC collapses "not found", "revoked", "expired", and
 *       "exhausted" all to the same NOT_FOUND result — the page must
 *       render the error UI cleanly).
 *   2. GET /api/invites/[token] never 500s for malformed input — it must
 *      return 400 (format check) or 404 (RPC miss).
 *   3. POST /api/invites/[token] never 500s, even with no body. It should
 *      400 (format check fires before parsing) or 401 (auth check fires
 *      first). 500 here would indicate either an unhandled JSON parse
 *      throw OR an RPC mis-call — both are regression bugs.
 *   4. POST with a well-formed but bogus token returns 401 (auth gate
 *      fires before RPC lookup, so we don't leak token existence).
 *
 * What it verifies with real invites: the owner of the fixture trip makes
 * three through the app (a link, one sent to an email, one then aged past its
 * expiry), and a second account stands in for the wrong recipient. Skipped
 * without the fixtures' settings:
 *
 *   KEY_FLOWS_AUTH_STATE   storageState for the fixture trip's owner
 *   KEY_FLOWS_MATE_STATE   storageState for another account
 *   KEY_FLOWS_TRIP_ID      the fixture trip
 */

const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;
const MATE_STATE = process.env.KEY_FLOWS_MATE_STATE;
const TRIP_ID = process.env.KEY_FLOWS_TRIP_ID;

// A token shaped to satisfy the format check (alphanumeric + `-_`, ≥8 chars)
// but vanishingly unlikely to collide with a real invite row. We don't use
// the prod RNG here — the point is the RPC returns no row, not that the
// token is cryptographically novel.
const BOGUS_TOKEN = "bogus_token_for_e2e_does_not_exist_zzzzzzzz";

// A token that FAILS format validation (too short, < 8 chars). Used to
// hit the pre-RPC branch and confirm we return 400, not 500 or 404.
const MALFORMED_TOKEN = "short";

// Nobody's address: the second account is not this recipient.
const RECIPIENT_EMAIL = "invited-friend@example.com";

test.describe("invite RLS lockdown — public surface @prod", () => {
  test("GET /api/invites/[bogus-token] returns 404 (not 500)", async ({
    request,
  }) => {
    const res = await request.get(`/api/invites/${BOGUS_TOKEN}`);
    // The RPC filters out non-usable invites; an unknown token collapses
    // to NOT_FOUND. The hard requirement is NOT 500 — that would mean the
    // RPC path threw unhandled.
    expect(res.status(), "RPC miss must surface as 404, never 500").toBe(404);

    const body = await res.json();
    expect(body.error).toBeTruthy();
  });

  test("GET /api/invites/[malformed] returns 400 (format check)", async ({
    request,
  }) => {
    const res = await request.get(`/api/invites/${MALFORMED_TOKEN}`);
    expect(res.status()).toBe(400);
  });

  test("POST /api/invites/[bogus-token] with no body returns 400 or 401 (NEVER 500)", async ({
    request,
  }) => {
    // CRITICAL CHECK (task brief): the POST handler reads context.params
    // and runs format + auth gates BEFORE attempting to parse a body, so
    // sending no body should never reach a parser. If this test starts
    // returning 500, someone reordered the handler and broke the contract.
    const res = await request.post(`/api/invites/${BOGUS_TOKEN}`);
    expect(
      [400, 401],
      `POST without body must not 500; got ${res.status()}`
    ).toContain(res.status());
  });

  test("POST /api/invites/[malformed] returns 400 (format check)", async ({
    request,
  }) => {
    // Format check runs before auth — so a too-short token should 400
    // even unauthenticated. This protects the RPC from junk input AND
    // saves an auth round-trip.
    const res = await request.post(`/api/invites/${MALFORMED_TOKEN}`);
    expect(res.status()).toBe(400);
  });

  test("POST /api/invites/[well-formed-bogus] anon returns 401", async ({
    request,
  }) => {
    // Auth gate fires before the RPC lookup. This is the correct order
    // because (a) it doesn't leak token existence to anon and (b) it
    // avoids a needless DB round-trip for unauth'd requests.
    const res = await request.post(`/api/invites/${BOGUS_TOKEN}`, {
      data: {},
    });
    expect(res.status()).toBe(401);
  });

  test("UI: /invite/[bogus-token] renders the invalid-state page, not a crash", async ({
    page,
  }) => {
    // The page uses the same RPC. A NOT_FOUND result must render the
    // invalid-invite shell with the CTA back to homepage — NOT a 500
    // Next.js error boundary, NOT a blank page.
    const response = await page.goto(`/invite/${BOGUS_TOKEN}`);
    // The page itself should render 200 — the error state is part of
    // normal rendering, not an HTTP failure.
    expect(response?.status()).toBe(200);

    // Should show the "Create Your Own Trip" CTA that lives in the
    // error branch of app/[locale]/(app)/invite/[token]/page.tsx. Match the
    // English copy; the page resolves to /en for the default locale.
    await expect(
      page.getByRole("link", { name: /create your own trip/i })
    ).toBeVisible({ timeout: 10_000 });
  });
});

test.describe("invite RLS lockdown — real invites", () => {
  test.skip(
    !AUTH_STATE || !MATE_STATE || !TRIP_ID,
    "set KEY_FLOWS_AUTH_STATE, KEY_FLOWS_MATE_STATE and KEY_FLOWS_TRIP_ID (see file header)"
  );

  /** The tokens of this run's invites: a plain link, one sent to an email, one past its expiry. */
  const invites = { link: "", recipient: "", expired: "" };

  test.beforeAll(async () => {
    // Made by the trip's owner through the app, so each row is one the app writes.
    const owner = await pwRequest.newContext({
      storageState: AUTH_STATE,
      baseURL: test.info().project.use.baseURL,
    });
    const create = async (data: Record<string, unknown>): Promise<string> => {
      const res = await owner.post(`/api/trips/${TRIP_ID}/invites`, { data });
      expect(res.status(), `invite creation failed: ${(await res.text()).slice(0, 160)}`).toBe(200);
      return (await res.json()).invite.token as string;
    };
    try {
      invites.link = await create({ role: "voter" });
      invites.recipient = await create({ role: "voter", recipientEmail: RECIPIENT_EMAIL });
      invites.expired = await create({ role: "voter" });
    } finally {
      await owner.dispose();
    }

    // The app only makes invites that expire later, so this one is aged here.
    const db = await serviceDb();
    const { data: aged, error } = await db
      .from("trip_invites")
      .update({ expires_at: new Date(Date.now() - 86_400_000).toISOString() })
      .eq("token", invites.expired)
      .select("token");
    expect(error?.message ?? null).toBeNull();
    expect(aged, "the invite to age was not found").toHaveLength(1);
  });

  test.afterAll(async () => {
    const tokens = Object.values(invites).filter(Boolean);
    if (tokens.length === 0) return;
    const db = await serviceDb();
    const { error } = await db.from("trip_invites").delete().in("token", tokens);
    expect(error?.message ?? null, "this run's invites are still on the fixture trip").toBeNull();
  });

  test.describe("a link invite", () => {
    test("GET /api/invites/[valid-token] as anon returns invite preview", async ({
      request,
    }) => {
      const res = await request.get(`/api/invites/${invites.link}`);
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.invite).toBeDefined();
      expect(body.invite.token).toBe(invites.link);
      expect(body.trip).toBeDefined();
      expect(body.trip.id).toBe(TRIP_ID);
      expect(body.trip.title).toBeTruthy();
      // The RPC is the only public read path now. If this 200s, the RPC is
      // wired AND the table's row-level lockdown didn't accidentally block
      // the function (SECURITY DEFINER bypasses RLS for its own SELECT).
    });

    test("UI: /invite/[valid-token] renders preview without auth errors", async ({
      page,
    }) => {
      const response = await page.goto(`/invite/${invites.link}`);
      expect(response?.status()).toBe(200);
      // The preview, with its way in: not the invalid-invite page and its
      // "Create Your Own Trip" link.
      await expect(page.getByRole("button", { name: /continue with google/i })).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.getByRole("link", { name: /create your own trip/i })
      ).toHaveCount(0);
    });
  });

  test.describe("an invite sent to an email", () => {
    test("GET as anon withholds the preview (403 RECIPIENT_MISMATCH)", async ({ request }) => {
      const res = await request.get(`/api/invites/${invites.recipient}`);
      expect(res.status()).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("RECIPIENT_MISMATCH");
      expect(body.trip, "the refusal carries the trip").toBeUndefined();
    });

    test("UI: an anon recipient gets the sign-in gate, not the invalid-invite page", async ({ page }) => {
      const response = await page.goto(`/invite/${invites.recipient}`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("button", { name: /email me a sign-in link/i })).toBeVisible({
        timeout: 15_000,
      });
    });

    test("POST /api/invites/[recipient-scoped-token] as mismatched user returns 403 RECIPIENT_MISMATCH", async ({
      browser,
    }) => {
      const ctx = await browser.newContext({ storageState: MATE_STATE });
      const res = await ctx.request.post(`/api/invites/${invites.recipient}`, {
        data: {},
      });
      expect(res.status()).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("RECIPIENT_MISMATCH");
      await ctx.close();
    });
  });

  test.describe("an expired invite", () => {
    test("GET /api/invites/[expired-token] returns 410 EXPIRED", async ({
      request,
    }) => {
      // get_invite_by_token filters expired invites out, and the route then asks
      // get_invite_status_by_token so the page can say "expired" rather than
      // "not found" (lib/api/invite-validation.ts). Unknown tokens stay 404.
      const res = await request.get(`/api/invites/${invites.expired}`);
      expect(res.status()).toBe(410);
      expect((await res.json()).code).toBe("EXPIRED");
    });

    test("UI: /invite/[expired-token] renders invalid-state page", async ({
      page,
    }) => {
      const response = await page.goto(`/invite/${invites.expired}`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: /invite expired/i })).toBeVisible({ timeout: 10_000 });
      await expect(
        page.getByRole("link", { name: /create your own trip/i })
      ).toBeVisible({ timeout: 10_000 });
    });
  });
});
