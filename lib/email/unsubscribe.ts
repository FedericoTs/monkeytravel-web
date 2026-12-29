/**
 * One-click unsubscribe tokens.
 *
 * Signed-stateless tokens — the token IS the database of "this user
 * asked to unsubscribe from X." We don't store outstanding tokens; we
 * just verify the HMAC + check the expiry + flip the preference.
 *
 * Token format:
 *   base64url(payload).base64url(hmac-sha256(secret, payload))
 *
 * payload (JSON):
 *   {
 *     "u": "<user_id>",
 *     "k": "<settings_key>",   // e.g. "weeklyDigest" or "all"
 *     "e": <unix_seconds_expiry>
 *   }
 *
 * Why base64url and not JWT: simpler, smaller, no dependency, no key-id
 * rotation surface. The threat model is "someone forwards the email
 * with the link in it" — covered by expiry. JWT's extra structure buys
 * us nothing.
 *
 * Secret: `EMAIL_UNSUBSCRIBE_SECRET` env var, expected to be a random
 * 32+ byte hex string. If unset, signing throws (we'd rather block sends
 * than emit forgeable unsubscribe links).
 */

import { createHmac, timingSafeEqual } from "crypto";
import { isUuid } from "@/lib/utils/uuid";

const DEFAULT_TTL_DAYS = 365;

/**
 * Settings keys an unsubscribe token can target. "all" is the master-off
 * shortcut (sets emailNotifications=false). Per-type values match the
 * keys in the preference center (see NotificationPreferencesClient.tsx).
 */
export type UnsubKey =
  | "all"
  | "collabVotes"
  | "collabProposals"
  | "collabComments"
  | "inviteAccepted"
  | "weeklyDigest"
  | "marketingNotifications"
  // Pre-trip cascade (14d / 7d / 3d / 1d / morning-of). Gates the
  // TripReminderEmail dispatch path. Mirrors the existing
  // notification_settings.tripReminders key already populated at signup.
  | "tripReminders";

/**
 * Every UnsubKey, at runtime. A Record so that a key added to the type fails
 * the type check until it is listed here, and then a test until the
 * unsubscribe page has a phrase for it in every language.
 */
export const UNSUB_KEYS: Record<UnsubKey, true> = {
  all: true,
  collabVotes: true,
  collabProposals: true,
  collabComments: true,
  inviteAccepted: true,
  weeklyDigest: true,
  marketingNotifications: true,
  tripReminders: true,
};

interface UnsubPayload {
  u: string; // user_id
  k: UnsubKey;
  e: number; // unix seconds
}

function getSecret(): string {
  const s = process.env.EMAIL_UNSUBSCRIBE_SECRET;
  if (!s || s.length < 16) {
    throw new Error(
      "EMAIL_UNSUBSCRIBE_SECRET is not set (or too short). Set a random 32-byte hex string."
    );
  }
  return s;
}

/**
 * Mint an unsubscribe token for a (user, key) pair. Expires `ttlDays`
 * from now (default 365 — long enough to survive forwarded emails, short
 * enough that an old leaked email loses power).
 */
export function signUnsubscribeToken(
  userId: string,
  key: UnsubKey,
  ttlDays: number = DEFAULT_TTL_DAYS
): string {
  const payload: UnsubPayload = {
    u: userId,
    k: key,
    e: Math.floor(Date.now() / 1000) + ttlDays * 86400,
  };
  const payloadJson = JSON.stringify(payload);
  const payloadB64 = Buffer.from(payloadJson, "utf8").toString("base64url");
  const hmacB64 = createHmac("sha256", getSecret()).update(payloadB64).digest("base64url");
  return `${payloadB64}.${hmacB64}`;
}

export interface VerifyResult {
  ok: boolean;
  payload?: UnsubPayload;
  reason?: "format" | "signature" | "expired" | "secret_missing";
}

/**
 * Verify a token. Returns the payload if valid; otherwise structured
 * failure with a reason code so the caller can show a useful error
 * page (expired vs forged etc).
 *
 * Never throws — caller can render a clean error UI either way.
 */
