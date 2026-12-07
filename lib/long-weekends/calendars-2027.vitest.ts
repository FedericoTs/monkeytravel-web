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
        expect(h.date, `${code} ${h.name}`).toMatch(/^(2027-\d\d-\d\d|2028-01-0\d)$/);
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

  it("counts a city's own holiday for whoever picks the city, and only the national days as optional", () => {
    for (const calendar of Object.values(CALENDARS_2027)) {
      for (const h of calendar.holidays) if (h.optional) expect(h.scope).toBe("national");
    }
    expect(CALENDARS_2027.PT.holidays.find((h) => h.name === "São João")).toMatchObject({ date: "2027-06-24", scope: ["PRT"] });
  });
});
