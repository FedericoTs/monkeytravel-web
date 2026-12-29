/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import { eqOf, fakeSupabase, type FakeQuery } from "@/tests/fake-supabase";
import type { SendInput } from "./client";

/**
 * A trip invitation goes to an address someone else typed. Whoever said no, in
 * their account or from an invitation's own link, gets no more of them, and
 * what can't be read isn't sent. The real dispatch, route and link, with the
 * provider and the database faked.
 */

const sendEmail = vi.fn();
vi.mock("./client", () => ({ sendEmail: (input: unknown) => sendEmail(input) }));

const INVITE = "4b7c1e9d-2a3f-4c58-8d6e-1f0a9b8c7d6e";
const db = vi.hoisted(() => ({
  accounts: {} as Record<string, Record<string, unknown>>,
  subscribers: {} as Record<string, { source: string; unsubscribed_at: string | null }>,
  invites: {} as Record<string, string | null>,
  logged: [] as Array<Record<string, unknown>>,
  refuse: null as ((q: { table: string; op: string }) => boolean) | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () =>
    fakeSupabase((q: FakeQuery) => {
      if (db.refuse?.(q)) return { data: null, error: { message: "database down" } };
      const email = String(eqOf(q, "email") ?? "");
      if (q.table === "users") {
        return { data: db.accounts[email] ? { notification_settings: db.accounts[email] } : null, error: null };
      }
      if (q.table === "trip_invites") {
        const id = String(eqOf(q, "id"));
        return { data: id in db.invites ? { recipient_email: db.invites[id] } : null, error: null };
      }
      if (q.table === "email_subscribers") {
        if (q.op === "select") return { data: db.subscribers[email] ?? null, error: null };
        if (q.op === "upsert") {
          const { email: to, ...rest } = q.value as { email: string; source: string; unsubscribed_at: string };
          if (!db.subscribers[to] || !q.ignoreDuplicates) db.subscribers[to] = rest;
        }
        const onlyUnset = q.filters.some(([op, column, value]) => op === "is" && column === "unsubscribed_at" && value === null);
        const row = db.subscribers[email];
        if (q.op === "update" && row && (!onlyUnset || row.unsubscribed_at === null)) Object.assign(row, q.value);
        return { data: null, error: null };
      }
      if (q.table === "email_log" && q.op === "insert") {
        db.logged.push(q.value as Record<string, unknown>);
        return { data: { id: "log-1" }, error: null };
      }
      return { data: q.end === "list" ? [] : null, error: null };
    }).client,
}));

const { dispatchEmail } = await import("./send");
const { inviteStopLink } = await import("./invite-opt-out");
const { GET, POST } = await import("@/app/api/unsubscribe/route");
const { signInviteUnsubscribeToken, signPlanReminderUnsubscribeToken, signParticipantUnsubscribeToken, signUnsubscribeToken, verifyInviteUnsubscribeToken, verifyUnsubscribeToken } =
  await import("./unsubscribe");

const invite = (to = "Bea@Example.com") =>
  dispatchEmail({
    recipientEmail: to,
    recipientUserId: null,
    guestUnsubscribeUrl: inviteStopLink(INVITE),
    template: {
      id: "invite",
      props: { inviterName: "Ada", tripTitle: "Lisbon", tripDestination: "Lisbon", role: "editor", inviteUrl: "https://monkeytravel.app/invite/x" },
    },
  });
const URL_ = "https://monkeytravel.app/api/unsubscribe";
const confirm = (token: string) =>
  POST(new NextRequest(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) }));

