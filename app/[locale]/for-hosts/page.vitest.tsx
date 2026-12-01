/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/messages/en/hosts.json";
import it_ from "@/messages/it/hosts.json";

/** The page where a host makes their link: found by search in each language, with the builder handed its words. */

const catalogs: Record<string, unknown> = { en: { hosts: en }, it: { hosts: it_ } };
const worded = (locale: string, path: string) =>
  path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], catalogs[locale]);

let rendering = "en";
vi.mock("next-intl/server", () => ({
  getTranslations: async (asked: string | { locale: string; namespace: string }) => {
    const namespace = typeof asked === "string" ? asked : asked.namespace;
    const locale = typeof asked === "string" ? rendering : asked.locale;
    const raw = (key: string) => worded(locale, `${namespace}.${key}`);
    // As the real one: a message with a {value} in it can't be asked for without that value.
    const translate = (key: string, values?: Record<string, string>) => {
      const message = String(raw(key));
      if (/\{\w+\}/.test(message) && !values) throw new Error(`${key} needs its values`);
      return message.replace(/\{(\w+)\}/g, (whole, name: string) => values?.[name] ?? whole);
    };
    return Object.assign(translate, { raw });
  },
  setRequestLocale: (locale: string) => {
    rendering = locale;
  },
}));
vi.mock("@/components/Navbar", () => ({ default: () => null }));
vi.mock("@/components/Footer", () => ({ default: () => null }));
vi.mock("@/components/hosts/HostLinkBuilder", () => ({ default: () => null }));
vi.mock("@/lib/i18n/routing", () => ({
  Link: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const { default: ForHostsPage, generateMetadata } = await import("./page");
const { default: HostLinkBuilder } = await import("@/components/hosts/HostLinkBuilder");

const at = (locale: string) => ({ params: Promise.resolve({ locale }) });

/** The first element of `type` in what the page returned. */
function find(node: unknown, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  if (node.type === type) return node as ReactElement<Record<string, unknown>>;
  return find((node.props as { children?: unknown }).children, type);
}

describe("the page for hosts", () => {
  it("can be found by search, at its own address in each language", async () => {
    const english = await generateMetadata(at("en"));
    expect(english.robots).toEqual({ index: true, follow: true });
    expect(english.title).toBe(en.meta.title);
    expect(english.alternates?.canonical).toBe("https://monkeytravel.app/for-hosts");
    expect(english.alternates?.languages).toMatchObject({
      en: "https://monkeytravel.app/for-hosts",
      es: "https://monkeytravel.app/es/for-hosts",
      it: "https://monkeytravel.app/it/for-hosts",
      pt: "https://monkeytravel.app/pt/for-hosts",
      "x-default": "https://monkeytravel.app/for-hosts",
    });

    const italian = await generateMetadata(at("it"));
    expect(italian.title).toBe(it_.meta.title);
    expect(italian.alternates?.canonical).toBe("https://monkeytravel.app/it/for-hosts");
    expect(italian.openGraph?.images).toHaveLength(1);
  });

  it("hands the builder every word it shows, with the message still holding its blanks", async () => {
    const labels = find(await ForHostsPage(at("en")), HostLinkBuilder)?.props.labels as Record<string, string | string[]>;
    expect(labels.title).toBe(en.builder.title);
    expect(labels.message).toBe(en.builder.message);
    expect(labels.messageNoTips).toBe(en.builder.messageNoTips);
    expect(labels.tipLabel).toBe("Place {n}");
    expect(labels.tipExamples).toEqual([en.builder.tipExample1, en.builder.tipExample2, en.builder.tipExample3]);
    for (const [name, value] of Object.entries(labels)) expect(value, name).not.toHaveLength(0);
    // Everything in the catalog for the builder reaches it: the three examples as one list.
    expect(Object.keys(labels).sort()).toEqual(
      [...Object.keys(en.builder).filter((key) => !key.startsWith("tipExample")), "tipExamples"].sort(),
    );
  });

  it("says what a guest gets and answers the hosts' questions, in the page's language", async () => {
    const html = renderToStaticMarkup(await ForHostsPage(at("it")));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain(it_.hero.title);
    for (const part of Object.values(it_.gets)) {
      if (typeof part !== "string") expect(html).toContain(part.title);
    }
    for (const part of Object.values(it_.faq)) {
      if (typeof part !== "string") expect(html).toContain(part.q);
    }
    expect(html).not.toContain(en.hero.title);
  });

  it("leads to the guide on what to recommend, in the page's language", async () => {
    const html = renderToStaticMarkup(await ForHostsPage(at("it")));
    expect(html).toContain(`${it_.guide.lead} <a href="/blog/local-recommendations-for-guests"`);
    expect(html).toContain(`>${it_.guide.link}</a>`);
  });
});
