/** @vitest-environment node */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}`,
  setRequestLocale: () => {},
}));
vi.mock("@/lib/i18n/routing", () => ({ Link: () => null }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("./LongWeekendsExplorer", () => ({ default: () => null }));

const { default: LongWeekendsPage, introCounts, longWeekendsMetadata } = await import("./LongWeekendsPage");
const { default: LongWeekendsExplorer } = await import("./LongWeekendsExplorer");
const { COPY } = await import("@/lib/long-weekends/copy");
const { LONG_WEEKEND_SLUGS } = await import("@/lib/long-weekends/pages");

/** A long-weekend page: one country, one language, one address, whichever language the visitor's address carries. */

function elements(node: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((child) => elements(child, out));
  else if (isValidElement(node)) {
    out.push(node);
    elements((node.props as { children?: unknown }).children, out);
  }
  return out;
}

const text = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(text).join("")
    : isValidElement(node)
      ? text((node.props as { children?: unknown }).children)
      : typeof node === "string" || typeof node === "number"
        ? String(node)
        : "";

describe("the long-weekend pages", () => {
  it("each give their own address as the canonical and name no other language as the same page", () => {
    expect(longWeekendsMetadata("ponti-2027").alternates).toEqual({ canonical: "https://monkeytravel.app/it/ponti-2027" });
    expect(longWeekendsMetadata("long-weekends-2027").alternates).toEqual({ canonical: "https://monkeytravel.app/long-weekends-2027" });
    expect(longWeekendsMetadata("pontes-2027").openGraph).toMatchObject({ locale: "pt_PT", url: "https://monkeytravel.app/pt/pontes-2027" });
    expect(longWeekendsMetadata("feriados-prolongados-2027").openGraph).toMatchObject({ locale: "pt_BR" });
    for (const slug of LONG_WEEKEND_SLUGS) {
      const meta = longWeekendsMetadata(slug);
      expect(meta.title).toEqual({ absolute: COPY[slug].title });
      expect(COPY[slug].title.length, slug).toBeLessThanOrEqual(60);
      expect(COPY[slug].description.length, slug).toBeLessThanOrEqual(160);
    }
  });

  it("count each country's holidays as its own law does", () => {
    expect(introCounts("ponti-2027")).toEqual({ holidays: 12, onWorkdays: 7 });
    expect(introCounts("puentes-2027")).toEqual({ holidays: 10, onWorkdays: 7 });
    expect(introCounts("pontes-2027")).toEqual({ holidays: 13, onWorkdays: 8 });
    expect(introCounts("feriados-prolongados-2027")).toEqual({ holidays: 10, onWorkdays: 7 });
    // OPM's eleven, each with its observed weekday; next year's New Year's Day, observed in this one, isn't this year's.
    expect(introCounts("long-weekends-2027")).toEqual({ holidays: 11, onWorkdays: 11 });
    // gov.uk's eight for England and Wales: Christmas and Boxing Day count once, their substitute days giving the weekdays.
    expect(introCounts("bank-holidays-2027")).toEqual({ holidays: 8, onWorkdays: 8 });
  });

  it("say so when every holiday gives a weekday off", () => {
    const line = (slug: "long-weekends-2027" | "bank-holidays-2027") => {
      const { holidays, onWorkdays } = introCounts(slug);
      return COPY[slug].intro(holidays, onWorkdays);
    };
    expect(line("long-weekends-2027")).toMatch(/^The US has 11 federal holidays in 2027, all of them on a weekday once observed\./);
    expect(line("bank-holidays-2027")).toMatch(/^England and Wales have 8 bank holidays in 2027, all of them on a weekday once/);
    expect(COPY["bank-holidays-2027"].intro(8, 6)).toContain(", 6 of them on a weekday");
  });

  it("opens with the heading and its first line in the page's language, then the tool, under any address", async () => {
    for (const locale of ["it", "en"]) {
      const all = elements(await LongWeekendsPage({ slug: "ponti-2027", locale }));
      const h1 = all.find((el) => el.type === "h1");
      expect(text(h1)).toBe("Ponti 2027");
      expect(all.some((el) => el.type === "p" && text(el).startsWith("Nel 2027 l'Italia ha 12 festività nazionali e 7 cadono"))).toBe(true);
      // When the dates were checked, with the year: a reader in 2027 shouldn't have to guess which December.
      expect(all.some((el) => el.type === "p" && text(el).endsWith(". Date controllate il 7 dicembre 2026."))).toBe(true);
      const tool = all.find((el) => el.type === LongWeekendsExplorer);
      expect(tool?.props).toEqual({ slug: "ponti-2027" });
      expect(all.findIndex((el) => el.type === LongWeekendsExplorer)).toBeGreaterThan(all.indexOf(h1!));
    }
  });

  it("has a route for every page, each naming its own page", () => {
    for (const slug of LONG_WEEKEND_SLUGS) {
      const route = readFileSync(join(process.cwd(), "app", "[locale]", slug, "page.tsx"), "utf8");
      expect(route).toContain(`const SLUG = "${slug}";`);
    }
  });
});