beforeEach(() => {
  vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", randomBytes(32).toString("hex"));
  Object.assign(db, { accounts: {}, subscribers: {}, invites: { [INVITE]: "Bea@Example.com" }, logged: [], refuse: null });
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ ok: true, messageId: "msg-1" });
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("who gets an invitation", () => {
  it.each<[string, Record<string, unknown> | null, string]>([
    ["someone with no account", null, "sent"],
    ["an account with no settings", {}, "sent"],
    ["an account that only stopped news", { marketingNotifications: false }, "sent"],
    ["not an account that stopped all emails", { emailNotifications: false }, "skipped_disabled"],
  ])("%s", async (_who, settings, status) => {
    if (settings) db.accounts["bea@example.com"] = settings;
    expect((await invite()).status).toBe(status);
    expect(sendEmail).toHaveBeenCalledTimes(status === "sent" ? 1 : 0);
  });

  it("records the one it held back", async () => {
    db.accounts["bea@example.com"] = { emailNotifications: false };
    await invite();
    expect(db.logged).toEqual([
      expect.objectContaining({ recipient_email: "bea@example.com", template_id: "invite", status: "skipped_disabled" }),
    ]);
  });

  it.each(["users", "email_subscribers"])("nobody when %s can't be read", async (table) => {
    db.refuse = (q) => q.table === table;
    expect(await invite()).toMatchObject({ ok: false, status: "failed", error: "invite_opt_out_read_failed" });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("the invitation's own link", () => {
  it("is in the headers, the footer and the plain text, and says Unsubscribe", async () => {
    await invite();
    const email = sendEmail.mock.calls[0][0] as SendInput;
    const link = email.headers?.["List-Unsubscribe"]?.slice(1, -1) ?? "";
    expect(new URL(link).pathname).toBe("/unsubscribe");
    expect(verifyInviteUnsubscribeToken(new URL(link).searchParams.get("token") ?? "")).toEqual({ ok: true, inviteId: INVITE });
    expect(email.html).toContain(`href="${link}"`);
    expect(email.html).toContain(">Unsubscribe</a>");
    expect(email.text).toContain(`Unsubscribe: ${link}`);
  });

  it("stops every later invitation to that address, and only that address", async () => {
    const res = await confirm(signInviteUnsubscribeToken(INVITE));
    expect(await res.json()).toEqual({ ok: true, applied: true, invite: true });
    expect((await invite()).status).toBe("skipped_disabled");
    expect((await invite("cy@example.com")).status).toBe("sent");
  });

  it("marks an address already on the list, keeping where it came from and the first date", async () => {
    db.subscribers["bea@example.com"] = { source: "website", unsubscribed_at: null };
    await confirm(signInviteUnsubscribeToken(INVITE));
    const first = db.subscribers["bea@example.com"];
    expect(first).toEqual({ source: "website", unsubscribed_at: expect.any(String) });
    first.unsubscribed_at = "2026-01-02T03:04:05.000Z";
    await confirm(signInviteUnsubscribeToken(INVITE));
    expect(db.subscribers["bea@example.com"].unsubscribed_at).toBe("2026-01-02T03:04:05.000Z");
  });

  it("looking at it changes nothing", async () => {
    const res = await GET(new NextRequest(`${URL_}?token=${encodeURIComponent(signInviteUnsubscribeToken(INVITE))}`));
    expect(await res.json()).toEqual({ ok: true, applied: false, invite: true });
    expect(db.subscribers).toEqual({});
  });

  it("an expired one says so, and one for a link with no address does nothing", async () => {
    const expired = await confirm(signInviteUnsubscribeToken(INVITE, -1));
    expect(expired.status).toBe(400);
    expect(JSON.stringify(await expired.json())).toContain("expired");
    db.invites[INVITE] = null;
    expect(await (await confirm(signInviteUnsubscribeToken(INVITE))).json()).toMatchObject({ applied: false });
    expect(db.subscribers).toEqual({});
  });

  it.each([
    ["trip_invites", "select"],
    ["email_subscribers", "upsert"],
    ["email_subscribers", "update"],
  ])("says so when %s fails to %s", async (table, op) => {
    db.refuse = (q) => q.table === table && q.op === op;
    expect((await confirm(signInviteUnsubscribeToken(INVITE))).status).toBe(500);
  });

  it("is no other kind of link, nor any other kind it", () => {
    const token = signInviteUnsubscribeToken(INVITE);
    expect(verifyUnsubscribeToken(token).ok).toBe(false);
    for (const other of [signPlanReminderUnsubscribeToken(INVITE), signParticipantUnsubscribeToken(INVITE), signUnsubscribeToken(INVITE, "all")]) {
      expect(verifyInviteUnsubscribeToken(other)).toEqual({ ok: false, reason: "signature" });
    }
  });

  it("is left out when it can't be signed, and the invitation still goes", async () => {
    vi.stubEnv("EMAIL_UNSUBSCRIBE_SECRET", "");
    expect(inviteStopLink(INVITE)).toBeUndefined();
    expect((await invite()).status).toBe("sent");
    expect((sendEmail.mock.calls[0][0] as SendInput).html).toContain("/profile/notifications");
  });
});
