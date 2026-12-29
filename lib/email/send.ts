/**
 * Email send orchestrator.
 *
 * Sits between the application (notifications service, invite API) and
 * the low-level Resend client. Handles:
 *   - Template rendering (React Email → HTML + plain text)
 *   - Opt-out checks (users.notification_settings)
 *   - Suppression checks (previously bounced/complained)
 *   - email_log lifecycle: insert 'queued' → update 'sent'/'failed'/'skipped_*'
 *   - Idempotency dedupe (same source notification = single send)
 *
 * Every callable here returns a stable `SendOutcome` regardless of what
 * went wrong — the caller never has to wrap in try/catch. A failed email
 * is always less bad than a failed user-facing action.
 */

import { render } from "@react-email/render";
import { sendEmail } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import InviteEmail, {
  inviteEmailText,
  inviteSubject,
  type InviteEmailProps,
} from "./templates/Invite";
import VoteCastEmail, {
  voteCastEmailText,
  voteCastSubject,
  type VoteCastEmailProps,
} from "./templates/VoteCast";
import TripReminderEmail, {
  tripReminderEmailText,
  tripReminderSubject,
  type TripReminderEmailProps,
} from "./templates/TripReminder";
import FeedbackOutreachEmail, {
  feedbackOutreachEmailText,
  feedbackOutreachSubject,
  type FeedbackOutreachEmailProps,
} from "./templates/FeedbackOutreach";
import TripFollowupEmail, {
  tripFollowupEmailText,
  tripFollowupSubject,
  type TripFollowupEmailProps,
} from "./templates/TripFollowup";
import TripDayDigestEmail, {
  tripDayDigestEmailText,
  tripDayDigestSubject,
  type TripDayDigestEmailProps,
} from "./templates/TripDayDigest";
import FinishTripEmail, {
  finishTripEmailText,
  finishTripSubject,
  type FinishTripEmailProps,
} from "./templates/FinishTrip";
import PicksAddedEmail, {
  picksAddedEmailText,
  picksAddedSubject,
  type PicksAddedEmailProps,
} from "./templates/PicksAdded";
import ParticipantPlanEmail, {
  participantPlanEmailText,
  participantPlanSubject,
  type ParticipantPlanEmailProps,
} from "./templates/ParticipantPlan";
import { buildUnsubscribeUrl, type UnsubKey } from "./unsubscribe";
import { invitesStopped } from "./invite-opt-out";
import { normalizeEmailLocale, type EmailLocale } from "./copy";

export type EmailTemplate =
  | { id: "invite"; props: InviteEmailProps }
  | { id: "vote_cast"; props: VoteCastEmailProps }
  | { id: "picks_added"; props: PicksAddedEmailProps }
  | { id: "trip_reminder"; props: TripReminderEmailProps }
  | { id: "trip_followup"; props: TripFollowupEmailProps }
  | { id: "trip_day_digest"; props: TripDayDigestEmailProps }
  | { id: "finish_trip"; props: FinishTripEmailProps }
  | { id: "feedback_outreach"; props: FeedbackOutreachEmailProps }
  | { id: "participant_plan"; props: ParticipantPlanEmailProps }
  | { id: "kept_plan"; props: ParticipantPlanEmailProps }
  | { id: "plan_reminder"; props: ParticipantPlanEmailProps };

/** Stable outcome shape. */
export interface SendOutcome {
  ok: boolean;
  /** What we did with this send attempt — drives email_log.status. */
  status:
    | "sent"
    | "skipped_no_key"
    | "skipped_disabled"
    | "skipped_suppressed"
    | "skipped_duplicate"
    | "failed";
  messageId?: string;
  error?: string;
  /**
   * True when the send went through but at least one email_log row failed
   * to persist (insert or final-status update). The transactional email is
   * still delivered — we never block a user-facing notification on logging
   * — but a reconciler should sweep the Resend audit log against email_log
   * to find these orphans. Set in the fail-open paths inside dispatchEmail.
   */
  needsReconciliation?: boolean;
}

/**
 * Best-effort Sentry capture. Lazily imported so a missing/failed Sentry
 * never breaks the email path. Mirrors the pattern in
 * lib/usage-limits/check.ts and lib/gemini.ts.
 */
