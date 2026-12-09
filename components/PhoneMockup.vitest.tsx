/** @vitest-environment jsdom */
import { readFileSync } from "fs";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { preload } from "react-dom";
import PhoneMockup from "./PhoneMockup";

vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  preload: vi.fn(),
}));

const WIDE = "(min-width: 1024px)";
const SHOT = "/screenshots/trip-barcelona-hero.webp";

beforeEach(() => vi.mocked(preload).mockClear());

describe("PhoneMockup loading", () => {
  it("with priorityMedia: asks for the screenshot first only where the media matches, and the image waits", () => {
    const img = render(<PhoneMockup screenImage={SHOT} priorityMedia={WIDE} />).container.querySelector("img")!;
    expect(preload).toHaveBeenCalledTimes(1);
    const [href, opts] = vi.mocked(preload).mock.calls[0];
    expect(opts).toMatchObject({ as: "image", fetchPriority: "high", media: WIDE });
    // The hint must name the very files the image chooses from, or the browser fetches twice.
    expect(opts?.imageSrcSet).toBe(img.getAttribute("srcset"));
    expect(opts?.imageSizes).toBe(img.getAttribute("sizes"));
    expect(href).toBe(img.getAttribute("src"));
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(img.getAttribute("fetchpriority")).toBeNull();
  });

  it("with priority: loads first everywhere, as before", () => {
    const img = render(<PhoneMockup screenImage={SHOT} priority />).container.querySelector("img")!;
    expect(img.getAttribute("loading")).not.toBe("lazy");
  });

  it("with neither: waits for the screen, no hint", () => {
    const img = render(<PhoneMockup screenImage={SHOT} />).container.querySelector("img")!;
    expect(img.getAttribute("loading")).toBe("lazy");
    expect(preload).not.toHaveBeenCalled();
  });
});

describe("the homepage hero mockup", () => {
  // It sits in a column hidden below lg (1024 px): `priority` there made every phone download it.
  const page = readFileSync(path.join(__dirname, "..", "app", "[locale]", "page.tsx"), "utf8");
  const line = page.split("\n").find((l) => l.includes("screenImage={APP_SCREENSHOTS.hero}"))!;

  it("is asked for first only on the screens that show it", () => {
    expect(page).toMatch(/hidden lg:flex[^\n]*\n(?:[^\n]*\n){0,6}[^\n]*screenImage=\{APP_SCREENSHOTS\.hero\}/);
    expect(line).toContain(`priorityMedia="${WIDE}"`);
    expect(line).not.toMatch(/\spriority[\s/>]/);
  });
});
