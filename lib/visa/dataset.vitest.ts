/** @vitest-environment node */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { VISA_DATA_AS_OF, visaDataAsOfLabel, wikipediaVisaTable } from "./dataset";

/**
 * The visa checker used to print the render date as the data's "last
 * updated" date, while the upstream data had not changed in months.
 */
describe("visa data date", () => {
  it("is a real date, not in the future", () => {
    expect(VISA_DATA_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(VISA_DATA_AS_OF <= new Date().toISOString().slice(0, 10)).toBe(true);
  });

  it("reads as a long date in each locale", () => {
    const label = visaDataAsOfLabel("en");
    expect(label).toContain(VISA_DATA_AS_OF.slice(0, 4));
    expect(label).not.toContain("-");
  });

  it("is what the visa checker shows, not the render date", () => {
    const page = readFileSync(join(__dirname, "../../app/[locale]/tools/visa-checker/page.tsx"), "utf8");
    expect(page).toContain("visaDataAsOfLabel(locale)");
    expect(page).not.toMatch(/refreshedDate = new Date\(\)/);
  });

  it("links a passport to the table its rules come from", () => {
    expect(wikipediaVisaTable("it")).toBe("https://en.wikipedia.org/wiki/Visa_requirements_for_Italian_citizens");
    expect(wikipediaVisaTable("MC")).toBe("https://en.wikipedia.org/wiki/Visa_requirements_for_Mon%C3%A9gasque_citizens");
    expect(wikipediaVisaTable()).toBe("https://en.wikipedia.org/wiki/Category%3AVisa_requirements_by_nationality");
    expect(wikipediaVisaTable("ZZ")).toBe(wikipediaVisaTable());
  });

  it.each(["en", "es", "it", "pt"])("names the source, its licence and the data's date, in %s", (locale) => {
    const text = ["passport", "tools"].map((f) => readFileSync(join(__dirname, "../../messages", locale, `${f}.json`), "utf8")).join("\n");
    expect(text).not.toMatch(/passport-index|imorte/i);
    const lines = text.split("\n").filter((l) => l.includes("<wiki>"));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toContain("{date}");
      expect(line).toMatch(/<wiki>.*Wikip[eé]dia.*<\/wiki> \(<license>CC BY-SA 4\.0<\/license>\)/);
      expect(line).not.toMatch(/MIT|night|noche|notte|noite|daily|diaria|diária|ogni giorno/i);
    }
  });
});
