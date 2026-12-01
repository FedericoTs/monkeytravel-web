import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { WEATHER_WORDS } from "@/lib/weather/conditions";

vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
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