function captureToSentry(
  err: unknown,
  context: { stage: string; recipient?: string; idempotencyKey?: string }
): void {
  import("@sentry/nextjs")
    .then((Sentry) => {
      Sentry.captureException?.(err, {
        tags: {
          source: "email/send",
          stage: context.stage,
        },
        extra: {
          recipient: context.recipient,
          idempotency_key: context.idempotencyKey,
        },
        level: "error",
      });
    })
    .catch(() => {
      /* Sentry not available — console.error is the fallback */
    });
}

interface DispatchOptions {
  /** Recipient email — lowercased + trimmed automatically. */
  recipientEmail: string;
  template: EmailTemplate;
  /**
   * For opt-out checks. If supplied, we look up the user's
   * notification_settings and apply the relevant per-type toggle.
   * Pass `null` for an address with no known account. An invitation
   * is then checked by address instead (./invite-opt-out).
   */
  recipientUserId: string | null;
  /**
   * The unsubscribe link of a recipient with no known account: a trip's guest
   * or an invited address (the row links in ./unsubscribe). Used only when
   * recipientUserId is null, as the footer link and the List-Unsubscribe
   * headers, the way an account's own link is.
   */
  guestUnsubscribeUrl?: string;
  /**
   * Stable identifier from the source event (e.g. notification.id,
   * trip_invite.id). Same key = same logical send = dedupe.
   */
  idempotencyKey?: string;
  /** Extra metadata persisted to email_log.metadata. */
  metadata?: Record<string, unknown>;
  /**
   * Recipient UI language for the rendered template + shell. When omitted,
   * dispatchEmail resolves it from the recipient's users.preferred_language
   * (if recipientUserId is set), falling back to English. Callers that
   * already know the locale (e.g. the trip-reminder cron) can pass it to
   * skip the lookup; transactional sends to non-users (invites) can pass
   * the sender's locale.
   */
  locale?: EmailLocale;
  /**
   * Optional last-line check on the RENDERED output, run after the template
   * is built and before anything is sent. Returning ok:false aborts the send
   * and records a `failed` row carrying `reason`.
   *
   * A callback rather than a check baked in here, because what makes an email
   * wrong is template-specific — the trip cron verifies that every enriched
   * line traces back to its own trip, which is meaningless for an invite.
   * dispatchEmail stays generic; the caller supplies the predicate.
   *
   * Runs on the already-rendered html/subject, so it costs no second render.
   */
  verify?: (rendered: {
    html: string;
    text: string;
    subject: string;
  }) => { ok: boolean; reason?: string };
}

export const NOTIFICATION_SETTING_KEY: Record<EmailTemplate["id"], string | null> = {
  // An invitation is sent by a person to an address, which may have no
  // account: no switch of its own. What stops it is checked by address
  // (invitesStopped in ./invite-opt-out).
  invite: null,
  // Vote-cast is collaboration — gated by emailNotifications + collabVotes
  vote_cast: "collabVotes",
  // Must-dos from someone going: collaboration, the same switch as votes.
  picks_added: "collabVotes",
  // Pre-trip cascade — gated by emailNotifications + tripReminders. The
  // tripReminders key is already populated at signup
  // (app/auth/callback/route.ts + app/[locale]/(app)/auth/signup/page.tsx);
  // we just honour it here. Read failure is fail-closed per cycle-7 #216.
  trip_reminder: "tripReminders",
  // Post-trip re-engagement — marketing, NOT transactional. Deliberately
  // a different key from trip_reminder: someone who opted into reminders
  // for a trip they booked has not thereby agreed to be marketed to
  // after it ends. Gating both on tripReminders would quietly convert a
  // transactional consent into a marketing one.
  trip_followup: "marketingNotifications",
  // In-trip day digest — transactional, same category as the pre-trip
  // cascade: the owner created the trip and is ON it. tripReminders, never
  // marketing (see 20260906160000).
  trip_day_digest: "tripReminders",
  // A nudge to an account that has no trip yet: marketing, not transactional.
  finish_trip: "marketingNotifications",
  // Feedback outreach is research/marketing — gated by emailNotifications +
  // marketingNotifications so an in-app marketing opt-out always suppresses
  // it. NOT transactional: the recipient didn't trigger this send.
  feedback_outreach: "marketingNotifications",
  // Asked for: sent when someone gives their address on a share link, to
  // that address. Its footer link stops this trip's emails to it.
  participant_plan: null,
  // Asked for: one email with a kept plan's link, to the address someone types.
  kept_plan: null,
  // Asked for with a tick: reminders before a kept plan's trip. The tick is a row in plan_reminders, and its footer
  // link deletes that row (lib/plans/plan-reminders.ts).
  plan_reminder: null,
};

