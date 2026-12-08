/**
 * Country planner pages, by a destination's country code: a city page of that country links to its country's page,
 * for a trip through several of its cities (the page opens the planner on the country, which offers a route).
 */
export const COUNTRY_PLANNER_PAGES: Readonly<Record<string, string>> = {
  JP: "/japan-trip-planner",
  IT: "/italy-trip-planner",
};

/** The planner page of a destination's country, or null when the country has none. */
export function countryPlannerPage(countryCode: string | undefined): string | null {
  if (!countryCode) return null;
  return COUNTRY_PLANNER_PAGES[countryCode.toUpperCase()] ?? null;
}
