import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Before making an account, people read that we'll email them, how to stop it,
 * and where the terms and the privacy policy are, in their language.
 */

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/i18n/routing", () => ({
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {} }) }));
vi.mock("@/components/auth/OAuthButtons", () => ({ OAuthButtons: () => null }));

afterEach(cleanup);

describe("the sign-up page", () => {
  it.each([
    ["en", /email you reminders.*unsubscribe at any time/, "Terms of Service", "Privacy Policy"],
    ["es", /recordatorios.*darte de baja cuando quieras/, "Términos de Servicio", "Política de Privacidad"],
    ["it", /promemoria.*annullare l’iscrizione quando vuoi/, "Termini di Servizio", "Informativa sulla Privacy"],
    ["pt", /lembretes.*cancelar a inscrição quando quiser/, "Termos de Serviço", "Política de Privacidade"],
  ] as const)("%s: says we'll email, how to stop, and links to the terms and the privacy policy", async (locale, words, terms, privacy) => {
    const auth = (await import(`@/messages/${locale}/auth.json`)).default;
    const { default: SignupPage } = await import("./signup/page");
    render(
      <NextIntlClientProvider locale={locale} messages={{ auth }}>
        <SignupPage />
      </NextIntlClientProvider>
    );
    const link = await screen.findByRole("link", { name: privacy });
    expect(link.getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: terms }).getAttribute("href")).toBe("/terms");
    expect(link.closest("p")?.textContent).toMatch(words);
  });
});
