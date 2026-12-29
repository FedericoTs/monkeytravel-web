import type { LegalText } from "./types";
import { privacyEn } from "./privacy/en";
import { privacyEs } from "./privacy/es";
import { privacyIt } from "./privacy/it";
import { privacyPt } from "./privacy/pt";
import { termsEn } from "./terms/en";
import { termsEs } from "./terms/es";
import { termsIt } from "./terms/it";
import { termsPt } from "./terms/pt";

export type LegalLocale = "en" | "es" | "it" | "pt";
export type LegalDocument = "privacy" | "terms";

/** `updated` is the day the wording last changed, the same in every language. */
export const LEGAL: Record<LegalDocument, { path: string; updated: string; text: Record<LegalLocale, LegalText> }> = {
  privacy: {
    path: "/privacy",
    updated: "2026-12-29",
    text: { en: privacyEn, es: privacyEs, it: privacyIt, pt: privacyPt },
  },
  terms: {
    path: "/terms",
    updated: "2025-11-28",
    text: { en: termsEn, es: termsEs, it: termsIt, pt: termsPt },
  },
};

/** The words around the text. `translation` is null in English, which is the text that applies. */
export const LEGAL_WORDS: Record<
  LegalLocale,
  { back: string; updated: string; translation: { note: string; link: string } | null }
> = {
  en: { back: "Back to Home", updated: "Last updated", translation: null },
  es: {
    back: "Volver al inicio",
    updated: "Última actualización",
    translation: {
      note: "Esta es una traducción del texto en inglés. Si hay diferencias, se aplica la versión en inglés.",
      link: "Leer la versión en inglés",
    },
  },
  it: {
    back: "Torna alla home",
    updated: "Ultimo aggiornamento",
    translation: {
      note: "Questa è una traduzione del testo inglese. In caso di differenze, vale la versione inglese.",
      link: "Leggi la versione inglese",
    },
  },
  pt: {
    back: "Voltar ao início",
    updated: "Última atualização",
    translation: {
      note: "Esta é uma tradução do texto em inglês. Se houver diferenças, vale a versão em inglês.",
      link: "Ler a versão em inglês",
    },
  },
};

export function legalLocale(locale: string): LegalLocale {
  return Object.hasOwn(LEGAL_WORDS, locale) ? (locale as LegalLocale) : "en";
}

export type InlinePart = { text: string; bold?: true; href?: string };

/** A paragraph or list item split at its **bold** and [text](address) marks. */
export function inlineParts(text: string): InlinePart[] {
  return text
    .split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/)
    .filter(Boolean)
    .map((part) => {
      const bold = part.match(/^\*\*([^*]+)\*\*$/);
      if (bold) return { text: bold[1], bold: true };
      const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      return link ? { text: link[1], href: link[2] } : { text: part };
    });
}
