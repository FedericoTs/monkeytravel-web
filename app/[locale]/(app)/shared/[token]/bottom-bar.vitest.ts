import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

/**
 * The shared page's fixed bottom bars sit on top of the mobile nav. At
 * bottom-0 the nav covered the owner's "sign up to keep it" link, and a tap
 * there opened "new trip" instead.
 */
describe("shared page fixed bars", () => {
  const source = readFileSync(
    join(process.cwd(), "components", "trip", "SharedTripAsks.tsx"),
    "utf8",
  );
  const bar = source.match(/const BOTTOM_BAR =\s+"([^"]*)"/)?.[1] ?? "";

  it("are offset by the mobile nav's published height", () => {
    expect(source.match(/data-testid="trip-bottom-bar"\s+className=\{BOTTOM_BAR\}/g)?.length).toBe(2);
    expect(bar).not.toContain("bottom-0");
    expect(bar).toContain("bottom-[var(--mt-nav-h,0px)]");
  });

  // A signed-out friend's page has no nav: the bar is then the last thing on the screen.
  it("keep clear of a phone's home indicator when no nav is under them", () => {
    expect(bar).toContain("pb-[max(1rem,calc(env(safe-area-inset-bottom)_-_var(--mt-nav-h,0px)))]");
    expect(bar).not.toMatch(/(^| )p-4( |$)/);
  });
});
