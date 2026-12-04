import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import DestinationCTA from "./DestinationCTA";

const t = (key: string, values?: Record<string, string | number>) => (values?.city ? `${key} ${values.city}` : key);
const base = { slug: "kyoto", ctaText: "Plan Kyoto", cityName: "Kyoto", countryName: "Japan", locale: "en" as const, t };

describe("a city page's plan section", () => {
  it("offers the country's planner page under the city's own button, when the country has one", () => {
    render(<DestinationCTA {...base} countryPlanner={{ href: "/japan-trip-planner", label: "Seeing more of Japan? Plan a route through several cities" }} />);
    const city = screen.getByRole("link", { name: /cta\.generateItinerary Kyoto/ });
    expect(city.getAttribute("href")).toBe("/trips/new?destination=Kyoto%2C%20Japan");
    const country = screen.getByRole("link", { name: "Seeing more of Japan? Plan a route through several cities" });
    expect(country.getAttribute("href")).toBe("/japan-trip-planner");
    // Below the city's button, not in its place.
    expect(city.compareDocumentPosition(country) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers nothing more for a country without one", () => {
    render(<DestinationCTA {...base} />);
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});
