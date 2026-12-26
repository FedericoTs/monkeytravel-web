/** @vitest-environment jsdom */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enCommon from "@/messages/en/common.json";
import { withCredit } from "@/lib/images/wikimedia-credit";

/** The invite page's cover credits a Wikimedia photo where it shows; a stock photo needs none. */

vi.mock("@/lib/i18n/routing", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));

import InviteAcceptClient from "./InviteAcceptClient";

const props = (coverImageUrl: string | null) => ({
  invite: { token: "tok", role: "editor" as const, expiresAt: "2036-01-01T00:00:00Z", message: null },
  trip: {
    id: "trip-1",
    title: "Lisbon",
    description: null,
    coverImageUrl,
    startDate: "2026-11-24",
    endDate: "2026-11-25",
    durationDays: 2,
    destination: "Lisbon",
    collaboratorCount: 3,
  },
  owner: { displayName: "Ana", avatarUrl: null },
  inviter: null,
});

const page = (coverImageUrl: string | null) =>
  render(
    <NextIntlClientProvider locale="en" messages={{ common: enCommon }}>
      <InviteAcceptClient {...props(coverImageUrl)} />
    </NextIntlClientProvider>,
  );

describe("invite page cover", () => {
  it("credits a Wikimedia cover: its author linked to its page, its licence to the licence", () => {
    page(withCredit("/api/images/wikimedia/0123456789abcdef0123-1920.jpg", { author: "A. Photographer", license: "CC BY-SA 2.0", file: "Belém Tower.jpg" }));
    expect(screen.getByRole("link", { name: "A. Photographer" }).getAttribute("href")).toBe("https://commons.wikimedia.org/wiki/File:Bel%C3%A9m_Tower.jpg");
    expect(screen.getByRole("link", { name: "CC BY-SA 2.0" }).getAttribute("href")).toBe("https://creativecommons.org/licenses/by-sa/2.0/");
  });

  it("credits nothing on a stock cover", () => {
    const { container } = page("https://images.pexels.com/photos/1/a.jpeg");
    expect(container.querySelector('a[href*="wikimedia.org"], a[href*="creativecommons.org"]')).toBeNull();
  });
});
