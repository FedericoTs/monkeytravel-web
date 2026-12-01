import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The hosts' pages in each language. Their messages are filled in by hand in
 * the browser (the message to paste) or with the host's own words (the guest's
 * page), so each one must hold the blanks its English twin holds: a missing
 * blank is a welcome message without its link.
 */

const LOCALES = ["en", "es", "it", "pt"] as const;
type Catalog = { meta: { title: string; description: string }; builder: Record<string, string>; guest: Record<string, string> };
const catalog = (locale: string) => JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "hosts.json"), "utf8")) as Catalog;
const blanks = (message: string) => [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

// Longer and a search result cuts it short. The title is shown with the site's name after it.
const TITLE_MAX = 60 - " | MonkeyTravel".length;
const DESCRIPTION_MAX = 160;

describe.each(LOCALES)("the hosts' pages in %s", (locale) => {
  const words = catalog(locale);
  const english = catalog("en");

  it("has a title and a description a search result shows whole", () => {
    expect([...words.meta.title].length).toBeLessThanOrEqual(TITLE_MAX);
    expect([...words.meta.description].length).toBeLessThanOrEqual(DESCRIPTION_MAX);
  });

  it("keeps the blanks of the message to paste: the city, the place and the link", () => {
    expect(blanks(words.builder.message)).toEqual(["city", "link", "place"]);
    expect(blanks(words.builder.messageNoTips)).toEqual(["city", "link", "place"]);
    expect(words.builder.message.trimEnd().endsWith("{link}")).toBe(true);
    expect(words.builder.messageNoTips.trimEnd().endsWith("{link}")).toBe(true);
    expect(blanks(words.builder.tipLabel)).toEqual(["n"]);
  });

  it("names the host's place and city on the guest's page wherever English does", () => {
    for (const [key, message] of Object.entries(english.guest)) {
      expect(blanks(words.guest[key]), key).toEqual(blanks(message));
    }
  });

  it("gives the same examples of places everywhere: they are names, not words to translate", () => {
    for (const key of ["tipExample1", "tipExample2", "tipExample3"]) expect(words.builder[key]).toBe(english.builder[key]);
  });

  // A real plan made from a host's link ended its days near the stay, and began three of five across town or out of
  // it (a day in Belém starts in Belém). So the pages say the plan is built around the place and ends near it, and
  // never that the days start there.
  it("doesn't promise that a guest's days start at the host's door", () => {
    const whole = JSON.stringify(words).toLowerCase();
    for (const promise of NOT_PROMISED[locale]) expect(whole, promise).not.toContain(promise);
  });
});

const NOT_PROMISED: Record<string, string[]> = {
  en: ["starts at your door", "start at your door", "start and end near", "starts and ends near", "first and last stops"],
  es: ["empieza en tu puerta", "empiezan en tu puerta", "empieza y termina cerca", "empiezan y terminan cerca", "primera y la última parada"],
  it: ["parte dalla tua porta", "partono dalla tua porta", "inizia e finisce vicino", "iniziano e finiscono vicino", "la prima e l'ultima tappa"],
  pt: ["começa na sua porta", "começam na sua porta", "começa e termina perto", "começam e terminam perto", "a primeira e a última parada"],
};
