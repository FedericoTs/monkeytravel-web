import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { linkDates } from "@/lib/wizard/link-dates";
import { EVENT_GUIDES, eventDates } from "./event-dates";

/**
 * An event's guide opens the planner on the event's own days: one window for the whole guide, and one per ranked
 * place, by the number every language's copy gives it.
 */

const BEFORE_ALL = "2026-12-01";
const RANKED = /^## (\d{1,2})\. .+? [—–] /gm;
const ranksIn = (slug: string, locale: string) => {
  const dir = locale === "en" ? "content/blog" : `content/blog/${locale}`;
  const markdown = readFileSync(join(process.cwd(), dir, `${slug}.md`), "utf8").replace(/\r/g, "");
  return [...markdown.matchAll(RANKED)].map((m) => Number(m[1]));
};

describe("eventDates", () => {
  it("gives a guide its window and its places' windows", () => {
    const lunar = eventDates("lunar-new-year-where-to-celebrate", BEFORE_ALL);
    expect(lunar.all).toEqual({ start: "2027-02-05", end: "2027-02-08" });
    expect(lunar.ranked.get(9)).toEqual({ start: "2027-02-06", end: "2027-02-07" });
    expect(lunar.ranked.get(12)).toEqual({ start: "2027-02-19", end: "2027-02-21" });
  });

  it("has no window for a place whose date isn't out", () => {
    const lunar = eventDates("lunar-new-year-where-to-celebrate", BEFORE_ALL);
    expect(lunar.ranked.has(5)).toBe(false);
    expect(lunar.ranked.has(10)).toBe(false);
    expect(eventDates("carnival-around-the-world", BEFORE_ALL).ranked.has(11)).toBe(false);
  });

  it("gives a guide a window without places", () => {
    const easter = eventDates("where-to-go-at-easter", BEFORE_ALL);
    expect(easter.all).toEqual({ start: "2027-03-25", end: "2027-03-28" });
    expect(easter.ranked.size).toBe(0);
  });

  it("drops a window once it has begun, place by place", () => {
    const later = eventDates("lunar-new-year-where-to-celebrate", "2027-02-06");
    expect(later.all).toBeNull();
    expect(later.ranked.has(1)).toBe(false);
    expect(later.ranked.get(9)).toEqual({ start: "2027-02-06", end: "2027-02-07" });
    expect(later.ranked.get(12)).toEqual({ start: "2027-02-19", end: "2027-02-21" });
  });

  it("is empty for any other post", () => {
    for (const slug of ["golden-week", "fallas-and-feria-de-abril", "where-to-go-in-march", "toString", "__proto__"]) {
      const none = eventDates(slug, BEFORE_ALL);
      expect(none.all, slug).toBeNull();
      expect(none.ranked.size, slug).toBe(0);
    }
  });
});

describe("the windows", () => {
  it("are trips the planner takes, in 2027", () => {
    for (const slug of EVENT_GUIDES) {
      const { all, ranked } = eventDates(slug, BEFORE_ALL);
      for (const window of [all, ...ranked.values()].filter((w) => w !== null)) {
        expect(linkDates(window.start, window.end), `${slug} ${window.start}`).toEqual(window);
        expect(window.start.slice(0, 4), slug).toBe("2027");
      }
    }
  });

  it("belong to a guide in each language", () => {
    for (const slug of EVENT_GUIDES) {
      for (const locale of ["en", "es", "it", "pt"]) expect(() => ranksIn(slug, locale), `${slug} ${locale}`).not.toThrow();
    }
  });

  it("number places each language's copy ranks the same way", () => {
    for (const slug of EVENT_GUIDES) {
      const { ranked } = eventDates(slug, BEFORE_ALL);
      if (ranked.size === 0) continue;
      const en = ranksIn(slug, "en");
      for (const rank of ranked.keys()) expect(en, `${slug} ${rank}`).toContain(rank);
      for (const locale of ["es", "it", "pt"]) expect(ranksIn(slug, locale), `${slug} ${locale}`).toEqual(en);
    }
  });
});
