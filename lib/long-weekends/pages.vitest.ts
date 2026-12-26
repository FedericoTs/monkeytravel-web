import { describe, expect, it } from "vitest";
import { getPostBySlug } from "@/lib/blog/api";
import { LONG_WEEKEND_PAGES, LONG_WEEKEND_SLUGS, longWeekendsPath } from "./pages";

describe("the long-weekend pages", () => {
  // The 2027 travel calendar post holds each language's holiday tables, and sends its readers on to the planner.
  it("are each linked from the 2027 travel calendar post in their own language, at their own address", async () => {
    for (const slug of LONG_WEEKEND_SLUGS) {
      const { locale } = LONG_WEEKEND_PAGES[slug];
      const post = await getPostBySlug("2027-travel-calendar", locale);
      expect(post?.html, `${slug} in the ${locale} post`).toContain(`href="${longWeekendsPath(slug)}"`);
    }
  });
});
