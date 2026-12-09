/** @vitest-environment jsdom */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import HeroDoodleBackground from "./HeroDoodleBackground";

vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  preload: vi.fn(),
}));

// The stylesheet hides the mascot below a width; its files must be named only above it, or every
// phone downloads a picture it never shows, beside the hero picture it is waiting for.
const css = readFileSync(path.join(__dirname, "HeroDoodleBackground.module.css"), "utf8");
const hiddenBelow = css.match(/@media \(max-width: ([\d.]+)px\)\s*\{[^}]*\.mascot[^}]*display:\s*none/);
const shownFrom = `(min-width: ${Math.ceil(Number(hiddenBelow?.[1]))}px)`;

const mascotPicture = (container: HTMLElement) =>
  [...container.querySelectorAll("picture")].find((p) => p.innerHTML.includes("mascot-"));

describe("hero mascot on phones", () => {
  it("is hidden by the stylesheet below a width the test can read", () => {
    expect(hiddenBelow).not.toBeNull();
    expect(shownFrom).toBe("(min-width: 1024px)");
  });

  it("names its files only for the screens that show it", () => {
    const picture = mascotPicture(render(<HeroDoodleBackground />).container);
    expect(picture).toBeDefined();
    const sources = [...picture!.querySelectorAll("source")];
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source.getAttribute("media")).toBe(shownFrom);
    // AVIF first, WebP for browsers without it: with no WebP source they would get the blank pixel.
    expect(sources.map((s) => s.getAttribute("type"))).toEqual(["image/avif", "image/webp"]);
    expect(sources[1].getAttribute("srcset")).toContain("mascot-480.webp");
  });

  it("falls back to a blank pixel, not to a mascot file", () => {
    const img = mascotPicture(render(<HeroDoodleBackground />).container)!.querySelector("img")!;
    expect(img.getAttribute("srcset")).toBeNull();
    expect(img.getAttribute("src")).toMatch(/^data:image\//);
    expect(img.getAttribute("loading")).toBeNull();
  });

  it("is left out of the centred hero, where it is always hidden", () => {
    const { container } = render(<HeroDoodleBackground layout="centered" />);
    expect(container.innerHTML).not.toContain("mascot-");
    expect(container.innerHTML).toContain("base-mobile.webp");
  });
});
