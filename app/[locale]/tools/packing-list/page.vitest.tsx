/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}`,
  setRequestLocale: () => {},
}));
vi.mock("@/lib/i18n/routing", () => ({ Link: () => null }));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("./PackingListClient", () => ({ default: () => null }));

const { default: PackingListPage } = await import("./page");
const { default: PackingListClient } = await import("./PackingListClient");
const { default: PackingListGuide, guideWords } = await import("./PackingListGuide");

/** The packing list page: the tool, then its help. */

// Every element the page returned, in the order they appear.
function elements(node: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((child) => elements(child, out));
  else if (isValidElement(node)) {
    out.push(node);
    elements((node.props as { children?: unknown }).children, out);
  }
  return out;
}

describe("the packing list page", () => {
  it("puts the help under the tool, in the help's own words", async () => {
    const all = elements(await PackingListPage({ params: Promise.resolve({ locale: "it" }) }));
    const tool = all.findIndex((el) => el.type === PackingListClient);
    const help = all.findIndex((el) => el.type === PackingListGuide);
    expect(tool).toBeGreaterThan(-1);
    expect(help).toBeGreaterThan(tool);
    expect(all[help].props).toEqual({ words: guideWords((key) => `tools.packingGuide.${key}`) });
  });
});
