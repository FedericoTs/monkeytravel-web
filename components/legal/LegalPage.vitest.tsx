import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { legalMetadata, LegalPage } from "./LegalPage";

/** The privacy policy and the terms open in the reader's language, and a translation leads to the text that applies. */

vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, locale, children, ...rest }: { href: string; locale?: string; children: ReactNode }) => (
    <a data-in-app href={locale ? `${locale}:${href}` : href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));

afterEach(cleanup);

const at = (locale: string) => ({ params: Promise.resolve({ locale }) });

describe("a legal page", () => {
  it.each([
    ["es", "privacy", "Política de Privacidad", /se aplica la versión en inglés/, "Leer la versión en inglés", "Última actualización: 29 de diciembre de 2026"],
    ["it", "privacy", "Informativa sulla Privacy", /vale la versione inglese/, "Leggi la versione inglese", "Ultimo aggiornamento: 29 dicembre 2026"],
    ["pt", "terms", "Termos de Serviço", /vale a versão em inglês/, "Ler a versão em inglês", "Última atualização: 28 de novembro de 2025"],
  ] as const)("%s/%s is translated and links to the English text", async (locale, doc, title, note, link, updated) => {
    render(await LegalPage({ doc, ...at(locale) }));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
    expect(screen.getByText(note)).toBeTruthy();
    expect(screen.getByRole("link", { name: link }).getAttribute("href")).toBe(`en:/${doc}`);
    expect(screen.getByText(updated)).toBeTruthy();
  });

  it("in English there's no word about a translation", async () => {
    render(await LegalPage({ doc: "terms", ...at("en") }));
    expect(screen.getByText("Last updated: November 28, 2025")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /version/i })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Home" }).getAttribute("href")).toBe("/");
  });

  it("shows labels in bold and addresses as links", async () => {
    render(await LegalPage({ doc: "privacy", ...at("en") }));
    const resend = screen.getByText("Resend:").closest("li")!;
    expect(screen.getByText("Resend:").tagName).toBe("STRONG");
    expect(within(resend).getByRole("link").getAttribute("href")).toBe("https://resend.com/legal/privacy-policy");
    expect(screen.getAllByRole("link", { name: "privacy@monkeytravel.app" })[0].getAttribute("href")).toBe("mailto:privacy@monkeytravel.app");
    const home = screen.getByRole("link", { name: "monkeytravel.app" });
    expect(home.getAttribute("href")).toBe("/");
    expect(home.hasAttribute("data-in-app")).toBe(true);
    expect(within(resend).getByRole("link").hasAttribute("data-in-app")).toBe(false);
    expect(screen.getByRole("heading", { level: 3, name: "3.1 Emails We Send You" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\*\*|\]\(/);
  });

  it("each language is its own page for search, and knows the others", async () => {
    const meta = await legalMetadata("privacy")(at("it"));
    expect(meta.title).toBe("Informativa sulla Privacy");
    expect(meta.description).toMatch(/dati personali/);
    expect(meta.alternates?.canonical).toBe("https://monkeytravel.app/it/privacy");
    expect(meta.alternates?.languages).toMatchObject({
      en: "https://monkeytravel.app/privacy",
      es: "https://monkeytravel.app/es/privacy",
      pt: "https://monkeytravel.app/pt/privacy",
      "x-default": "https://monkeytravel.app/privacy",
    });
  });
});
