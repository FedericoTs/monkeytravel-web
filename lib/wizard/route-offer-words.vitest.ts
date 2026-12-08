/** @vitest-environment node */
/**
 * The route offer names the place the traveller typed, most often a country. Italian and Portuguese put an article
 * before a country's name and fold it into the word before ("attraverso il Giappone", "pelo Japão", "pela Itália"),
 * which a sentence with the bare name can't do for every country at once. So in those languages the place stands
 * after a colon, where it reads right for a country and a city alike ("Il tuo percorso: Giappone, 7 giorni").
 */
import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

const offer = (locale: string) =>
  JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "trips.json"), "utf8")).wizard.routeOffer as Record<string, string>;

describe("the route offer's words for a typed place", () => {
  it.each(["it", "pt"])("in %s put the place after a colon, never after a word that would need its article", (locale) => {
    const words = offer(locale);
    for (const key of ["title", "keep", "keepFor"]) {
      expect(words[key], `${locale} ${key}`).toMatch(/: \{place\}/);
    }
  });

  it.each(["it", "pt"])("in %s still give the trip's length where the English does", (locale) => {
    const words = offer(locale);
    expect(words.title).toContain("{days}");
    expect(words.keepFor).toContain("{days}");
    expect(words.keep).not.toContain("{days}");
  });
});
