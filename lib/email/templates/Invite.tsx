/**
 * Invite-to-trip email.
 *
 * Sent when a user invites a collaborator by email address via the
 * ShareAndInviteModal → POST /api/trips/[id]/invites with `recipient_email`.
 *
 * Always transactional (user explicitly initiated). No opt-out check —
 * receiving an invite is by definition triggered by the recipient being
 * named.
 */

import { Button, Heading, Section, Text } from "@react-email/components";
import { EmailLayout, footerLinksText } from "./_layout";
import { inviteCopy, layoutCopy, type EmailLocale } from "../copy";
import { h1, leadText, bodyText, linkText, button } from "./_styles";

export interface InviteEmailProps {
  inviterName: string;
  tripTitle: string;
  tripDestination: string;
  tripDates?: string; // pre-formatted "Sep 1 – Sep 7, 2026"
  role: "editor" | "voter" | "viewer";
  /** Pre-built absolute URL to /invite/[token]. */
  inviteUrl: string;
  /** Optional personal note from the inviter (max ~500 chars). */
  message?: string;
  /**
   * The signed link that stops invitations to this address
   * (buildInviteUnsubscribeUrl in ../unsubscribe), passed by the invite route.
   * Without one the footer links to the settings page.
   */
  unsubscribeUrl?: string;
  /** Recipient UI language — localizes the shared shell. */
  locale?: EmailLocale;
}

/** The invited person's footer: why they got this, and the link that stops it when there is one. */
function invitedFooter(locale: EmailLocale, unsubscribeUrl: string | undefined) {
  const t = layoutCopy[locale];
  return { reason: t.footerReasonInvited, link: unsubscribeUrl ? t.unsubscribe : t.manage };
}

export default function InviteEmail({
  inviterName,
  tripTitle,
  tripDestination,
  tripDates,
  role,
  inviteUrl,
  message,
  unsubscribeUrl,
  locale = "en",
}: InviteEmailProps) {
  const t = inviteCopy[locale];
  const preview = t.subject(inviterName, tripDestination);

  return (
    <EmailLayout
      preview={preview}
      unsubscribeUrl={unsubscribeUrl}
      locale={locale}
      footerCopy={invitedFooter(locale, unsubscribeUrl)}
    >
      <Heading as="h1" style={h1}>
        {t.heading(inviterName)}
      </Heading>

      <Text style={leadText}>
        {tripTitle ? `"${tripTitle}"` : tripDestination}
        {tripDates ? ` — ${tripDates}` : ""}
      </Text>

      {message && (
        <Section style={messageBox}>
          <Text style={messageText}>“{message}”</Text>
          <Text style={messageAttribution}>— {inviterName}</Text>
        </Section>
      )}

      <Text style={bodyText}>{t.roleDescription[role]}</Text>

      <Section style={{ textAlign: "center", margin: "32px 0" }}>
        <Button href={inviteUrl} style={button}>
          {t.cta}
        </Button>
      </Section>

      <Text style={smallText}>
        {t.copyLink}{" "}
        <span style={linkText}>{inviteUrl}</span>
      </Text>
    </EmailLayout>
  );
}

/**
 * Plain-text fallback. Hand-written rather than auto-derived because the
 * stripped HTML loses too much structure. Sent to spam-filter-conservative
 * clients (Outlook 2007, some corporate gateways) and rendered as the
 * accessible alt.
 */
export function inviteEmailText(props: InviteEmailProps): string {
  const locale = props.locale ?? "en";
  const t = inviteCopy[locale];
  const lines = [
    t.heading(props.inviterName),
    "",
    `Trip: ${props.tripTitle || props.tripDestination}`,
    props.tripDates ? `Dates: ${props.tripDates}` : "",
    `${props.role} — ${t.roleDescription[props.role]}`,
    "",
    props.message ? `${props.inviterName}:` : "",
    props.message ? `  "${props.message}"` : "",
    props.message ? "" : "",
    `${t.cta}: ${props.inviteUrl}`,
    "",
    "—",
    `MonkeyTravel · ${layoutCopy[locale].tagline}`,
    ...footerLinksText({ ...props, footerCopy: invitedFooter(locale, props.unsubscribeUrl) }),
  ];
  return lines.filter((l) => l !== undefined).join("\n");
}

/** Localized subject line. */
export function inviteSubject(
  inviterName: string,
  destination: string,
  locale: EmailLocale = "en"
): string {
  return inviteCopy[locale].subject(inviterName, destination);
}

// Inline styles
const smallText: React.CSSProperties = {
  fontSize: "12px",
  color: "#888888",
  lineHeight: 1.5,
  margin: "16px 0 0",
  wordBreak: "break-all",
};

const messageBox: React.CSSProperties = {
  backgroundColor: "#FFFAF5",
  borderLeft: "3px solid #FF6B6B",
  borderRadius: "4px",
  padding: "16px 20px",
  margin: "20px 0",
};

const messageText: React.CSSProperties = {
  fontSize: "15px",
  fontStyle: "italic",
  color: "#444444",
  lineHeight: 1.6,
  margin: "0 0 8px",
};

const messageAttribution: React.CSSProperties = {
  fontSize: "13px",
  color: "#888888",
  margin: 0,
};