export function verifyUnsubscribeToken(token: string): VerifyResult {
  if (!token || typeof token !== "string") {
    return { ok: false, reason: "format" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) return { ok: false, reason: "format" };

  let secret: string;
  try {
    secret = getSecret();
  } catch {
    return { ok: false, reason: "secret_missing" };
  }

  const expectedHmac = createHmac("sha256", secret)
    .update(parts[0])
    .digest();
  const providedHmac = Buffer.from(parts[1], "base64url");
  if (providedHmac.length !== expectedHmac.length) {
    return { ok: false, reason: "signature" };
  }
  if (!timingSafeEqual(providedHmac, expectedHmac)) {
    return { ok: false, reason: "signature" };
  }

  let payload: UnsubPayload;
  try {
    const json = Buffer.from(parts[0], "base64url").toString("utf8");
    payload = JSON.parse(json) as UnsubPayload;
  } catch {
    return { ok: false, reason: "format" };
  }

  if (
    !payload.u ||
    typeof payload.u !== "string" ||
    !payload.k ||
    typeof payload.k !== "string" ||
    typeof payload.e !== "number"
  ) {
    return { ok: false, reason: "format" };
  }

  if (payload.e * 1000 < Date.now()) {
    return { ok: false, reason: "expired", payload };
  }

  return { ok: true, payload };
}

/**
 * Build the absolute unsubscribe URL. Use this in email templates'
 * List-Unsubscribe header + footer.
 */
export function buildUnsubscribeUrl(
  userId: string,
  key: UnsubKey,
  appUrl?: string
): string {
  const base = appUrl ?? (process.env.NEXT_PUBLIC_APP_URL || "https://monkeytravel.app");
  const token = signUnsubscribeToken(userId, key);
  return `${base}/unsubscribe?token=${encodeURIComponent(token)}`;
}

/**
 * Keys that belong to the automated trip-lifecycle stream.
 *
 * `tripReminders` gates the pre-trip cascade; `marketingNotifications` gates
 * the post-trip re-engagement sequence. They are separate CONSENTS — a
 * reminder opt-in is not permission to market — but to the person receiving
 * them they are one stream of automated email from one product.
 *
 * So an unsubscribe from either stops BOTH. Someone who clicks "unsubscribe"
 * on a trip reminder and then receives "Thinking about the next one?" three
 * weeks later has every reason to believe we ignored them, and the next click
 * is the spam button.
 *
 * The asymmetry justifies it: over-stopping costs a reminder the user can
 * restore in one click from the preference centre; under-stopping costs a
 * spam complaint, which is permanent and lands on the whole sending domain.
 */
const LIFECYCLE_KEYS = ["tripReminders", "marketingNotifications"] as const;

/**
 * Map UnsubKey → the users.notification_settings fields to flip.
 *
 * - "all" sets the master switch off.
 * - Any lifecycle key turns off the whole lifecycle stream (see above).
 * - Collaboration keys (votes, proposals, comments, invites) stay
 *   independent: someone actively planning a trip with other people wants
 *   those, and silencing them because the user declined marketing would be
 *   a worse product, not a safer one.
 */
export function unsubKeyToSettingPatch(key: UnsubKey): Record<string, boolean> {
  if (key === "all") return { emailNotifications: false };
  if ((LIFECYCLE_KEYS as readonly string[]).includes(key)) {
    return Object.fromEntries(LIFECYCLE_KEYS.map((k) => [k, false]));
  }
  return { [key]: false };
}

/**
 * Row tokens: emails to an address with no account, each stopped by one row. A guest's token is a trip's daily plan
 * to an "I'm going" row (trip_participants.id); a reminder's is the reminders before a kept plan's trip
 * (plan_reminders.id); an invitation's stops every invitation to the address it went to (trip_invites.id). Same secret, shape and expiry as the tokens above, but the MAC covers a purpose tag, so a
 * guest token, a reminder token, an invitation token, an account token and a day link (lib/trips/day-link.ts) never
 * verify as one another.
 */
const PARTICIPANT_PURPOSE = "mt-participant-unsub:v1";
const PLAN_REMINDER_PURPOSE = "mt-plan-reminder-unsub:v1";
const INVITE_PURPOSE = "mt-invite-unsub:v1";

type RowKind = "participant" | "plan_reminder" | "invite";

const ROW_NAMES: Record<RowKind, string> = { participant: "participant", plan_reminder: "reminder", invite: "invite" };

interface RowUnsubPayload {
  t: RowKind;
  p: string; // the row's id
  e: number; // unix seconds
}

function rowMac(secret: string, purpose: string, payloadB64: string): string {
  return createHmac("sha256", secret).update(`${purpose}|${payloadB64}`).digest("base64url");
}

function signRowToken(kind: RowKind, purpose: string, id: string, ttlDays: number): string {
  if (!isUuid(id)) throw new Error(`invalid ${ROW_NAMES[kind]} id`);
  const payload: RowUnsubPayload = { t: kind, p: id, e: Math.floor(Date.now() / 1000) + ttlDays * 86400 };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${payloadB64}.${rowMac(getSecret(), purpose, payloadB64)}`;
}

/** Verify a row token of one kind. Never throws; every failure is a reason. */
function verifyRowToken(
  kind: RowKind,
  purpose: string,
  token: string
): { ok: true; id: string } | { ok: false; reason: NonNullable<VerifyResult["reason"]> } {
  const parts = typeof token === "string" ? token.split(".") : [];
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: "format" };

  let secret: string;
  try {
    secret = getSecret();
  } catch {
    return { ok: false, reason: "secret_missing" };
  }

  // Compared as encoded text: decoding would accept other spellings of one MAC.
  const given = Buffer.from(parts[1]);
  const expected = Buffer.from(rowMac(secret, purpose, parts[0]));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "signature" };
  }

  let payload: Partial<RowUnsubPayload> | null;
  try {
    payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "format" };
  }
  if (payload?.t !== kind || typeof payload.p !== "string" || !isUuid(payload.p) || typeof payload.e !== "number") {
    return { ok: false, reason: "format" };
  }
  if (payload.e * 1000 < Date.now()) return { ok: false, reason: "expired" };
  return { ok: true, id: payload.p };
}

/** Mint a guest's token for one trip_participants row. Throws without a usable secret. */
export function signParticipantUnsubscribeToken(
  participantId: string,
  ttlDays: number = DEFAULT_TTL_DAYS
): string {
  return signRowToken("participant", PARTICIPANT_PURPOSE, participantId, ttlDays);
}

export interface ParticipantVerifyResult {
  ok: boolean;
  participantId?: string;
  reason?: VerifyResult["reason"];
}

/** Verify a guest's token. Never throws; every failure is a reason. */
export function verifyParticipantUnsubscribeToken(token: string): ParticipantVerifyResult {
  const result = verifyRowToken("participant", PARTICIPANT_PURPOSE, token);
  return result.ok ? { ok: true, participantId: result.id } : { ok: false, reason: result.reason };
}

/** Mint the token that stops one plan_reminders row's reminders. Throws without a usable secret. */
export function signPlanReminderUnsubscribeToken(reminderId: string, ttlDays: number = DEFAULT_TTL_DAYS): string {
  return signRowToken("plan_reminder", PLAN_REMINDER_PURPOSE, reminderId, ttlDays);
}

export interface PlanReminderVerifyResult {
  ok: boolean;
  reminderId?: string;
  reason?: VerifyResult["reason"];
}

/** Verify a reminder's token. Never throws; every failure is a reason. */
export function verifyPlanReminderUnsubscribeToken(token: string): PlanReminderVerifyResult {
  const result = verifyRowToken("plan_reminder", PLAN_REMINDER_PURPOSE, token);
  return result.ok ? { ok: true, reminderId: result.id } : { ok: false, reason: result.reason };
}

/** A reminder's link: the same /unsubscribe page, which deletes the address on confirming. */
export function buildPlanReminderUnsubscribeUrl(reminderId: string, appUrl?: string): string {
  const base = appUrl ?? (process.env.NEXT_PUBLIC_APP_URL || "https://monkeytravel.app");
  const token = signPlanReminderUnsubscribeToken(reminderId);
  return `${base}/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** Mint the token that stops invitations to the address one trip_invites row went to. Throws without a usable secret. */
export function signInviteUnsubscribeToken(inviteId: string, ttlDays: number = DEFAULT_TTL_DAYS): string {
  return signRowToken("invite", INVITE_PURPOSE, inviteId, ttlDays);
}

export interface InviteVerifyResult {
  ok: boolean;
  inviteId?: string;
  reason?: VerifyResult["reason"];
}

/** Verify an invitation's token. Never throws; every failure is a reason. */
export function verifyInviteUnsubscribeToken(token: string): InviteVerifyResult {
  const result = verifyRowToken("invite", INVITE_PURPOSE, token);
  return result.ok ? { ok: true, inviteId: result.id } : { ok: false, reason: result.reason };
}

/** An invitation's link: the same /unsubscribe page, which stops invitations to the address on confirming. */
export function buildInviteUnsubscribeUrl(inviteId: string, appUrl?: string): string {
  const base = appUrl ?? (process.env.NEXT_PUBLIC_APP_URL || "https://monkeytravel.app");
  const token = signInviteUnsubscribeToken(inviteId);
  return `${base}/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** A guest's link: the same /unsubscribe page an account's link opens. */
export function buildParticipantUnsubscribeUrl(participantId: string, appUrl?: string): string {
  const base = appUrl ?? (process.env.NEXT_PUBLIC_APP_URL || "https://monkeytravel.app");
  const token = signParticipantUnsubscribeToken(participantId);
  return `${base}/unsubscribe?token=${encodeURIComponent(token)}`;
}
