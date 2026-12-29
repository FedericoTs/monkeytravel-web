import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ActivityCardTips, ActivityKindIcon } from "./ActivityCardParts";

describe("an activity's kind glyph", () => {
  it.each(["restaurant", "attraction", "activity", "transport"] as const)("draws %s at the size it is given", (kind) => {
    const { container } = render(<ActivityKindIcon kind={kind} className="w-3 h-3" />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("class")).toBe("w-3 h-3");
    expect(svg?.querySelector("path")).not.toBeNull();
  });

  it("draws the four kinds differently", () => {
    const paths = (["restaurant", "attraction", "activity", "transport"] as const).map(
      (kind) => render(<ActivityKindIcon kind={kind} className="w-4 h-4" />).container.innerHTML
    );
    expect(new Set(paths).size).toBe(4);
  });

  it.each(["museum", "shopping", "cafe"] as const)("draws nothing for %s", (kind) => {
    const { container } = render(<ActivityKindIcon kind={kind} className="w-4 h-4" />);
    expect(container.innerHTML).toBe("");
  });
});

describe("a card's expanded panel", () => {
  it("shows the tips under the label", () => {
    render(<ActivityCardTips tips={["Go at opening", "Look up"]} label="Insider Tips" />);
    expect(screen.getByText("Insider Tips")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["•Go at opening", "•Look up"]);
  });
});
