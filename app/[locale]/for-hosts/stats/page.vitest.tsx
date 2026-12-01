/** @vitest-environment node */
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/messages/en/hosts.json";
import { hostTag } from "@/lib/hosts/host-key";

/** A host's private stats: the counts for their link's tag, read with the key only they hold. */

const worded = (path: string) => path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], { hosts: en });
vi.mock("next-intl/server", () => ({
  getTranslations: async (asked: string | { namespace: string }) => {
    const namespace = typeof asked === "string" ? asked : asked.namespace;
    return (key: string) => String(worded(`${namespace}.${key}`));
  },
  setRequestLocale: () => {},
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "s-host" }) }) }));
vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
const hostCounts = vi.fn();
vi.mock("@/lib/hosts/host-stats", () => ({ hostCounts: (...args: unknown[]) => hostCounts(...args) }));
const logged = vi.fn();
vi.mock("@/lib/analytics/funnel-events", () => ({ logFunnelEventServer: (...args: unknown[]) => logged(...args) }));

const { default: HostStatsPage, generateMetadata, dynamic } = await import("./page");

const KEY = "abcdefghijklmnop";
/** The words as the page's HTML writes them: an apostrophe as &#x27;. */
const asHtml = (words: string) => words.replace(/'/g, "&#x27;");
const open = async (k?: string | string[]) =>
  renderToStaticMarkup(await HostStatsPage({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve(k === undefined ? {} : { k }) }));

beforeEach(() => {
  hostCounts.mockReset();
  logged.mockReset();
});

describe("a host's stats page", () => {
  it("shows how many guests opened the link and started a plan, read by the key's tag", async () => {
    hostCounts.mockResolvedValue({ opened: 12, started: 5 });
    const html = await open(KEY);
    const tag = await hostTag(KEY);
    expect(hostCounts).toHaveBeenCalledWith(tag);
    expect(html).toContain(en.stats.title);
    expect(html).toContain(en.stats.period);
    expect(html).toContain(`${en.stats.opened}</dt><dd class="mt-2 text-5xl font-bold text-slate-900">12</dd>`);
    expect(html).toContain(`${en.stats.started}</dt><dd class="mt-2 text-5xl font-bold text-slate-900">5</dd>`);
    expect(html).toContain(asHtml(en.stats.note));
    expect(html).not.toContain(KEY);
    expect(logged).toHaveBeenCalledWith({ event_type: "host_stats_opened", session_id: "s-host", metadata: { host: tag } });
  });

  it("says plainly when the counts can't be read, rather than showing nought", async () => {
    hostCounts.mockResolvedValue(null);
    const html = await open(KEY);
    expect(html).toContain(asHtml(en.stats.unavailable));
    expect(html).not.toContain("<dd");
  });

  it.each<[string, string | string[] | undefined]>([
    ["no key", undefined],
    ["a key cut short", "abcdefgh"],
    ["a key with other signs", "ABCDEFGH-ijklmno"],
  ])("explains a stats link with %s, and reads nothing", async (_name, k) => {
    const html = await open(k);
    expect(html).toContain(asHtml(en.stats.missingTitle));
    expect(html).toContain(asHtml(en.stats.missingBody));
    expect(hostCounts).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it("always leads back to making a link", async () => {
    expect(await open()).toContain(`<a href="/for-hosts"`);
  });

  it("stays out of search and is read fresh each time", async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) });
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.referrer).toBe("no-referrer");
    expect(meta.title).toBe(en.stats.metaTitle);
    expect(dynamic).toBe("force-dynamic");
  });
});
