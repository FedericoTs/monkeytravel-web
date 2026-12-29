import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import { EmailLayout, footerLinks, footerLinksText } from "./_layout";

/**
 * Every email says which language it is written in, so a screen reader reads an
 * Italian email with Italian sounds and a mail app offers translation the right way.
 */
describe("the email's language", () => {
  it("is the one it is written in", async () => {
    for (const locale of ["en", "es", "it", "pt"] as const) {
      const html = await render(EmailLayout({ preview: "Hello", locale, children: null }));
      expect(html, locale).toMatch(new RegExp(`<html[^>]* lang="${locale}"`));
    }
  });

  it("is English when none is given", async () => {
    const html = await render(EmailLayout({ preview: "Hello", children: null }));
    expect(html).toMatch(/<html[^>]* lang="en"/);
  });
});

/**
 * The footer's way out says what it does. A link that stops the email reads
 * "Unsubscribe", with the settings page beside it for someone with an account.
 */
describe("the footer's links", () => {
  const STOP = "https://monkeytravel.app/unsubscribe?token=abc.def";
  const SETTINGS = "https://monkeytravel.app/profile/notifications";

  it("unsubscribes in every language, then offers the settings", () => {
    const words = { en: "Unsubscribe", es: "Darse de baja", it: "Annulla iscrizione", pt: "Cancelar inscrição" } as const;
    for (const locale of ["en", "es", "it", "pt"] as const) {
      const links = footerLinks({ unsubscribeUrl: STOP, locale });
      expect(links.map((l) => l.url), locale).toEqual([STOP, SETTINGS]);
      expect(links[0].label, locale).toBe(words[locale]);
      expect(links[1].label, locale).not.toBe(words[locale]);
    }
  });

  it("doesn't call the settings page an unsubscribe", () => {
    for (const unsubscribeUrl of [undefined, SETTINGS]) {
      expect(footerLinks({ unsubscribeUrl })).toEqual([{ label: "Manage preferences", url: SETTINGS }]);
    }
  });

  it("keeps the link a broadcast's provider fills in", () => {
    expect(footerLinks({ unsubscribeUrl: "{{{RESEND_UNSUBSCRIBE_URL}}}" })[0]).toEqual({
      label: "Unsubscribe",
      url: "{{{RESEND_UNSUBSCRIBE_URL}}}",
    });
  });

  it("shows someone with no account their own link alone", () => {
    const footerCopy = { reason: "You said you are going.", link: "Stop these emails" };
    expect(footerLinks({ unsubscribeUrl: STOP, footerCopy })).toEqual([{ label: "Stop these emails", url: STOP }]);
  });

  it("are the same in the HTML and the plain text", async () => {
    const html = await render(EmailLayout({ preview: "Hello", unsubscribeUrl: STOP, children: null }));
    expect(html).toContain(`href="${STOP}"`);
    expect(html).toContain(`href="${SETTINGS}"`);
    expect(html).toContain(">Unsubscribe</a>");
    expect(footerLinksText({ unsubscribeUrl: STOP })).toEqual([`Unsubscribe: ${STOP}`, `Manage preferences: ${SETTINGS}`]);
  });
});
