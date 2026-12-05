/** @vitest-environment node */
/**
 * A city page links to its country's planner page, for a trip through several of the country's cities. Only
 * countries that have a planner page get the link; it must be a planner page that exists.
 */
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { COUNTRY_PLANNER_PAGES, countryPlannerPage } from "./country-planner-pages";
import { PLANNER_PAGES } from "./planner-pages";

describe("a city's country planner page", () => {
  it("is Japan's for a city in Japan, in any letter case", () => {
    expect(countryPlannerPage("JP")).toBe("/japan-trip-planner");
    expect(countryPlannerPage("jp")).toBe("/japan-trip-planner");
  });

  it("is Italy's for a city in Italy", () => {
    expect(countryPlannerPage("IT")).toBe("/italy-trip-planner");
  });

  it("is none for a country without a page, or a city without a country", () => {
    for (const code of ["FR", "TH", "ES", "", undefined]) expect(countryPlannerPage(code), String(code)).toBeNull();
  });

  it("is what a city page hands its plan section, from the city's own country code", () => {
    const page = readFileSync(join(process.cwd(), "app", "[locale]", "destinations", "[slug]", "page.tsx"), "utf8").replace(/\r/g, "");
    expect(page).toContain("const countryPlannerHref = countryPlannerPage(destination.countryCode);");
    expect(page).toMatch(/countryPlanner=\{\s*countryPlannerHref\s*\?\s*\{ href: countryPlannerHref, label: t\("cta\.countryPlanner", \{ country: countryName \}\) \}/);
  });

  it.each(Object.values(COUNTRY_PLANNER_PAGES))("%s is a planner page that exists", (path) => {
    expect(PLANNER_PAGES.map((p) => p.path)).toContain(path);
    expect(existsSync(join(process.cwd(), "app", "[locale]", path.slice(1), "page.tsx"))).toBe(true);
  });
});
