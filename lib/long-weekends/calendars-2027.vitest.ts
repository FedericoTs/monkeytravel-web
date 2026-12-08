import { describe, expect, it } from "vitest";
import { addIsoDaysOrThrow } from "@/lib/dates/iso-date";
import { CALENDARS_2027 } from "./calendars-2027";

/**
 * The 2027 holidays as the long-weekend pages read them, checked against the rules that make them rather than the
 * list itself: Easter's own date for the feasts that move with it, "the third Monday of January" for the US and UK
 * days fixed by weekday, and the weekend rules for substitute and observed days.
 */

/** Easter Sunday, Gregorian (the anonymous algorithm in Meeus). */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The nth given weekday of a month (n = -1 for the last). */
function nthWeekday(year: number, month: number, day: number, n: number): string {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  if (n > 0) return addIsoDaysOrThrow(first, ((day - weekday(first) + 7) % 7) + 7 * (n - 1));
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  const last = addIsoDaysOrThrow(next, -1);
  return addIsoDaysOrThrow(last, -((weekday(last) - day + 7) % 7));
}

const E = easter(2027);
const fromEaster = (days: number) => addIsoDaysOrThrow(E, days);
const dateOf = (code: keyof typeof CALENDARS_2027, name: string) => {
  const found = CALENDARS_2027[code].holidays.filter((h) => h.name === name).map((h) => h.date);
  expect(found, `${code} ${name}`).not.toHaveLength(0);
  return found;
};

