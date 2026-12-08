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
    expect(longWeekendsMetadata("puentes-2027-mexico").alternates).toEqual({ canonical: "https://monkeytravel.app/es/puentes-2027-mexico" });
    expect(longWeekendsMetadata("feriados-2027-argentina").openGraph).toMatchObject({ locale: "es_AR", url: "https://monkeytravel.app/es/feriados-2027-argentina" });
    expect(longWeekendsMetadata("festivos-2027-colombia").openGraph).toMatchObject({ locale: "es_CO" });
    expect(longWeekendsMetadata("feriados-2027-peru").openGraph).toMatchObject({ locale: "es_PE", url: "https://monkeytravel.app/es/feriados-2027-peru" });
    expect(longWeekendsMetadata("long-weekends-2027-india").openGraph).toMatchObject({ locale: "en_IN", url: "https://monkeytravel.app/long-weekends-2027-india" });
    expect(longWeekendsMetadata("long-weekends-2027-canada").openGraph).toMatchObject({ locale: "en_CA", url: "https://monkeytravel.app/long-weekends-2027-canada" });
    expect(longWeekendsMetadata("long-weekends-2027-australia").openGraph).toMatchObject({ locale: "en_AU", url: "https://monkeytravel.app/long-weekends-2027-australia" });
    expect(longWeekendsMetadata("long-weekends-2027-singapore").openGraph).toMatchObject({ locale: "en_SG", url: "https://monkeytravel.app/long-weekends-2027-singapore" });
    expect(longWeekendsMetadata("long-weekends-2027-malaysia").openGraph).toMatchObject({ locale: "en_MY", url: "https://monkeytravel.app/long-weekends-2027-malaysia" });
    expect(longWeekendsMetadata("feriados-2027-chile").openGraph).toMatchObject({ locale: "es_CL", url: "https://monkeytravel.app/es/feriados-2027-chile" });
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
    // Spain's first line asks for the city or the community, and its note says which cities have their days.
    expect(COPY["puentes-2027"].intro(10, 7)).toMatch(/Elige tu ciudad o tu comunidad para sumar sus festivos y ver todos tus puentes\.$/);
    expect(COPY["puentes-2027"].note).toMatch(/^Cada municipio tiene además dos fiestas locales: aquí están las de las ciudades más grandes/);
    expect(introCounts("pontes-2027")).toEqual({ holidays: 13, onWorkdays: 8 });
    // Portugal's first line says how a town's and a region's days come in, and its note that a town's isn't the law's.
    expect(COPY["pontes-2027"].intro(13, 8)).toMatch(
      /^Em 2027 Portugal tem 13 feriados nacionais e 8 calham em dia útil\..* Escolha onde trabalha para juntar o feriado municipal do seu concelho e, na Madeira e nos Açores, os feriados regionais\.$/,
    );
    expect(COPY["pontes-2027"].note).toMatch(/^O feriado municipal não é obrigatório por lei: aplica-se quando a convenção coletiva ou o contrato de trabalho o prevê/);
    expect(introCounts("feriados-prolongados-2027")).toEqual({ holidays: 10, onWorkdays: 7 });
    // OPM's eleven, each with its observed weekday; next year's New Year's Day, observed in this one, isn't this year's.
    expect(introCounts("long-weekends-2027")).toEqual({ holidays: 11, onWorkdays: 11 });
    // gov.uk's eight for England and Wales: Christmas and Boxing Day count once, their substitute days giving the weekdays.
    expect(introCounts("bank-holidays-2027")).toEqual({ holidays: 8, onWorkdays: 8 });
    // Mexico's rest days by law, election Sunday included; Holy Week and the Day of the Dead aren't among them.
    expect(introCounts("puentes-2027-mexico")).toEqual({ holidays: 8, onWorkdays: 5 });
    // Argentina's feriados, Carnival's two days counted apart; Holy Thursday is a día no laborable.
    expect(introCounts("feriados-2027-argentina")).toEqual({ holidays: 16, onWorkdays: 12 });
    expect(introCounts("festivos-2027-colombia")).toEqual({ holidays: 19, onWorkdays: 16 });
    // Peru's feriados stay on their date: the two on a Saturday give no weekday.
    expect(introCounts("feriados-2027-peru")).toEqual({ holidays: 16, onWorkdays: 14 });
    expect(COPY["feriados-2027-peru"].intro(16, 14)).toMatch(/^En 2027 el Perú tiene 16 feriados nacionales y 14 caen entre semana\./);
    // India's fourteen compulsory holidays take thirteen days: Independence Day and Milad-un-Nabi share a Sunday.
    expect(introCounts("long-weekends-2027-india")).toEqual({ holidays: 13, onWorkdays: 8 });
    expect(COPY["long-weekends-2027-india"].intro(13, 8)).toMatch(
      /^Central government offices in India have 13 days of compulsory holidays in 2027, 8 of them on a weekday\./,
    );
    // Canada's page opens on Ontario: its nine statutory holidays, Christmas and Boxing Day on the weekend.
    expect(introCounts("long-weekends-2027-canada")).toEqual({ holidays: 9, onWorkdays: 7 });
    expect(COPY["long-weekends-2027-canada"].intro(9, 7)).toMatch(/^Ontario has 9 statutory holidays in 2027, 7 of them on a weekday\./);
    expect(COPY["long-weekends-2027-canada"].note).toMatch(/Yukon isn't listed yet\.$/);
    // Australia's opens on New South Wales: Anzac Day, Christmas and Boxing Day on the weekend, each with a weekday added.
    expect(introCounts("long-weekends-2027-australia")).toEqual({ holidays: 11, onWorkdays: 9 });
    expect(COPY["long-weekends-2027-australia"].intro(11, 9)).toMatch(
      /^New South Wales has 11 public holidays in 2027, 9 of them on a weekday once additional days are counted\./,
    );
    // Singapore's eleven: Chinese New Year's Sunday gives the Monday after, its three Saturdays no weekday.
    expect(introCounts("long-weekends-2027-singapore")).toEqual({ holidays: 11, onWorkdays: 8 });
    expect(COPY["long-weekends-2027-singapore"].intro(11, 8)).toMatch(
      /^Singapore has 11 public holidays in 2027, 8 of them on a weekday once Chinese New Year's Sunday moves to Monday 8 February\./,
    );
    // Malaysia's opens on Kuala Lumpur: three national holidays on a Sunday each give a weekday, three on a Saturday none.
    expect(introCounts("long-weekends-2027-malaysia")).toEqual({ holidays: 18, onWorkdays: 15 });
    expect(COPY["long-weekends-2027-malaysia"].intro(18, 15)).toMatch(
      /^Kuala Lumpur has 18 public holidays in 2027, 15 of them on a weekday once replacement days are counted\./,
    );
    expect(COPY["long-weekends-2027-malaysia"].note).toMatch(/Kedah, Kelantan and Terengganu, whose weekend is Friday and Saturday, aren't listed\./);
    // Chile's feriados with the law's Monday moves; Arica y Parinacota's and Chillán's days aren't everyone's.
    expect(introCounts("feriados-2027-chile")).toEqual({ holidays: 17, onWorkdays: 10 });
    expect(COPY["feriados-2027-chile"].intro(17, 10)).toMatch(
      /^En 2027 Chile tiene 17 feriados nacionales y 10 caen entre semana\..* Si trabajas en Arica y Parinacota, Chillán o Chillán Viejo, elígelo para sumar su feriado\.$/,
    );
    expect(COPY["feriados-2027-chile"].note).toMatch(/el 28 de junio y el 11 de octubre/);
    expect(COPY["feriados-2027-argentina"].intro(16, 12)).toMatch(/^En 2027 la Argentina tiene 16 feriados nacionales y 12 caen en día hábil\./);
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

  it("links the other countries' pages in the same language, by country, at their own addresses", async () => {
    const links = async (slug: Parameters<typeof LongWeekendsPage>[0]["slug"], locale: string) => {
      const all = elements(await LongWeekendsPage({ slug, locale }));
      const line = all.find((el) => el.type === "p" && text(el).startsWith(`${COPY[slug].otherPlaces}: `));
      const anchors = line ? elements((line.props as { children?: unknown }).children).filter((el) => el.type === "a") : [];
      return { line: line ? text(line) : null, hrefs: anchors.map((a) => (a.props as { href: string }).href) };
    };
    // Spain's page is where a reader from Mexico, Argentina, Colombia, Peru or Chile lands on "puentes 2027".
    expect(await links("puentes-2027", "es")).toEqual({
      line: "En otros países: México, Argentina, Colombia, Perú y Chile.",
      hrefs: [
        "/es/puentes-2027-mexico",
        "/es/feriados-2027-argentina",
        "/es/festivos-2027-colombia",
        "/es/feriados-2027-peru",
        "/es/feriados-2027-chile",
      ],
    });
    // Whatever language the visitor's address carries, the links go to the pages' own addresses.
    expect((await links("festivos-2027-colombia", "en")).hrefs).toEqual([
      "/es/puentes-2027",
      "/es/puentes-2027-mexico",
      "/es/feriados-2027-argentina",
      "/es/feriados-2027-peru",
      "/es/feriados-2027-chile",
    ]);
    expect(await links("feriados-prolongados-2027", "pt")).toEqual({ line: "Em outros países: Portugal.", hrefs: ["/pt/pontes-2027"] });
    // The US page's list takes the serial comma; the others don't.
    expect(await links("long-weekends-2027", "en")).toEqual({
      line: "In other countries: United Kingdom, India, Canada, Australia, Singapore, and Malaysia.",
      hrefs: [
        "/bank-holidays-2027",
        "/long-weekends-2027-india",
        "/long-weekends-2027-canada",
        "/long-weekends-2027-australia",
        "/long-weekends-2027-singapore",
        "/long-weekends-2027-malaysia",
      ],
    });
    expect((await links("long-weekends-2027-india", "en")).line).toBe(
      "In other countries: United States, United Kingdom, Canada, Australia, Singapore and Malaysia.",
    );
    expect(await links("long-weekends-2027-canada", "en")).toEqual({
      line: "In other countries: United States, United Kingdom, India, Australia, Singapore and Malaysia.",
      hrefs: [
        "/long-weekends-2027",
        "/bank-holidays-2027",
        "/long-weekends-2027-india",
        "/long-weekends-2027-australia",
        "/long-weekends-2027-singapore",
        "/long-weekends-2027-malaysia",
      ],
    });
    expect((await links("long-weekends-2027-australia", "en")).line).toBe(
      "In other countries: United States, United Kingdom, India, Canada, Singapore and Malaysia.",
    );
    expect((await links("long-weekends-2027-singapore", "en")).line).toBe(
      "In other countries: United States, United Kingdom, India, Canada, Australia and Malaysia.",
    );
    expect(await links("long-weekends-2027-malaysia", "en")).toEqual({
      line: "In other countries: United States, United Kingdom, India, Canada, Australia and Singapore.",
      hrefs: [
        "/long-weekends-2027",
        "/bank-holidays-2027",
        "/long-weekends-2027-india",
        "/long-weekends-2027-canada",
        "/long-weekends-2027-australia",
        "/long-weekends-2027-singapore",
      ],
    });
    expect(await links("feriados-2027-chile", "es")).toEqual({
      line: "En otros países: España, México, Argentina, Colombia y Perú.",
      hrefs: ["/es/puentes-2027", "/es/puentes-2027-mexico", "/es/feriados-2027-argentina", "/es/festivos-2027-colombia", "/es/feriados-2027-peru"],
    });
    // Italy's is the one Italian page: no line at all.
    const italy = elements(await LongWeekendsPage({ slug: "ponti-2027", locale: "it" }));
    expect(italy.some((el) => el.type === "p" && text(el).startsWith(COPY["ponti-2027"].otherPlaces))).toBe(false);
  });

  it("has a route for every page, each naming its own page", () => {
    for (const slug of LONG_WEEKEND_SLUGS) {
      const route = readFileSync(join(process.cwd(), "app", "[locale]", slug, "page.tsx"), "utf8");
      expect(route).toContain(`const SLUG = "${slug}";`);
    }
  });
});
