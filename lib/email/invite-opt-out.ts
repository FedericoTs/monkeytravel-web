import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildInviteUnsubscribeUrl } from "./unsubscribe";

/**
 * Trip invitations go to an address someone else typed, so what stops them is
 * kept and read by address, account or not: the account's "all emails" switch,
 * or an unsubscribed email_subscribers row, which the invitation's own
 * unsubscribe link writes.
 */

const address = (email: unknown) => (typeof email === "string" ? email.trim().toLowerCase() : "");

function fail(what: string, err: { message: string }): never {
  console.error(`[invite opt-out] ${what} failed:`, err.message);
  throw new Error("Failed to read or update preferences");
}

/** Whether this address said no to invitations. Throws when the database can't say. */
export async function invitesStopped(admin: SupabaseClient, email: string): Promise<boolean> {
  const to = address(email);
  const [account, subscriber] = await Promise.all([
    admin.from("users").select("notification_settings").eq("email", to).maybeSingle(),
    admin.from("email_subscribers").select("unsubscribed_at").eq("email", to).maybeSingle(),
  ]);
  if (account.error) fail("account read", account.error);
  if (subscriber.error) fail("address read", subscriber.error);
  const settings = (account.data?.notification_settings ?? {}) as Record<string, unknown>;
  return settings.emailNotifications === false || !!subscriber.data?.unsubscribed_at;
}

/** Stops invitations to the address this one went to. Idempotent; throws when the database fails. */
export async function stopInviteEmails(admin: SupabaseClient, inviteId: string): Promise<{ applied: boolean }> {
  const { data: invite, error } = await admin.from("trip_invites").select("recipient_email").eq("id", inviteId).maybeSingle();
  if (error) fail("invite read", error);
  const email = address(invite?.recipient_email);
  if (!email) return { applied: false };
  const unsubscribed_at = new Date().toISOString();
  // A new row, or the date on the address's own row, which keeps where it came from.
  const added = await admin
    .from("email_subscribers")
    .upsert({ email, source: "invite", unsubscribed_at }, { onConflict: "email", ignoreDuplicates: true });
  if (added.error) fail("write", added.error);
  const marked = await admin.from("email_subscribers").update({ unsubscribed_at }).eq("email", email).is("unsubscribed_at", null);
  if (marked.error) fail("write", marked.error);
  return { applied: true };
}

/** The link for one invitation's footer and headers; none when it can't be signed. */
export function inviteStopLink(inviteId: string): string | undefined {
  try {
    return buildInviteUnsubscribeUrl(inviteId);
  } catch (err) {
    console.warn("[invite opt-out] link not signed:", err instanceof Error ? err.message : err);
    return undefined;
  }
}
