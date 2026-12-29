/** @vitest-environment node */
import { createTranslator } from "next-intl";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import en from "@/messages/en/passport.json";
import es from "@/messages/es/passport.json";
import itMessages from "@/messages/it/passport.json";
import pt from "@/messages/pt/passport.json";
import { passportPhrase } from "./passport-names";
import { PASSPORT_PAGE_CODES } from "./passport-pages";

const MESSAGES = { en, es, it: itMessages, pt } as const;

describe("a passport in a sentence", () => {
  it.each([
    ["IT", "en", "an Italian passport"],
    ["AU", "en", "an Australian passport"],
    ["US", "en", "a US passport"],
    ["AE", "en", "a UAE passport"],
    ["SG", "en", "a Singapore passport"],
    ["IT", "it", "un passaporto italiano"],
    ["ES", "es", "un pasaporte español"],
    ["BR", "pt", "um passaporte brasileiro"],
    ["DE", "fr", "a German passport"],
  ] as const)("%s in %s is %j", (code, locale, phrase) => {
    expect(passportPhrase(code, locale)).toBe(phrase);
  });

  it("is a phrase of its own for every page, in every language", () => {
    for (const locale of ["en", "es", "it", "pt"]) {
      const phrases = PASSPORT_PAGE_CODES.map((code) => passportPhrase(code, locale));
      expect(new Set(phrases).size).toBe(PASSPORT_PAGE_CODES.length);
      for (const phrase of phrases) expect(phrase).toMatch(/^(an?|una?|uma?) \S/u);
    }
  });

  it.each(["en", "es", "it", "pt"] as const)("fills every sentence of the page in %s", (locale) => {
    const passport = passportPhrase("IT", locale);
    const t = createTranslator({ locale, messages: { passport: MESSAGES[locale] }, namespace: "passport", onError: (e) => { throw e; } });
    const values = { passport, count: 120, total: 198, free: 100 };
    for (const text of [t("h1", values), t("mapTitle", values), t("mapCaption", values), t("meta.description", values), t.markup("lede", { ...values, strong: (c) => c })]) {
      expect(text).toContain(passport);
      expect(text).not.toMatch(/[{}]/);
    }
  });
});