/**
 * Per-template unsubscribe-key mapping. When we have a user_id AND the
 * unsubscribe secret is configured, the orchestrator mints a one-click
 * unsubscribe URL with this key and passes it into the template's
 * footer. Falsy = template doesn't get a tokenized link (still falls
 * back to /profile/notifications in the layout).
 */
const UNSUB_KEY: Record<EmailTemplate["id"], UnsubKey | null> = {
  invite: null, // the sender passes the invitation's link
  vote_cast: "collabVotes",
  picks_added: "collabVotes",
  trip_reminder: "tripReminders",
  trip_followup: "marketingNotifications",
  trip_day_digest: "tripReminders",
  finish_trip: "marketingNotifications",
  feedback_outreach: "marketingNotifications",
  participant_plan: null, // the sender passes the guest link
  kept_plan: null, // one email, with nothing after it to stop, or the reminders' link from the sender
  plan_reminder: null, // the sender passes the reminder's link
};

/**
 * Record an email held back because its reader said no. Audit only: a failed
 * insert must not turn an opt-out into a send.
 */
async function logDisabled(
  admin: ReturnType<typeof createAdminClient>,
  options: DispatchOptions,
  recipient: string
): Promise<void> {
  const { error } = await admin.from("email_log").insert({
    recipient_email: recipient,
    template_id: options.template.id,
    status: "skipped_disabled",
    idempotency_key: options.idempotencyKey ?? null,
    metadata: options.metadata ?? {},
  });
  if (!error) return;
  console.error("[email/send] skipped_disabled audit log insert failed", error);
  captureToSentry(error, {
    stage: "log_insert_skipped_disabled",
    recipient,
    idempotencyKey: options.idempotencyKey,
  });
}

/**
 * Dispatch one email. Renders, checks opt-out, logs, sends. Idempotent
 * across calls with the same idempotencyKey.
 */