describe("the 2027 calendars", () => {
  it("knows Easter 2027 is 28 March", () => {
    expect(E).toBe("2027-03-28");
    expect(easter(2026)).toBe("2026-04-05");
    expect(easter(2028)).toBe("2028-04-16");
  });

  it("puts every feast that moves with Easter on its day", () => {
    expect(dateOf("IT", "Lunedì dell'Angelo (Pasquetta)")).toEqual([fromEaster(1)]);
    expect(dateOf("ES", "Jueves Santo")).toEqual([fromEaster(-3)]);
    expect(dateOf("ES", "Viernes Santo")).toEqual([fromEaster(-2)]);
    expect(dateOf("ES", "Lunes de Pascua")).toEqual([fromEaster(1)]);
    expect(dateOf("ES", "Corpus Christi")).toEqual([fromEaster(60)]);
    expect(dateOf("PT", "Carnaval")).toEqual([fromEaster(-47)]);
    expect(dateOf("PT", "Sexta-Feira Santa")).toEqual([fromEaster(-2)]);
    expect(dateOf("PT", "Domingo de Páscoa")).toEqual([E]);
    expect(dateOf("PT", "Corpo de Deus")).toEqual([fromEaster(60)]);
    expect(dateOf("BR", "Carnaval")).toEqual([fromEaster(-48), fromEaster(-47)]);
    expect(dateOf("BR", "Paixão de Cristo")).toEqual([fromEaster(-2)]);
    expect(dateOf("BR", "Corpus Christi")).toEqual([fromEaster(60)]);
    expect(dateOf("GB", "Good Friday")).toEqual([fromEaster(-2)]);
    expect(dateOf("GB", "Easter Monday")).toEqual([fromEaster(1)]);
    expect(dateOf("MX", "Jueves Santo")).toEqual([fromEaster(-3)]);
    expect(dateOf("MX", "Viernes Santo")).toEqual([fromEaster(-2)]);
    expect(dateOf("AR", "Carnaval")).toEqual([fromEaster(-48), fromEaster(-47)]);
    expect(dateOf("AR", "Jueves Santo")).toEqual([fromEaster(-3)]);
    expect(dateOf("AR", "Viernes Santo")).toEqual([fromEaster(-2)]);
    expect(dateOf("CO", "Jueves Santo")).toEqual([fromEaster(-3)]);
    expect(dateOf("CO", "Viernes Santo")).toEqual([fromEaster(-2)]);
    expect(dateOf("PE", "Jueves Santo")).toEqual([fromEaster(-3)]);
    expect(dateOf("PE", "Viernes Santo")).toEqual([fromEaster(-2)]);
  });

  it("puts Mexico's days fixed by weekday on theirs, election day included", () => {
    expect(dateOf("MX", "Día de la Constitución")).toEqual([nthWeekday(2027, 2, 1, 1)]);
    expect(dateOf("MX", "Natalicio de Benito Juárez")).toEqual([nthWeekday(2027, 3, 1, 3)]);
    expect(dateOf("MX", "Día de la Revolución Mexicana")).toEqual([nthWeekday(2027, 11, 1, 3)]);
    // Federal elections fall on the first Sunday of June, and the law gives the day off.
    expect(dateOf("MX", "Jornada electoral")).toEqual([nthWeekday(2027, 6, 0, 1)]);
    // Holy Week and the Day of the Dead are days many get off, not days the law gives.
    for (const name of ["Jueves Santo", "Viernes Santo", "Día de Muertos"]) {
      expect(CALENDARS_2027.MX.holidays.find((h) => h.name === name)?.optional, name).toBe(true);
    }
  });

  it("moves Colombia's movable feasts to the Monday after, as the Ley Emiliani does", () => {
    const monday = (iso: string) => addIsoDaysOrThrow(iso, (1 - weekday(iso) + 7) % 7);
    expect(dateOf("CO", "Día de los Reyes Magos")).toEqual([monday("2027-01-06"), monday("2028-01-06")]);
    expect(dateOf("CO", "Día de San José")).toEqual([monday("2027-03-19")]);
    expect(dateOf("CO", "Ascensión del Señor")).toEqual([monday(fromEaster(39))]);
    expect(dateOf("CO", "Corpus Christi")).toEqual([monday(fromEaster(60))]);
    expect(dateOf("CO", "Sagrado Corazón de Jesús")).toEqual([monday(fromEaster(68))]);
    expect(dateOf("CO", "San Pedro y San Pablo")).toEqual([monday("2027-06-29")]);
    expect(dateOf("CO", "Día de Nuestra Señora del Rosario de Chiquinquirá")).toEqual([monday("2027-07-09")]);
    expect(dateOf("CO", "Asunción de la Virgen")).toEqual([monday("2027-08-15")]);
    expect(dateOf("CO", "Día de la Diversidad Étnica y Cultural de la nación colombiana")).toEqual([monday("2027-10-12")]);
    expect(dateOf("CO", "Día de Todos los Santos")).toEqual([monday("2027-11-01")]);
    expect(dateOf("CO", "Independencia de Cartagena")).toEqual([monday("2027-11-11")]);
    // The days the law doesn't move stay on their own date, whatever the weekday.
    expect(dateOf("CO", "Día de la Independencia")).toEqual(["2027-07-20"]);
    expect(dateOf("CO", "Batalla de Boyacá")).toEqual(["2027-08-07"]);
    expect(dateOf("CO", "Inmaculada Concepción")).toEqual(["2027-12-08"]);
  });

  it("moves Argentina's movable holidays as Ley 27.399 does, and leaves one on a weekend where it falls", () => {
    // Tuesday or Wednesday: the Monday before. Thursday or Friday: the Monday after.
    const moved = (iso: string) => {
      const day = weekday(iso);
      return addIsoDaysOrThrow(iso, day === 2 || day === 3 ? 1 - day : day === 4 || day === 5 ? 8 - day : 0);
    };
    expect(dateOf("AR", "Paso a la Inmortalidad del General Don Martín Miguel de Güemes")).toEqual([moved("2027-06-17")]);
    expect(dateOf("AR", "Paso a la Inmortalidad del General Don José de San Martín")).toEqual([moved("2027-08-17")]);
    expect(dateOf("AR", "Día del Respeto a la Diversidad Cultural")).toEqual([moved("2027-10-12")]);
    expect(dateOf("AR", "Día de la Soberanía Nacional")).toEqual(["2027-11-20"]);
    expect(moved("2027-06-17")).toBe("2027-06-21");
    expect(moved("2027-08-17")).toBe("2027-08-16");
    // The fixed ones stay on their date.
    expect(dateOf("AR", "Día Nacional de la Memoria por la Verdad y la Justicia")).toEqual(["2027-03-24"]);
    expect(dateOf("AR", "Paso a la Inmortalidad del General Don Manuel Belgrano")).toEqual(["2027-06-20"]);
    expect(dateOf("AR", "Día de la Independencia")).toEqual(["2027-07-09"]);
  });

  it("keeps every Peruvian feriado on its own date, a weekend one too, as D. Leg. 713 does", () => {
    const law: Array<[string, string]> = [
      ["Día del Trabajo", "2027-05-01"],
      ["Batalla de Arica y Día de la Bandera", "2027-06-07"],
      ["San Pedro y San Pablo", "2027-06-29"],
      ["Conmemoración al heroico sacrificio del Capitán FAP José Abelardo Quiñones Gonzales", "2027-07-23"],
      ["Batalla de Junín", "2027-08-06"],
      ["Santa Rosa de Lima", "2027-08-30"],
      ["Combate de Angamos", "2027-10-08"],
      ["Todos los Santos", "2027-11-01"],
      ["Inmaculada Concepción", "2027-12-08"],
      ["Batalla de Ayacucho", "2027-12-09"],
      ["Navidad del Señor", "2027-12-25"],
    ];
    for (const [name, date] of law) expect(dateOf("PE", name)).toEqual([date]);
    expect(dateOf("PE", "Año Nuevo")).toEqual(["2027-01-01", "2028-01-01"]);
    expect(dateOf("PE", "Fiestas Patrias")).toEqual(["2027-07-28", "2027-07-29"]);
    // Labour Day and Christmas fall on a Saturday and stay there; no day stands in for them.
    expect([weekday("2027-05-01"), weekday("2027-12-25")]).toEqual([6, 6]);
    expect(CALENDARS_2027.PE.holidays.filter((h) => h.substituteFor || h.optional)).toEqual([]);
    expect(CALENDARS_2027.PE.holidays.filter((h) => h.date.startsWith("2027-"))).toHaveLength(16);
  });

  it("keeps India's central government holidays on their dates, with no day standing in for a weekend one", () => {
    const india = CALENDARS_2027.IN;
    const national = india.holidays.filter((h) => h.scope === "national");
    // The memorandum's fourteen compulsory holidays: Independence Day and Milad-un-Nabi share Sunday 15 August.
    expect(national).toHaveLength(14);
    expect(new Set(national.map((h) => h.date)).size).toBe(13);
    expect(national.filter((h) => ![0, 6].includes(weekday(h.date)))).toHaveLength(8);
    expect(dateOf("IN", "Independence Day")).toEqual(["2027-08-15"]);
    expect(dateOf("IN", "Milad-un-Nabi (Prophet Mohammad's Birthday)")).toEqual(["2027-08-15"]);
    expect(dateOf("IN", "Good Friday")).toEqual([fromEaster(-2)]);
    expect(dateOf("IN", "Diwali (Deepavali)")).toEqual(["2027-10-29"]);
    expect(india.holidays.filter((h) => h.substituteFor || h.optional)).toEqual([]);
    // Offices in each state add three of their own; Uttarakhand's committee chose Delhi's three.
    const own = (code: string) =>
      india.holidays.filter((h) => h.scope !== "national" && h.scope.includes(code)).map((h) => `${h.date} ${h.name}`);
    expect(own("DL")).toEqual(["2027-03-23 Holi", "2027-04-15 Ram Navami", "2027-08-25 Janmashtami (Vaishnav)"]);
    expect(own("UT")).toEqual(own("DL"));
    expect(india.regions.map((r) => r.name)).toEqual(["Delhi", "Uttarakhand"]);
    expect(india.regionSources?.UT?.url).toMatch(/^https:\/\/surveyofindia\.gov\.in\//);
    // No 2028 list is out yet.
    expect(india.holidays.every((h) => h.date.startsWith("2027-"))).toBe(true);
  });

  it("puts the US and UK days fixed by weekday on theirs", () => {
    expect(dateOf("US", "Martin Luther King Jr. Day")).toEqual([nthWeekday(2027, 1, 1, 3)]);
    expect(dateOf("US", "Presidents' Day (Washington's Birthday)")).toEqual([nthWeekday(2027, 2, 1, 3)]);
    expect(dateOf("US", "Memorial Day")).toEqual([nthWeekday(2027, 5, 1, -1)]);
    expect(dateOf("US", "Labor Day")).toEqual([nthWeekday(2027, 9, 1, 1)]);
    expect(dateOf("US", "Columbus Day")).toEqual([nthWeekday(2027, 10, 1, 2)]);
    expect(dateOf("US", "Thanksgiving Day")).toEqual([nthWeekday(2027, 11, 4, 4)]);
    expect(dateOf("GB", "Early May bank holiday")).toEqual([nthWeekday(2027, 5, 1, 1)]);
    expect(dateOf("GB", "Spring bank holiday")).toEqual([nthWeekday(2027, 5, 1, -1)]);
    expect(dateOf("GB", "Summer bank holiday")).toEqual([nthWeekday(2027, 8, 1, 1), nthWeekday(2027, 8, 1, -1)]);
  });

  it("moves a US holiday on a Saturday to the Friday and one on a Sunday to the Monday", () => {
    const us = CALENDARS_2027.US.holidays;
    const observed = us.filter((h) => h.substituteFor);
    expect(observed.length).toBeGreaterThan(0);
    for (const h of observed) {
      const shift = weekday(h.substituteFor!) === 6 ? -1 : 1;
      expect(h.date, h.name).toBe(addIsoDaysOrThrow(h.substituteFor!, shift));
    }
  });

  it("gives each UK holiday on a weekend the next free weekday", () => {
    for (const h of CALENDARS_2027.GB.holidays.filter((x) => x.substituteFor)) {
      expect([1, 2], h.name).toContain(weekday(h.date));
      expect(h.date > h.substituteFor!).toBe(true);
      expect(Date.parse(h.date) - Date.parse(h.substituteFor!)).toBeLessThanOrEqual(3 * 86_400_000);
    }
  });

  it("holds only real days of 2027 (and the next year's first days), known places and no day twice", () => {
    for (const [code, calendar] of Object.entries(CALENDARS_2027)) {
      const places = new Set(calendar.regions.map((r) => r.code));
      const seen = new Set<string>();
      for (const h of calendar.holidays) {
        expect(h.date, `${code} ${h.name}`).toMatch(/^(2027-\d\d-\d\d|2028-01-(0\d|1[0-5]))$/);
        expect(addIsoDaysOrThrow(h.date, 0)).toBe(h.date);
        expect(h.name.trim().length).toBeGreaterThan(0);
        if (h.scope !== "national") for (const place of h.scope) expect(places, `${code} ${h.name}`).toContain(place);
        const key = `${h.date} ${h.name}`;
        expect(seen.has(key), key).toBe(false);
        seen.add(key);
      }
      const national = calendar.holidays.filter((h) => h.scope === "national" && !h.optional && h.date.startsWith("2027-"));
      expect(national.length, code).toBeGreaterThanOrEqual(8);
      if (calendar.defaultRegion !== null) expect(places).toContain(calendar.defaultRegion);
      expect(calendar.regionRequired && calendar.defaultRegion === null).toBe(false);
      expect(calendar.sources.length).toBeGreaterThan(0);
      for (const s of calendar.sources) expect(s.url).toMatch(/^https:\/\//);
    }
  });

  it("gives each Italian city its patron day, with where the date comes from, in a list sorted by name", () => {
    const italy = CALENDARS_2027.IT;
    const names = italy.regions.map((r) => r.name);
    expect(names).toHaveLength(32);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "it")));
    const ownDays = (code: string) =>
      italy.holidays.filter((h) => h.scope !== "national" && h.scope.includes(code)).map((h) => `${h.date} ${h.name}`);
    for (const { code, name } of italy.regions) {
      // Prato's patron is Santo Stefano, already everyone's holiday: it has no day of its own to add.
      expect(ownDays(code), name).toHaveLength(code === "PO" ? 0 : 1);
      expect(italy.regionSources?.[code]?.url, name).toMatch(/^https:\/\//);
    }
    expect(ownDays("MI")).toEqual(["2027-12-07 Sant'Ambrogio"]);
    expect(ownDays("RM")).toEqual(["2027-06-29 Santi Pietro e Paolo"]);
    expect(ownDays("NA")).toEqual(["2027-09-19 San Gennaro"]);
    expect(ownDays("TO")).toEqual(["2027-06-24 San Giovanni"]);
    expect(ownDays("GE")).toEqual(["2027-06-24 San Giovanni Battista"]);
    expect(ownDays("PA")).toEqual(["2027-07-15 Santa Rosalia"]);
    expect(ownDays("BO")).toEqual(["2027-10-04 San Petronio"]);
    // Bologna's day is San Francesco's too, and Prato's is Santo Stefano itself.
    expect(dateOf("IT", "San Francesco d'Assisi")).toEqual(["2027-10-04"]);
    expect(dateOf("IT", "Santo Stefano")).toEqual(["2027-12-26"]);
    // Rome's is the one patron day in the law itself.
    expect(italy.regionSources?.RM?.url).toContain("decreto:1985-12-28;792");
    for (const h of italy.holidays) if (h.scope !== "national") expect(h.optional ?? false, h.name).toBe(false);
  });

  it("gives each Portuguese town its feriado municipal, and a town in the Açores or Madeira its region's days too", () => {
    const portugal = CALENDARS_2027.PT;
    const own = (code: string) =>
      portugal.holidays.filter((h) => h.scope !== "national" && h.scope.includes(code)).map((h) => `${h.date} ${h.name}`);
    const towns = portugal.regions.filter((r) => r.group === "Municípios");
    const regions = portugal.regions.filter((r) => r.group === "Regiões autónomas");
    expect(towns).toHaveLength(30);
    expect(regions.map((r) => r.name)).toEqual(["Açores", "Madeira"]);
    // The towns, then the two regions, the towns sorted by name.
    expect(portugal.regions).toEqual([...towns, ...regions]);
    const names = towns.map((r) => r.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "pt")));
    for (const { code, name } of portugal.regions) expect(portugal.regionSources?.[code]?.url, name).toMatch(/^https:\/\//);
    // One feriado municipal each, marked as the town's own; a region's days are not, and reach only its town on the list.
    for (const { code, name } of towns) {
      const days = portugal.holidays.filter((h) => h.scope !== "national" && h.scope.includes(code));
      expect(days.filter((h) => h.local), name).toHaveLength(1);
      expect(days.filter((h) => !h.local).length, name).toBe(code === "FNC" ? 3 : code === "PDL" ? 1 : 0);
    }
    for (const code of ["AC", "MA"]) expect(portugal.holidays.filter((h) => h.scope !== "national" && h.scope.includes(code) && h.local)).toEqual([]);
    expect(own("LIS")).toEqual(["2027-06-13 Santo António"]);
    expect(own("PRT")).toEqual(["2027-06-24 São João"]);
    expect(own("AC")).toEqual(["2027-05-17 Dia da Região Autónoma dos Açores"]);
    expect(own("PDL")).toEqual(["2027-05-03 Senhor Santo Cristo dos Milagres", "2027-05-17 Dia da Região Autónoma dos Açores"]);
    expect(own("MA")).toEqual(["2027-04-02 Dia da Autonomia", "2027-07-01 Dia da Região e das Comunidades Madeirenses", "2027-12-26 Primeira Oitava"]);
    expect(own("FNC")).toEqual([
      "2027-04-02 Dia da Autonomia",
      "2027-07-01 Dia da Região e das Comunidades Madeirenses",
      "2027-08-21 Dia da Cidade",
      "2027-12-26 Primeira Oitava",
    ]);
    // The days that move: Ascension Thursday, 51 days after Easter, Whit Monday, the Monday after Easter's fifth Sunday,
    // and the Mondays after July's third Sunday and October's first.
    const dateIn = (code: string) => own(code).map((d) => d.slice(0, 10));
    expect(dateIn("VFX")).toEqual([fromEaster(39)]);
    expect(dateIn("LLE")).toEqual([fromEaster(39)]);
    expect(dateIn("MTS")).toEqual([fromEaster(51)]);
    expect(dateIn("AC")).toEqual([fromEaster(50)]);
    expect(dateIn("PDL")[0]).toBe(fromEaster(36));
    expect(dateIn("PRD")).toEqual([addIsoDaysOrThrow(nthWeekday(2027, 7, 0, 3), 1)]);
    expect(dateIn("GDM")).toEqual([addIsoDaysOrThrow(nthWeekday(2027, 10, 0, 1), 1)]);
  });

  it("gives each Spanish city its two local days and its community's days, and Navarra its towns' shared day", () => {
    const spain = CALENDARS_2027.ES;
    const days = (code: string) => spain.holidays.filter((h) => h.scope !== "national" && h.scope.includes(code));
    const listed = (list: typeof spain.holidays) => list.map((h) => `${h.date} ${h.name}`);
    const own = (code: string) => listed(days(code).filter((h) => h.local));
    const community = (code: string) => listed(days(code).filter((h) => !h.local));
    const cities = spain.regions.filter((r) => r.group === "Ciudades");
    const communities = spain.regions.filter((r) => r.group === "Comunidades autónomas");
    expect(cities).toHaveLength(28);
    expect(communities).toHaveLength(19);
    // The cities, sorted by name, then the communities.
    expect(spain.regions).toEqual([...cities, ...communities]);
    const names = cities.map((r) => r.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "es")));
    for (const { code, name } of cities) {
      expect(spain.regionSources?.[code]?.url, name).toMatch(/^https:\/\//);
      expect(own(code), name).toHaveLength(2);
      // Every day of one community, and nothing else.
      const home = communities.filter((c) => JSON.stringify(community(c.code)) === JSON.stringify(community(code)));
      expect(home, name).toHaveLength(1);
    }
    expect(community("MAD")).toEqual(community("MD"));
    expect(community("BCN")).toEqual(community("CT"));
    expect(community("SEV")).toEqual(community("AN"));
    expect(community("BIL")).toEqual(community("PV"));
    expect(community("SCTF")).toEqual(community("CN"));
    expect(own("MAD")).toEqual(["2027-05-15 San Isidro Labrador", "2027-11-09 Nuestra Señora de la Almudena"]);
    expect(own("BCN")).toEqual(["2027-05-17 Lunes de Pascua Granada", "2027-09-24 La Mercè"]);
    expect(own("VLC")).toEqual(["2027-01-22 San Vicente Mártir", "2027-04-05 San Vicente Ferrer"]);
    // A community's own list has none of its towns' days, but in Navarra every town keeps 3 December.
    for (const { code, name } of communities) expect(own(code), name).toEqual(code === "NC" ? ["2027-12-03 San Francisco Javier"] : []);
    // The days that move: Whit Monday in Barcelona, Carnival Tuesday in A Coruña, Las Palmas and Gijón, Oviedo's
    // Martes de Campo the day after Whit Monday.
    const dateIn = (code: string, name: string) => days(code).filter((h) => h.name === name).map((h) => h.date);
    for (const code of ["BCN", "LHO", "BDN"]) expect(dateIn(code, "Lunes de Pascua Granada"), code).toEqual([fromEaster(50)]);
    for (const code of ["ACO", "LPGC", "GIJ"]) expect(dateIn(code, "Martes de Carnaval"), code).toEqual([fromEaster(-47)]);
    expect(dateIn("OVI", "Martes de Campo")).toEqual([fromEaster(51)]);
    // Santa Cruz de Tenerife keeps its Carnival Tuesday two weeks after the usual one, as the Canary bulletin lists it.
    expect(dateIn("SCTF", "Martes de Carnaval")).toEqual(["2027-02-23"]);
  });

  it("counts a city's own holiday for whoever picks the city, and only the national days as optional", () => {
    for (const calendar of Object.values(CALENDARS_2027)) {
      for (const h of calendar.holidays) if (h.optional) expect(h.scope).toBe("national");
    }
    expect(CALENDARS_2027.PT.holidays.find((h) => h.name === "São João")).toMatchObject({ date: "2027-06-24", local: true });
  });
});
