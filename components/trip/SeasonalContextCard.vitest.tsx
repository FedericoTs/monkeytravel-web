import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WEATHER_WORDS } from "@/lib/weather/conditions";
import { HOLIDAYS_BY_MONTH } from "@/lib/seasonal";

vi.mock("next-intl", () => ({
  // The key, and the values it was given when there are any.
  useTranslations: (namespace: string) => (key: string, values?: Record<string, unknown>) =>
    values ? `${namespace}.${key} ${JSON.stringify(values)}` : `${namespace}.${key}`,
  useLocale: () => "en",
}));
vi.mock("@/lib/locale", () => ({
  useLocale: () => ({ preferences: { temperatureUnit: "celsius" } }),
  formatTemperatureRange: () => "",
}));
vi.mock("@/lib/observability/sentry", () => ({ sentryException: vi.fn() }));

import SeasonalContextCard from "./SeasonalContextCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The season card on step 1 tells the season, the crowds and the holidays of the trip's dates. Styles are
 * suggested on step 2 only: the card used to suggest the season's, several of which step 2 doesn't offer.
 */
describe("the season card", () => {
  it("shows the trip's season and suggests no styles", () => {
    const { container } = render(<SeasonalContextCard destination="Vienna, Austria" startDate="2026-12-18" endDate="2026-12-22" />);
    expect(screen.getByText(/trips\.seasonalContext\.seasonLabel/)).toBeTruthy();
    const text = container.textContent ?? "";
    expect(text).not.toContain("suggestedVibes");
    expect(text).not.toContain("vibesHint");
    expect(text).not.toContain("vibes.types");
    expect(text).not.toContain("vibeReasons");
  });
});

/**
 * The holidays inside the trip's dates are named in the page's language: "Christmas", "New Year's Eve" and
 * "Boxing Day" were English on the Spanish, Italian and Portuguese planners.
 */
describe("the holidays' names", () => {
  it("names a holiday with the page's words, not the list's English", () => {
    const { container } = render(<SeasonalContextCard destination="London, United Kingdom" startDate="2026-12-24" endDate="2027-01-01" />);
    const text = container.textContent ?? "";
    // The card shows the first three.
    for (const key of ["christmas", "boxingDay", "newYearsEve"]) expect(text).toContain(`trips.seasonalContext.holidays.${key}`);
    for (const english of ["Christmas", "Boxing Day", "New Year's Eve"]) expect(text).not.toContain(english);
  });

  const entries = Object.values(HOLIDAYS_BY_MONTH).flat();
  const words = (locale: string) =>
    JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "trips.json"), "utf8")).seasonalContext.holidays as Record<string, string>;

  it("gives every holiday on the list its own key", () => {
    const keys = entries.map((entry) => entry.key);
    expect(keys.every((key) => /^[a-z][A-Za-z]*$/.test(key))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(["en", "es", "it", "pt"])("has words in %s for every holiday on the list, and none for one it doesn't have", (locale) => {
    const named = words(locale);
    for (const entry of entries) expect(named[entry.key], `${locale}: ${entry.key}`).toBeTruthy();
    expect(Object.keys(named).sort()).toEqual(entries.map((entry) => entry.key).sort());
  });

  it("says each holiday in English as the list does", () => {
    const named = words("en");
    for (const entry of entries) expect(named[entry.key]).toBe(entry.name);
  });
});

/**
 * The weather endpoint answers the same for every language, in English. The card says its few words about the
 * weather in the page's language: here the translator answers with the key it was asked for.
 */
describe("the weather's words", () => {
  // Dates a few weeks out, whenever this runs: the card asks only for a trip near the present.
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const lisbon = { latitude: 38.7223, longitude: -9.1393 };
  const answering = (conditions: string) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          weather: { temperature: { min: 7, max: 15, avg: 11 }, precipitation: { totalMm: 40, rainyDays: 3 }, conditions, humidity: 80, icon: "*" },
        }),
      ),
    );
  const card = () => render(<SeasonalContextCard destination="Lisbon, Portugal" startDate={inDays(21)} endDate={inDays(23)} coordinates={lisbon} />);

  it.each(Object.entries(WEATHER_WORDS))("%s is said in the page's language, not as the endpoint wrote it", async (key, english) => {
    answering(english);
    const { container } = card();
    expect(await screen.findByText(`trips.seasonalContext.weatherWords.${key}`, {}, { timeout: 3000 })).toBeTruthy();
    expect(container.textContent).not.toContain(english);
  });

  it("words it doesn't know are shown as they came", async () => {
    answering("Sunny spells");
    card();
    expect(await screen.findByText("Sunny spells", {}, { timeout: 3000 })).toBeTruthy();
  });

  it("keeps to the season's own sentence until the endpoint has answered", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { container } = card();
    expect(container.textContent).toContain("trips.seasonalContext.weatherFallback.");
    expect(container.textContent).not.toContain("weatherWords");
  });
});

/**
 * The weather the card shows is what the trip's dates were like in a past year (the endpoint reads an archive), not a
 * forecast: the card says which year, and never calls it live.
 */
describe("the weather's year", () => {
  const lisbon = { latitude: 38.7223, longitude: -9.1393 };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          weather: { temperature: { min: 7, max: 15, avg: 11 }, precipitation: { totalMm: 40, rainyDays: 3 }, conditions: WEATHER_WORDS.mild, humidity: 80, icon: "*" },
        }),
      ),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const shown = async (startDate: string, endDate: string) => {
    const { container } = render(<SeasonalContextCard destination="Lisbon, Portugal" startDate={startDate} endDate={endDate} coordinates={lisbon} />);
    await screen.findByText("trips.seasonalContext.weatherWords.mild", {}, { timeout: 3000 });
    return container.textContent ?? "";
  };

  it("names the year the dates' weather was recorded in, and never says live", async () => {
    const text = await shown("2026-12-25", "2026-12-27");
    expect(text).toContain('trips.seasonalContext.pastYearData {"year":"2025"}');
    expect(text).not.toContain("liveData");
  });

  it("goes back two years for a trip more than a year ahead, as the archive does", async () => {
    expect(await shown("2027-12-20", "2027-12-23")).toContain('trips.seasonalContext.pastYearData {"year":"2025"}');
  });

  it("names both years for dates across New Year", async () => {
    expect(await shown("2026-12-30", "2027-01-02")).toContain('trips.seasonalContext.pastYearData {"year":"2025–26"}');
  });

  it.each(["en", "es", "it", "pt"])("has words in %s that carry the year, and none that say live", (locale) => {
    const words = JSON.parse(readFileSync(join(process.cwd(), "messages", locale, "trips.json"), "utf8")).seasonalContext;
    expect(words.pastYearData).toContain("{year}");
    expect(words.pastYearData).not.toMatch(/live|vivo|tempo reale/i);
    expect(words.liveData).toBeUndefined();
  });
});
