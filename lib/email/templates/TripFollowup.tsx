/**
 * Post-trip re-engagement email (Loop 2).
 *
 * Sent from the daily cron (app/api/cron/scheduled-notifications) at
 * end_date +3d / +21d / +45d, plus a one-time `followup_dormant` slot for
 * users who had already gone quiet before this existed.
 *
 * HOW THIS DIFFERS FROM TripReminder
 * ----------------------------------
 * 1. Consent. Pre-trip reminders are transactional — the recipient made
 *    the trip and asked to be reminded. These are marketing: nobody
 *    triggered them. Gated on marketingNotifications via
 *    NOTIFICATION_SETTING_KEY['trip_followup'] in lib/email/send.ts.
 * 2. No emoji. The reminder family leads each heading with one (🎒 🛂 ☀️).
 *    That register is wrong here: "Last one from us" with a cheerful
 *    glyph reads as tone-deaf, and mixing emoji/no-emoji inside one
 *    sequence looks like a bug. The whole family goes without.
 * 3. A visible end. The final slot states plainly that it is the last
 *    email in the sequence. Saying so is what makes the promise real,
 *    and it measurably beats a silent stop for complaint rate.
 *
 * String-prop-only, like TripReminder: the cron resolves every piece of
 * copy in the recipient's locale and passes it in, so this file stays
 * trivially snapshot-testable and carries no i18n of its own.
 */

import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, footerLinksText } from "./_layout";
import { ContextBlocks, contextBlocksText } from "./_context-blocks";
import type { ContextBlock } from "../trip-context";
import { layoutCopy, type EmailLocale } from "../copy";
import { h1, leadText, bodyText, button } from "./_styles";

/**
 * Slot discriminator. Matches the CHECK constraint in
 * supabase/migrations/20260827130000_post_trip_followups.sql.
 */
export type TripFollowupSlot =
  | "followup_return_3d"
  | "followup_next_21d"
  | "followup_final_45d"
  | "followup_dormant";

/** Slots that terminate the sequence — these carry the closing note. */
export const TERMINAL_FOLLOWUP_SLOTS: ReadonlySet<TripFollowupSlot> = new Set([
  "followup_next_21d",
  "followup_final_45d",
  "followup_dormant",
]);

export interface TripFollowupEmailProps {
  slot: TripFollowupSlot;
  /** Trip's destination (e.g. "Lisbon"). Falls back to the trip title. */
  destination: string;
  /** Pre-translated short heading. Slot-specific. */
  heading: string;
  /** Pre-translated lead paragraph. Slot-specific. */
  body: string;
  /** Pre-translated CTA label. Slot-specific. */
  ctaLabel: string;
  /** Where the CTA goes — the saved trip, or the wizard. Cron decides. */
  ctaUrl: string;
  /** The other answer beside the CTA, when the email asks a question. */
  secondCta?: { label: string; url: string };
  /**
   * Pre-translated "this is the last email in this sequence" line. Only
   * supplied for terminal slots; omitted elsewhere.
   */
  finalNote?: string;
  /** Optional pre-built HMAC unsubscribe URL (key='marketingNotifications'). */
  unsubscribeUrl?: string;
  /** Recipient UI language — localizes the shared shell. */
  locale?: EmailLocale;
  /**
   * Per-trip enrichment. Only followup_return_3d populates this (with the
   * trip's highlights) — the later slots stay bare on purpose, because a
   * recap of a trip six weeks gone works against "we won't keep nudging".
   */
  contextBlocks?: ContextBlock[];
}

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://monkeytravel.app";

export default function TripFollowupEmail({
  slot,
  destination,
  heading,
  body,
  ctaLabel,
  ctaUrl,
  secondCta,
  finalNote,
  unsubscribeUrl,
  locale = "en",
  contextBlocks,
}: TripFollowupEmailProps) {
  const isTerminal = TERMINAL_FOLLOWUP_SLOTS.has(slot);

  return (
    <EmailLayout
      preview={`${heading} — ${destination}`}
      unsubscribeUrl={unsubscribeUrl ?? `${APP_URL}/profile/notifications`}
      locale={locale}
    >
      <Heading as="h1" style={h1}>
        {heading}
      </Heading>

      <Text style={leadText}>{destination}</Text>

      <Text style={bodyText}>{body}</Text>

      <ContextBlocks blocks={contextBlocks} />

      <Section style={{ textAlign: "center", margin: "32px 0" }}>
        {secondCta ? (
          // Two answers to one question, so neither looks like the right one.
          <>
            <Button href={ctaUrl} style={answerButton}>
              {ctaLabel}
            </Button>
            <Button href={secondCta.url} style={answerButton}>
              {secondCta.label}
            </Button>
          </>
        ) : (
          <Button href={ctaUrl} style={button}>
            {ctaLabel}
          </Button>
        )}
      </Section>

      {isTerminal && finalNote ? (
        <Text style={finalNoteText}>{finalNote}</Text>
      ) : null}
    </EmailLayout>
  );
}

/**
 * Plain-text fallback. Hand-built rather than derived from the HTML,
 * matching tripReminderEmailText — stripped markup loses the structure
 * that makes the short version readable.
 */
export function tripFollowupEmailText(props: TripFollowupEmailProps): string {
  const lines = [
    props.heading,
    "",
    props.destination,
    "",
    props.body,
    ...contextBlocksText(props.contextBlocks),
    "",
    `${props.ctaLabel}: ${props.ctaUrl}`,
    ...(props.secondCta ? [`${props.secondCta.label}: ${props.secondCta.url}`] : []),
  ];

  if (TERMINAL_FOLLOWUP_SLOTS.has(props.slot) && props.finalNote) {
    lines.push("", props.finalNote);
  }

  lines.push(
    "",
    "—",
    `MonkeyTravel · ${layoutCopy[props.locale ?? "en"].tagline}`,
    ...footerLinksText(props)
  );

  return lines.join("\n");
}

/**
 * Subject line. The heading already reads as a subject in every locale
 * ("How was Lisbon?", "Thinking about the next one?"), so we mirror it —
 * same approach as trip_reminder, which keeps subject and first line in
 * sync so the inbox preview never contradicts the open.
 *
 * Unlike trip_reminder we do NOT append "— {destination}": these
 * headings either already name the destination or deliberately don't,
 * and bolting it on turns "Last one from us" into something that reads
 * like an automated report.
 */
export function tripFollowupSubject(props: {
  heading: string;
  destination: string;
  slot: TripFollowupSlot;
}): string {
  return props.heading;
}

// This email's own inline styles; the shared ones are in ./_styles.

/** Side by side when they fit, stacked with a gap when they don't. */
const answerButton: React.CSSProperties = {
  ...button,
  margin: "4px",
};

const finalNoteText: React.CSSProperties = {
  fontSize: "14px",
  color: "#777777",
  lineHeight: 1.5,
  margin: "24px 0 0",
  fontStyle: "italic",
};
