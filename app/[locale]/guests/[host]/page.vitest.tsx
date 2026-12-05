/** @vitest-environment node */
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/messages/en/hosts.json";
import { guestPath } from "@/lib/hosts/guest-link";

/** The page a host's link brings their guest to: the host's words as text, and one way on to the planner. */

const worded = (path: string) => path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], { hosts: en });

vi.mock("next-intl/server", () => ({
  getTranslations: async (asked: string | { namespace: string }) => {
    const namespace = typeof asked === "string" ? asked : asked.namespace;
    return (key: string, values: Record<string, string> = {}) =>
      String(worded(`${namespace}.${key}`)).replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
  },
  setRequestLocale: () => {},
}));
vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/hosts/GuestLinkPing", () => ({
  default: ({ tag }: { tag: string }) => <i data-ping={tag} />,
  PlanMyStayLink: ({ href, tag, className, children }: { href: string; tag: string | null; className?: string; children: ReactNode }) => (
    <a href={href} className={className} data-tag={tag ?? ""}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/Footer", () => ({ default: () => null }));

const { default: GuestPage, generateMetadata, dynamic, dynamicParams } = await import("./page");

type Query = Record<string, string | string[]>;
const lucia = { place: "Casa Lucia", area: "Trastevere", city: "Rome, Italy", tips: ["Da Enzo al 29", "Villa Farnesina"] };
const queryOf = (path: string): Query => {
  const { searchParams } = new URL(path, "https://example.test");
  return Object.fromEntries([...new Set(searchParams.keys())].map((key) => [key, searchParams.getAll(key)]));
};
const asked = (query: Query) => ({ params: Promise.resolve({ locale: "en", host: "casa-lucia-rome" }), searchParams: Promise.resolve(query) });
const open = async (query: Query) => renderToStaticMarkup(await GuestPage(asked(query)));
const links = (html: string) => [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

describe("a guest's page", () => {
  it("says whose place it is, shows what the host recommends and leads to the planner with all of it", async () => {
    const html = await open(queryOf(guestPath(lucia)));
    expect(html).toContain("<h1");
    expect(html).toContain("Plan your days in Rome, Italy");
    expect(html).toContain("Casa Lucia set this up for its guests");
    expect(html).toContain("Casa Lucia recommends");
    expect(html).toContain("Da Enzo al 29");
    expect(html).toContain("Villa Farnesina");
    expect(html).toContain("Written by your host.");

    expect(links(html)).toHaveLength(2);
    const planner = new URL(links(html)[0], "https://example.test");
    expect(planner.pathname).toBe("/trips/new");
    expect(planner.searchParams.get("destination")).toBe("Rome, Italy");
    expect(planner.searchParams.get("stay")).toBe("Casa Lucia, Trastevere");
    expect(planner.searchParams.getAll("must")).toEqual(lucia.tips);
    expect(planner.searchParams.get("from")).toBe("host");
  });

  it("has no list of recommendations when the host wrote none", async () => {
    const html = await open({ s: "Casa Lucia", c: "Rome" });
    expect(html).toContain("Plan your days in Rome");
    expect(html).not.toContain("recommends");
    expect(html).not.toContain("<ul");
    expect(new URL(links(html)[0], "https://example.test").searchParams.getAll("must")).toEqual([]);
  });

  it("shows the host's words as text, never as markup", async () => {
    const html = await open({ s: "Tom & Jerry's", c: "Rome", t: ['The "Old" Bridge'] });
    expect(html).toContain("Tom &amp; Jerry&#x27;s recommends");
    expect(html).toContain("The &quot;Old&quot; Bridge");
  });

  it("tells a guest with a place of their own where to make a link like it, after the way to the planner", async () => {
    const html = await open(queryOf(guestPath(lucia)));
    expect(links(html)).toEqual([expect.stringMatching(/^\/trips\/new\?/), "/for-hosts"]);
    expect(html).toContain(`${en.guest.hostToo} <a href="/for-hosts"`);
    expect(html).toContain(`>${en.guest.hostTooLink}</a>`);
    expect(html.indexOf(en.guest.cta)).toBeLessThan(html.indexOf(en.guest.hostToo));
  });

  it.each<[string, Query]>([
    ["nothing", {}],
    ["no city", { s: "Casa Lucia" }],
    ["no place", { c: "Rome" }],
    ["a place that isn't plain words", { s: "<img src=x>", c: "Rome" }],
    ["a city that is an address to follow", { s: "Casa Lucia", c: "https://example.test" }],
  ])("still leads somewhere when the link holds %s", async (_name, query) => {
    const html = await open(query);
    expect(html).toContain(en.guest.missingTitle);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("example.test");
    expect(links(html)).toEqual(["/trips/new"]);
  });
});

describe("how the page is served", () => {
  it("is drawn for each link, whatever name its address carries", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(dynamicParams).toBe(true);
  });

  it("stays out of search, and names the place where the link is previewed", async () => {
    const metadata = await generateMetadata(asked(queryOf(guestPath(lucia))));
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.title).toBe("Casa Lucia: plan your stay in Rome, Italy");
    expect(metadata.description).toBe("A free day-by-day plan for your stay in Rome, Italy, built around Casa Lucia.");
    expect(metadata.openGraph).toMatchObject({ title: "Casa Lucia: plan your stay in Rome, Italy", siteName: "MonkeyTravel" });
    expect(metadata.openGraph?.images).toHaveLength(1);
  });

  it("is named for what is missing when the link has no details", async () => {
    const metadata = await generateMetadata(asked({}));
    expect(metadata.title).toBe(en.guest.missingTitle);
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("the host's count", () => {
  it("counts a guest's visit and their way to the planner by the link's tag", async () => {
    const html = await open({ ...queryOf(guestPath(lucia)), h: "a1b2c3d4" });
    expect(html).toContain('data-ping="a1b2c3d4"');
    expect(html).toContain('data-tag="a1b2c3d4"');
  });

  it.each<[string, Query]>([
    ["a link made before tags", queryOf(guestPath(lucia))],
    ["a tag of the wrong shape", { ...queryOf(guestPath(lucia)), h: "A1B2-3D4" }],
    ["a tag on a link missing its details", { c: "Rome", h: "a1b2c3d4" }],
  ])("counts nothing for %s", async (_name, query) => {
    const html = await open(query);
    expect(html).not.toContain("data-ping");
    expect(html).not.toContain('data-tag="a1b2c3d4"');
  });
});
