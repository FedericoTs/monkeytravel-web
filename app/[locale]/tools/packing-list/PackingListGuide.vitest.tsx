/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import enTools from "@/messages/en/tools.json";
import esTools from "@/messages/es/tools.json";
import itTools from "@/messages/it/tools.json";
import ptTools from "@/messages/pt/tools.json";
import PackingListGuide, { guideWords } from "./PackingListGuide";

/** The help under the packing list says everything it was written to say, and only what the tool does. */

const TOOLS: Record<string, unknown> = { en: enTools, es: esTools, it: itTools, pt: ptTools };

afterEach(cleanup);

function at(node: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((n, key) => (n as Record<string, unknown> | undefined)?.[key], node);
}

// Like next-intl's translator, but a missing message fails the test instead of showing its key.
const translator = (locale: string) => (key: string) => {
  const value = at(TOOLS[locale], `packingGuide.${key}`);
  if (typeof value !== "string") throw new Error(`${locale}: no packingGuide.${key}`);
  return value;
};

function strings(node: unknown, path = ""): Array<[string, string]> {
  if (typeof node === "string") return [[path, node]];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
}

const guide = (locale: string) => at(TOOLS[locale], "packingGuide");
const tool = (locale: string, key: string) => at(TOOLS[locale], `packingList.${key}`);
const lower = (text: string) => text.toLocaleLowerCase();

describe.each(["en", "es", "it", "pt"])("the packing list's help in %s", (locale) => {
  it("has every message English has, and no other", () => {
    expect(strings(guide(locale)).map(([path]) => path)).toEqual(strings(guide("en")).map(([path]) => path));
    for (const [path, text] of strings(guide(locale))) expect(text.trim(), path).not.toBe("");
  });

  it("shows every one of its messages on the page", () => {
    const { container } = render(<PackingListGuide words={guideWords(translator(locale))} />);
    for (const [path, text] of strings(guide(locale))) expect(container.textContent, path).toContain(text);
  });

  it("names every kind of trip the form offers", () => {
    const body = lower(translator(locale)("steps.trip.body"));
    for (const label of Object.values(tool(locale, "styles") as Record<string, string>)) expect(body).toContain(lower(label));
  });

  it("names every group the list comes in", () => {
    const body = lower(translator(locale)("steps.pack.body"));
    for (const label of Object.values(tool(locale, "categories") as Record<string, string>)) expect(body).toContain(lower(label));
  });

  it("calls the buttons it points to by the names they have", () => {
    const save = translator(locale)("faq.save.a");
    expect(save).toContain(tool(locale, "pdfDownload"));
    expect(save).toContain(tool(locale, "shareCta"));
    expect(translator(locale)("faq.plan.a")).toContain((tool(locale, "planTripCta") as string).replace(/\s*→$/, ""));
  });
});

describe("the help's layout", () => {
  it("is three titled parts: the steps in order, the climates, the questions", () => {
    render(<PackingListGuide words={guideWords(translator("en"))} />);
    const en = enTools.packingGuide;
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      en.howTitle,
      en.climatesTitle,
      en.faqTitle,
    ]);

    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps.map((step) => within(step).getByRole("heading", { level: 3 }).textContent)).toEqual([
      en.steps.where.title,
      en.steps.trip.title,
      en.steps.pack.title,
    ]);

    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(Object.values(en.climates).map((c) => c.title));
    const questions = screen.getAllByRole("heading", { level: 3 }).slice(steps.length).map((h) => h.textContent);
    expect(questions).toEqual(Object.values(en.faq).map((f) => f.q));
  });

  it("carries no structured data of its own", () => {
    const { container } = render(<PackingListGuide words={guideWords(translator("en"))} />);
    expect(container.querySelector("script")).toBeNull();
  });
});