export async function dispatchEmail(
  options: DispatchOptions
): Promise<SendOutcome> {
  const recipient = options.recipientEmail.trim().toLowerCase();
  const admin = createAdminClient();

  // 1. Idempotency check — if we already have a 'sent' or 'queued' row
  //    for this key, short-circuit. The partial unique index on
  //    email_log enforces this at the DB layer too; we check first to
  //    return the right outcome shape.
  if (options.idempotencyKey) {
    const { data: existing, error: idempErr } = await admin
      .from("email_log")
      .select("id, status, message_id")
      .eq("idempotency_key", options.idempotencyKey)
      .in("status", ["sent", "queued"])
      .maybeSingle();
    if (idempErr) {
      // FAIL CLOSED: if we can't confirm we haven't already sent, we must
      // not send again. Better to drop one transactional email than to
      // double-send (worse for deliverability reputation and user trust).
      console.error(
        "[email/send] idempotency read failed; refusing to send",
        idempErr
      );
      captureToSentry(idempErr, {
        stage: "idempotency_read",
        recipient,
        idempotencyKey: options.idempotencyKey,
      });
      return {
        ok: false,
        status: "failed",
        error: "idempotency check failed",
      };
    }
    if (existing) {
      return {
        ok: true,
        status: "skipped_duplicate",
        messageId: existing.message_id || undefined,
      };
    }
  }

  // 2. Suppression check — has this address previously bounced or
  //    complained? Never re-send to them.
  const { data: suppressed, error: suppErr } = await admin
    .from("email_log")
    .select("id")
    .eq("recipient_email", recipient)
    .in("status", ["bounced", "complained"])
    .limit(1);
  if (suppErr) {
    // FAIL CLOSED: if we can't confirm the address isn't suppressed, we
    // refuse to send. Sending to a known-bounced/complained address torches
    // sender reputation across the entire domain — far worse than dropping
    // a single transactional email.
    console.error(
      "[email/send] suppression read failed; refusing to send",
      suppErr
    );
    captureToSentry(suppErr, {
      stage: "suppression_read",
      recipient,
      idempotencyKey: options.idempotencyKey,
    });
    return {
      ok: false,
      status: "failed",
      error: "suppression check failed",
    };
  }
  if (suppressed && suppressed.length > 0) {
    const { error: suppInsErr } = await admin.from("email_log").insert({
      recipient_email: recipient,
      template_id: options.template.id,
      status: "skipped_suppressed",
      idempotency_key: options.idempotencyKey ?? null,
      metadata: options.metadata ?? {},
    });
    if (suppInsErr) {
      // Audit-only insert — we still report the skip. The actionable
      // outcome (didn't send) is unchanged.
      console.error(
        "[email/send] skipped_suppressed audit log insert failed",
        suppInsErr
      );
      captureToSentry(suppInsErr, {
        stage: "log_insert_skipped_suppressed",
        recipient,
        idempotencyKey: options.idempotencyKey,
      });
    }
    return { ok: true, status: "skipped_suppressed" };
  }

  // Recipient language for the rendered template + shell. Caller-provided
  // locale wins; otherwise we read users.preferred_language (folded into the
  // opt-out lookup below to avoid an extra round-trip), then fall back to en.
  let recipientLocale: EmailLocale | undefined = options.locale;

  // 3a. An invitation goes to an address, so what stops it is read by
  //     address: someone who said no to our emails doesn't get one because
  //     somebody else typed their address.
  if (options.template.id === "invite") {
    let stopped: boolean;
    try {
      stopped = await invitesStopped(admin, recipient);
    } catch (optOutErr) {
      // FAIL CLOSED, like the settings read below.
      captureToSentry(optOutErr, { stage: "invite_opt_out_read", recipient, idempotencyKey: options.idempotencyKey });
      return { ok: false, status: "failed", error: "invite_opt_out_read_failed" };
    }
    if (stopped) {
      await logDisabled(admin, options, recipient);
      return { ok: true, status: "skipped_disabled" };
    }
  }

  // 3b. Opt-out check for templates with a switch, when we have a recipient
  //     user.
  const settingKey = NOTIFICATION_SETTING_KEY[options.template.id];
  if (settingKey && options.recipientUserId) {
    const { data: prefs, error: prefsErr } = await admin
      .from("users")
      .select("notification_settings, preferred_language")
      .eq("id", options.recipientUserId)
      .maybeSingle();
    if (prefsErr) {
      // FAIL CLOSED: if we can't read the recipient's notification_settings,
      // we have no way to honor their opt-out. Sending anyway risks emailing
      // a user who has explicitly disabled this notification type — worse
      // for trust + GDPR/CASL than dropping a single notification email.
      console.error(
        "[email/send] notification_settings read failed; refusing to send",
        prefsErr
      );
      captureToSentry(prefsErr, {
        stage: "notification_settings_read",
        recipient,
        idempotencyKey: options.idempotencyKey,
      });
      return {
        ok: false,
        status: "failed",
        error: "notification_settings_read_failed",
      };
    }
    if (!recipientLocale) {
      recipientLocale = normalizeEmailLocale(
        (prefs as { preferred_language?: unknown } | null)?.preferred_language
      );
    }
    const ns = (prefs?.notification_settings ?? {}) as Record<string, unknown>;
    const emailMaster = ns.emailNotifications;
    const perType = ns[settingKey];
    const optedOut = emailMaster === false || perType === false;
    if (optedOut) {
      await logDisabled(admin, options, recipient);
      return { ok: true, status: "skipped_disabled" };
    }
  }

  // 4. Render the template. If this send is opt-out-able and we have
  //    both a user id and a configured unsubscribe secret, mint a one-
  //    click unsubscribe URL and inject it into the template props.
  let html: string;
  let text: string;
  let subject: string;
  try {
    let template = options.template;
    const unsubKey = UNSUB_KEY[options.template.id];
    if (
      unsubKey &&
      options.recipientUserId &&
      process.env.EMAIL_UNSUBSCRIBE_SECRET
    ) {
      try {
        const unsubscribeUrl = buildUnsubscribeUrl(
          options.recipientUserId,
          unsubKey
        );
        // Re-typed cast: we know the template props include
        // unsubscribeUrl (optional) for both currently-supported ids.
        template = {
          ...options.template,
          props: { ...options.template.props, unsubscribeUrl },
        } as EmailTemplate;
      } catch (signErr) {
        // Secret was set but signing threw — log and continue without
        // the tokenized URL (falls back to /profile/notifications).
        console.warn(
          "[email/send] unsubscribe URL mint failed, using fallback:",
          signErr instanceof Error ? signErr.message : signErr
        );
      }
    } else if (!options.recipientUserId && options.guestUnsubscribeUrl) {
      template = {
        ...options.template,
        props: { ...options.template.props, unsubscribeUrl: options.guestUnsubscribeUrl },
      } as EmailTemplate;
    }

    // Inject the resolved recipient locale so the template + shared shell
    // (EmailLayout) render in the right language. Defaults to English.
    template = {
      ...template,
      props: { ...template.props, locale: recipientLocale ?? "en" },
    } as EmailTemplate;

    const rendered = await renderTemplate(template);
    html = rendered.html;
    text = rendered.text;
    subject = rendered.subject;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Template render failed";
    const { error: failInsErr } = await admin.from("email_log").insert({
      recipient_email: recipient,
      template_id: options.template.id,
      status: "failed",
      error: msg.slice(0, 500),
      idempotency_key: options.idempotencyKey ?? null,
      metadata: options.metadata ?? {},
    });
    if (failInsErr) {
      // The send already failed (render error) — we just couldn't audit
      // the failure. Surface to Sentry so we still see render failures
      // even when the audit table is sick.
      console.error(
        "[email/send] failed-template audit log insert failed",
        failInsErr
      );
      captureToSentry(failInsErr, {
        stage: "log_insert_failed_render",
        recipient,
        idempotencyKey: options.idempotencyKey,
      });
    }
    return { ok: false, status: "failed", error: msg };
  }

  // 4b. Last-line check on the rendered output, before anything leaves.
  //
  // Same contract as assertTranslated in the reminder cron, generalised: an
  // email that is provably wrong is held back as `failed` rather than
  // delivered. The row stays visible with its reason and can be retried once
  // the cause is fixed; a delivered email cannot be recalled.
  if (options.verify) {
    let verdict: { ok: boolean; reason?: string };
    try {
      verdict = options.verify({ html, text, subject });
    } catch (err) {
      // A throwing verifier must not become a silent bypass. Treat it as a
      // failure — the whole point is to fail closed.
      verdict = {
        ok: false,
        reason: `verify threw: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (!verdict.ok) {
      const reason = (verdict.reason ?? "verification failed").slice(0, 500);
      console.error("[email/send] refusing to send — verification failed", {
        template: options.template.id,
        idempotencyKey: options.idempotencyKey,
        reason,
      });
      const { error: vInsErr } = await admin.from("email_log").insert({
        recipient_email: recipient,
        template_id: options.template.id,
        status: "failed",
        error: reason,
        idempotency_key: options.idempotencyKey ?? null,
        metadata: { ...(options.metadata ?? {}), verification_failed: true },
      });
      if (vInsErr) {
        console.error("[email/send] verification-failure log insert failed", vInsErr);
        captureToSentry(vInsErr, {
          stage: "log_insert_verification_failed",
          recipient,
          idempotencyKey: options.idempotencyKey,
        });
      }
      return { ok: false, status: "failed", error: reason };
    }
  }

  // 5. Insert 'queued' row before sending — gives us the row id to
  //    update with the messageId after the send returns.
  //
  //    If this insert fails, we proceed with the send anyway (transactional
  //    email is more valuable than the audit trail) but stamp the outcome
  //    with needsReconciliation so a sweeper can match Resend's record of
  //    the send back to email_log.
  const { data: logRow, error: queuedInsErr } = await admin
    .from("email_log")
    .insert({
      recipient_email: recipient,
      template_id: options.template.id,
      status: "queued",
      idempotency_key: options.idempotencyKey ?? null,
      metadata: options.metadata ?? {},
    })
    .select("id")
    .single();
  let needsReconciliation = false;
  if (queuedInsErr) {
    console.error(
      "[email/send] queued log insert failed; sending without audit row",
      queuedInsErr
    );
    captureToSentry(queuedInsErr, {
      stage: "log_insert_queued",
      recipient,
      idempotencyKey: options.idempotencyKey,
    });
    needsReconciliation = true;
  }

  // 6. Actually send. The client gracefully skips when RESEND_API_KEY
  //    is missing; we record that outcome distinctly.
  //
  //    RFC 8058 List-Unsubscribe headers — when we have a tokenized URL,
  //    we advertise one-click unsubscribe. Gmail Postmaster checks for
  //    these on bulk senders; their absence on marketing mail demotes
  //    inbox placement.
  const headers: Record<string, string> = {};
  const unsubKeyForHeaders = UNSUB_KEY[options.template.id];
  if (
    unsubKeyForHeaders &&
    options.recipientUserId &&
    process.env.EMAIL_UNSUBSCRIBE_SECRET
  ) {
    try {
      const unsubscribeUrl = buildUnsubscribeUrl(
        options.recipientUserId,
        unsubKeyForHeaders
      );
      headers["List-Unsubscribe"] = `<${unsubscribeUrl}>`;
      headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
    } catch {
      // Skip the header if signing fails — never block the send.
    }
  } else if (!options.recipientUserId && options.guestUnsubscribeUrl) {
    headers["List-Unsubscribe"] = `<${options.guestUnsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  // Feedback-outreach is a founder feedback ask; it lands in Primary (not
  // Promotions) far more often sent from a person with a real Reply-To than
  // from the transactional noreply@ sender. Opt-in via env so it never touches
  // transactional mail and falls back to the standard sender when unset.
  const isFeedbackOutreach = options.template.id === "feedback_outreach";
  const result = await sendEmail({
    to: recipient,
    subject,
    html,
    text,
    from: isFeedbackOutreach ? process.env.FEEDBACK_OUTREACH_FROM || undefined : undefined,
    replyTo: isFeedbackOutreach ? process.env.FEEDBACK_OUTREACH_REPLY_TO || undefined : undefined,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    tags: [{ name: "template", value: options.template.id }],
  });

  // 7. Update the log row with the final status. If the queued insert
  //    failed earlier, logRow is undefined — we still report the true
  //    send outcome to the caller (the send already happened or didn't,
  //    independent of the audit row). The outcome is stamped with
  //    needsReconciliation so an out-of-band sweeper can stitch the
  //    Resend audit trail back to email_log.
  if (result.ok && result.skipped === "no_key") {
    if (logRow?.id) {
      const { error: updErr } = await admin
        .from("email_log")
        .update({ status: "skipped_no_key" })
        .eq("id", logRow.id);
      if (updErr) {
        console.error(
          "[email/send] skipped_no_key log update failed",
          updErr
        );
        captureToSentry(updErr, {
          stage: "log_update_skipped_no_key",
          recipient,
          idempotencyKey: options.idempotencyKey,
        });
        needsReconciliation = true;
      }
    }
    return {
      ok: true,
      status: "skipped_no_key",
      ...(needsReconciliation ? { needsReconciliation: true } : {}),
    };
  }

  if (result.ok) {
    if (logRow?.id) {
      const { error: updErr } = await admin
        .from("email_log")
        .update({
          status: "sent",
          sent_at: new Date().toISOString(),
          message_id: result.messageId ?? null,
        })
        .eq("id", logRow.id);
      if (updErr) {
        // The email already went out. We just can't mark it 'sent' in our
        // audit table. Stamp needsReconciliation so a sweeper can correct
        // the log from Resend's event stream.
        console.error(
          "[email/send] sent log update failed; email already delivered",
          updErr
        );
        captureToSentry(updErr, {
          stage: "log_update_sent",
          recipient,
          idempotencyKey: options.idempotencyKey,
        });
        needsReconciliation = true;
      }
    }
    return {
      ok: true,
      status: "sent",
      messageId: result.messageId,
      ...(needsReconciliation ? { needsReconciliation: true } : {}),
    };
  }

  // Send failed.
  if (logRow?.id) {
    const { error: updErr } = await admin
      .from("email_log")
      .update({
        status: "failed",
        error: (result.error ?? "send failed").slice(0, 500),
      })
      .eq("id", logRow.id);
    if (updErr) {
      console.error(
        "[email/send] failed log update failed",
        updErr
      );
      captureToSentry(updErr, {
        stage: "log_update_failed",
        recipient,
        idempotencyKey: options.idempotencyKey,
      });
      needsReconciliation = true;
    }
  }

  return {
    ok: false,
    status: "failed",
    error: result.error ?? "send failed",
    ...(needsReconciliation ? { needsReconciliation: true } : {}),
  };
}

/**
 * Render a template to HTML + text + subject. Subject is template-specific
 * and built from the props (e.g. invite subject includes the destination
 * name to feel personal).
 */
async function renderTemplate(
  template: EmailTemplate
): Promise<{ html: string; text: string; subject: string }> {
  switch (template.id) {
    case "invite": {
      const html = await render(InviteEmail(template.props));
      const text = inviteEmailText(template.props);
      const subject = inviteSubject(
        template.props.inviterName,
        template.props.tripDestination,
        template.props.locale
      );
      return { html, text, subject };
    }
    case "vote_cast": {
      const html = await render(VoteCastEmail(template.props));
      const text = voteCastEmailText(template.props);
      const subject = voteCastSubject(
        template.props.tripDestination,
        template.props.locale
      );
      return { html, text, subject };
    }
    case "picks_added": {
      const html = await render(PicksAddedEmail(template.props));
      const text = picksAddedEmailText(template.props);
      const subject = picksAddedSubject(template.props.tripDestination, template.props.locale);
      return { html, text, subject };
    }
    case "trip_reminder": {
      // The cron route resolves the slot-specific subject in the
      // recipient's locale and passes it via props.heading — we mirror
      // it as the subject so the email subject + heading stay in sync.
      const html = await render(TripReminderEmail(template.props));
      const text = tripReminderEmailText(template.props);
      // Shared with the audit and review scripts — see tripReminderSubject
      // for why the destination is not always appended.
      const subject = tripReminderSubject(template.props);
      return { html, text, subject };
    }
    case "trip_followup": {
      // Subject mirrors the heading (already a full sentence in every
      // locale). No "— {destination}" suffix, unlike trip_reminder: see
      // tripFollowupSubject for why.
      const html = await render(TripFollowupEmail(template.props));
      const text = tripFollowupEmailText(template.props);
      const subject = tripFollowupSubject({
        heading: template.props.heading,
        destination: template.props.destination,
        slot: template.props.slot,
      });
      return { html, text, subject };
    }
    case "trip_day_digest": {
      // "Tomorrow: Day 3 — Lisbon". Same destination-dedupe rule as the
      // pre-trip reminder subject.
      const html = await render(TripDayDigestEmail(template.props));
      const text = tripDayDigestEmailText(template.props);
      const subject = tripDayDigestSubject({
        heading: template.props.heading,
        destination: template.props.destination,
      });
      return { html, text, subject };
    }
    case "finish_trip": {
      const html = await render(FinishTripEmail(template.props));
      const text = finishTripEmailText(template.props);
      const subject = finishTripSubject(template.props);
      return { html, text, subject };
    }
    case "feedback_outreach": {
      const html = await render(FeedbackOutreachEmail(template.props));
      const text = feedbackOutreachEmailText(template.props);
      const subject = feedbackOutreachSubject(
        template.props.locale,
        template.props.firstName
      );
      return { html, text, subject };
    }
    case "participant_plan":
    case "kept_plan":
    case "plan_reminder": {
      const html = await render(ParticipantPlanEmail(template.props));
      const text = participantPlanEmailText(template.props);
      const subject = participantPlanSubject(template.props);
      return { html, text, subject };
    }
  }
}
