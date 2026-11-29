import { test, expect } from "@playwright/test";

/**
 * Creating an invite: who may, and what a request must look like.
 *
 * Signed out, the route answers 401 whatever is sent. What is sent is checked
 * after the sign-in and before the trip is looked up, so those checks are made
 * signed in, on a trip that doesn't exist: a refused request is a 400 that
 * names the field, and one that passes goes on to the trip and is a 404. No
 * invite is made and no email is sent.
 *
 * What requires an invite that is really sent (defer):
 *   - End-to-end invite send including email_log entry
 *   - emailOutcome = "skipped_no_key" when RESEND_API_KEY unset
 *   - Idempotency: same invite.id never double-sends
 *
 * Skipped without a signed-in account:
 *   KEY_FLOWS_AUTH_STATE   storageState for any account
 */

const AUTH_STATE = process.env.KEY_FLOWS_AUTH_STATE;
const TRIP_ID = "00000000-0000-0000-0000-000000000000";
const PATH = `/api/trips/${TRIP_ID}/invites`;

test.describe("Email invites — signed out", () => {
  test("POST without auth returns 401", async ({ request }) => {
    const res = await request.post(PATH, {
      data: { role: "voter" },
    });
    expect(res.status()).toBe(401);
  });
});

test.describe("Email invites — validation", () => {
  test.skip(!AUTH_STATE, "set KEY_FLOWS_AUTH_STATE");
  test.use({ storageState: AUTH_STATE });

  test("POST with invalid recipient_email format rejected", async ({
    request,
  }) => {
    const res = await request.post(PATH, {
      data: { role: "voter", recipientEmail: "not-an-email" },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toMatch(/recipient_email/);
  });

  test("POST with invalid recipient_locale rejected", async ({ request }) => {
    const res = await request.post(PATH, {
      data: {
        role: "voter",
        recipientEmail: "test@example.com",
        recipientLocale: "ENGLISH", // not BCP-47
      },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toMatch(/recipient_locale/);
  });

  test("POST with oversize message rejected", async ({ request }) => {
    const res = await request.post(PATH, {
      data: {
        role: "voter",
        recipientEmail: "test@example.com",
        message: "x".repeat(600), // over the 500-char limit
      },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toMatch(/message too long/i);
  });

  test("POST with no recipient_email still works (legacy shareable link)", async ({
    request,
  }) => {
    const res = await request.post(PATH, {
      data: { role: "voter" }, // no recipientEmail = shareable link path
    });
    // Not a 400 for the absent email fields: the request goes on to the trip,
    // and this one doesn't exist.
    expect(res.status()).toBe(404);
  });
});
