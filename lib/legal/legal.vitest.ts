import { describe, expect, it } from "vitest";
import { inlineParts, LEGAL, LEGAL_WORDS, legalLocale, type LegalDocument, type LegalLocale } from "@/lib/legal";
import type { LegalBlock, LegalText } from "@/lib/legal/types";
import consentEn from "@/messages/en/consent.json";
import consentEs from "@/messages/es/consent.json";
import consentIt from "@/messages/it/consent.json";
import consentPt from "@/messages/pt/consent.json";
import commonEn from "@/messages/en/common.json";
import commonEs from "@/messages/es/common.json";
import commonIt from "@/messages/it/common.json";
import commonPt from "@/messages/pt/common.json";

/**
 * A translation of the privacy policy or the terms says what the English says: the same sections, paragraphs and
 * list items in the same order, with the same links and figures.
 */

const DOCS = Object.keys(LEGAL) as LegalDocument[];
const TRANSLATIONS = ["es", "it", "pt"] as const;
const PAIRS = DOCS.flatMap((doc) => TRANSLATIONS.map((locale) => [doc, locale] as const));

const kind = (block: LegalBlock) =>
  typeof block === "string"
    ? "paragraph"
    : "heading" in block
      ? "heading"
      : `${block.plain ? "plain " : ""}list of ${block.list.length}`;

const pieces = (text: LegalText) =>
  text.sections.flatMap((section) => [
    section.title,
    ...section.blocks.flatMap((block) =>
      typeof block === "string" ? [block] : "heading" in block ? [block.heading] : block.list
    ),
  ]);

const links = (text: string) => inlineParts(text).flatMap((part) => part.href ?? []);
const figures = (text: string) => text.replace(/\([^)]*:[^)]*\)/g, "").match(/\d+(?:\.\d+)?/g) ?? [];

describe.each(PAIRS)("%s in %s", (doc, locale) => {
  const english = LEGAL[doc].text.en;
  const translated = LEGAL[doc].text[locale];

  it("has the English page's sections, paragraphs and lists, in order", () => {
    expect(translated.sections.map((s) => s.blocks.map(kind))).toEqual(english.sections.map((s) => s.blocks.map(kind)));
  });

  it("has the same links and figures in each piece, and the same bold labels", () => {
    const from = pieces(english);
    pieces(translated).forEach((piece, i) => {
      expect(links(piece), piece).toEqual(links(from[i]));
      expect(figures(piece), piece).toEqual(figures(from[i]));
      expect(inlineParts(piece).map((p) => p.bold ?? false), piece).toEqual(
        inlineParts(from[i]).map((p) => p.bold ?? false)
      );
    });
  });

  it("is translated in full", () => {
    const from = pieces(english);
    // The contact lines are an address and nothing else to translate.
    const same = pieces(translated).filter((piece, i) => piece === from[i] && !/^\*\*Email:\*\* \[/.test(piece));
    expect(same).toEqual([]);
    expect(translated.title).not.toBe(english.title);
    expect(translated.description).not.toBe(english.description);
  });

  it("leaves no mark half open", () => {
    for (const part of pieces(translated).flatMap(inlineParts)) expect(part.text).not.toMatch(/\*\*|\]\(/);
  });
});

describe("the words the policy points people to", () => {
  const consent = { en: consentEn, es: consentEs, it: consentIt, pt: consentPt };
  const common = { en: commonEn, es: commonEs, it: commonIt, pt: commonPt };

  it.each(Object.keys(LEGAL_WORDS) as LegalLocale[])("%s: names the buttons as the site does", (locale) => {
    const policy = pieces(LEGAL.privacy.text[locale]).join("\n");
    expect(policy).toContain(consent[locale].footer.cookieSettings);
    expect(policy).toContain(common[locale].dataExport.button);
    expect(LEGAL.privacy.text[locale].title).toBe(common[locale].footer.privacyPolicy);
    expect(LEGAL.terms.text[locale].title).toBe(common[locale].footer.termsOfService);
  });

  it.each(TRANSLATIONS)("%s: calls the date what the page calls it", (locale) => {
    const named = pieces(LEGAL.privacy.text[locale]).concat(pieces(LEGAL.terms.text[locale]));
    expect(named.filter((piece) => piece.includes(LEGAL_WORDS[locale].updated))).toHaveLength(2);
  });

  it("only a translation says the English applies", () => {
    expect(LEGAL_WORDS.en.translation).toBeNull();
    for (const locale of TRANSLATIONS) expect(LEGAL_WORDS[locale].translation?.note).toMatch(/ingl[eéê]s/);
  });
});

describe("legalLocale", () => {
  it.each([["pt", "pt"], ["en", "en"], ["de", "en"], ["toString", "en"], ["", "en"]])("%s reads the %s text", (locale, text) => {
    expect(legalLocale(locale)).toBe(text);
  });
});
