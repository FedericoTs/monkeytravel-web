import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { useState } from "react";
import type { PlacePrediction } from "@/types";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: { number?: number; city?: string }) =>
    values?.number ? `${key} ${values.number}` : values?.city ? `${key} ${values.city}` : key,
  useLocale: () => "en",
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
// Search on every keystroke: the 300 ms debounce is not what's under test.
vi.mock("@/hooks/useDebounce", () => ({ useDebounce: <T,>(v: T) => v }));

import { MultiCityRouteBuilder, type RouteStop } from "./MultiCityRouteBuilder";

const porto: PlacePrediction = {
  placeId: "porto-pt",
  mainText: "Porto",
  secondaryText: "Portugal",
  fullText: "Porto, Portugal",
  countryCode: "PT",
  flag: "",
  types: ["(cities)"],
  source: "local",
};

beforeEach(() => {
  // jsdom has no scrollIntoView; the field keeps the highlighted row in view.
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({ json: async () => ({ predictions: url.includes("/popular") ? [] : [porto] }) }))
  );
});
afterEach(() => vi.unstubAllGlobals());

// Each city of a route was a plain text box: what was typed, slips and all, went on the day headings and on the
// cards between cities.
describe("a route's rows", () => {
  it("find each city as the destination box does, and keep the place's own name", async () => {
    const seen: RouteStop[][] = [];
    function Harness() {
      const [rows, setRows] = useState<RouteStop[]>([
        { city: "Lisbon", nights: 2 },
        { city: "", nights: 3 },
      ]);
      return (
        <MultiCityRouteBuilder
          rows={rows}
          onChange={(next) => {
            seen.push(next);
            setRows(next);
          }}
        />
      );
    }
    render(<Harness />);
    const second = screen.getByRole("combobox", { name: "wizard.multiCity.cityPlaceholder 2" });
    act(() => second.focus());
    fireEvent.change(second, { target: { value: "Prt" } });
    fireEvent.click(await screen.findByRole("option", { name: /^Porto\s*Portugal$/ }));
    expect(seen.at(-1)).toEqual([
      { city: "Lisbon", nights: 2 },
      { city: "Porto", nights: 3 },
    ]);
    expect((second as HTMLInputElement).value).toBe("Porto");
    // The nights stay number fields, one a city.
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
  });

  it("can be added until there are eight", () => {
    const rows = (n: number): RouteStop[] => Array.from({ length: n }, (_, i) => ({ city: `City ${i + 1}`, nights: 1 }));
    const seen: RouteStop[][] = [];
    const { rerender } = render(<MultiCityRouteBuilder rows={rows(7)} onChange={(next) => seen.push(next)} />);
    fireEvent.click(screen.getByRole("button", { name: /addCity/ }));
    expect(seen.at(-1)).toHaveLength(8);
    rerender(<MultiCityRouteBuilder rows={rows(8)} onChange={(next) => seen.push(next)} />);
    expect(screen.queryByRole("button", { name: /addCity/ })).toBeNull();
  });

  it("forget an offered city's country once another is typed, and keep it when only its nights change", () => {
    const seen: RouteStop[][] = [];
    const rows = [{ city: "Satara", nights: 2, country: "South Africa" }, { city: "Letaba", nights: 2, country: "South Africa" }];
    render(<MultiCityRouteBuilder rows={rows} onChange={(next) => seen.push(next)} />);
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "3" } });
    expect(seen.at(-1)).toEqual([{ ...rows[0], nights: 3 }, rows[1]]);
    fireEvent.change(screen.getByRole("combobox", { name: "wizard.multiCity.cityPlaceholder 1" }), { target: { value: "Faro" } });
    expect(seen.at(-1)).toEqual([{ city: "Faro", nights: 2 }, rows[1]]);
  });

  it("say that one night in the last city is only the day home, beside its nights", () => {
    const route = (...stops: Array<[string, number]>) => stops.map(([city, nights]): RouteStop => ({ city, nights }));
    const { rerender } = render(<MultiCityRouteBuilder rows={route(["Paris", 3], ["Toulouse", 1], ["Marseille ", 1])} onChange={() => {}} />);
    const hint = screen.getByText("wizard.multiCity.lastCityDayHome Marseille");
    const [first, second, last] = screen.getAllByRole("spinbutton");
    expect(last.getAttribute("aria-describedby")).toBe(hint.id);
    expect(first.hasAttribute("aria-describedby") || second.hasAttribute("aria-describedby")).toBe(false);

    const quiet = [
      route(["Paris", 1], ["Marseille", 2]),
      route(["Paris", 3], ["", 1]),
      // Back to the first city for the flight.
      route(["Paris", 3], ["Marseille", 2], ["paris", 1]),
    ];
    for (const rows of quiet) {
      rerender(<MultiCityRouteBuilder rows={rows} onChange={() => {}} />);
      expect(screen.queryByText(/lastCityDayHome/)).toBeNull();
    }
  });

  it("keep a city typed by hand when nothing is picked", () => {
    const seen: RouteStop[][] = [];
    render(<MultiCityRouteBuilder rows={[{ city: "", nights: 2 }, { city: "", nights: 2 }]} onChange={(next) => seen.push(next)} />);
    fireEvent.change(screen.getByRole("combobox", { name: "wizard.multiCity.cityPlaceholder 1" }), { target: { value: "Faro" } });
    expect(seen.at(-1)).toEqual([
      { city: "Faro", nights: 2 },
      { city: "", nights: 2 },
    ]);
  });
});
