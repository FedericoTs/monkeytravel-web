import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/**
 * Guards the hardcoded LASTMOD_* constants in app/sitemap.ts against silent rot.
 *
 * Hardcoding them is deliberate — see the comment in sitemap.ts. An inaccurate
 * lastmod is worse than a stale one, so we don't want a build stamping "today"
 * on every URL. But the values still have to be MAINTAINED: one that falls
 * behind its content is invisible in two places at once. Google is told the
 * page has not changed, and `scripts/indexnow-submit.mts --since N` filters on
 * lastmod, so the page is silently dropped from every IndexNow submission.
 *
 * This reads the constants out of sitemap.ts as TEXT rather than importing it.
 * sitemap.ts is a Next route module whose default export Next owns, and it
 * pulls in `server-only` transitively — parsing avoids both problems.
 *
 * Skips (does not fail) when git history isn't available: a shallow CI clone
 * has no real dates to compare against, and a false failure there would be
 * worse than no check.
 */

const SITEMAP = join(__dirname, "sitemap.ts");
const REPO = join(__dirname, "..");

/** Files whose change means that content type genuinely changed. */
const COVERAGE: Record<string, string[]> = {
  // The homepage renders from landing.json — there is no home.json. The
  // dead-path assertion below caught that when this list first claimed one.
  LASTMOD_HOMEPAGE: [
    "app/[locale]/page.tsx",
    "components/home",
    "components/marketing",
    "messages/en/landing.json",
  ],
  LASTMOD_AUTHORS: ["app/[locale]/about/authors", "lib/blog/authors.ts"],
  LASTMOD_LONG_WEEKENDS: [
    "app/[locale]/ponti-2027",
    "app/[locale]/puentes-2027",
    "app/[locale]/puentes-2027-mexico",
    "app/[locale]/feriados-2027-argentina",
    "app/[locale]/festivos-2027-colombia",
    "app/[locale]/feriados-2027-peru",
    "app/[locale]/pontes-2027",
    "app/[locale]/feriados-prolongados-2027",
    "app/[locale]/long-weekends-2027",
    "app/[locale]/bank-holidays-2027",
    "app/[locale]/long-weekends-2027-india",
    "app/[locale]/long-weekends-2027-canada",
    "app/[locale]/long-weekends-2027-australia",
    "app/[locale]/long-weekends-2027-singapore",
    "app/[locale]/long-weekends-2027-malaysia",
    "app/[locale]/feriados-2027-chile",
    "components/long-weekends",
    "lib/long-weekends",
  ],
  LASTMOD_LANDING: [
    "app/[locale]/free-ai-trip-planner",
    "app/[locale]/backpacker",
    "app/[locale]/budget-trip-planner",
    "app/[locale]/family-trip-planner",
    "app/[locale]/group-trip-planner",
    "app/[locale]/solo-trip-planner",
    "app/[locale]/weekend-trip-planner",
    "app/[locale]/multi-city-trip-planner",
    "app/[locale]/ai-itinerary-generator",
    "app/[locale]/honeymoon-planner",
    "app/[locale]/japan-trip-planner",
    "app/[locale]/italy-trip-planner",
    "components/landing",
    // The pages' copy, as messages/en/landing.json is the homepage's.
    "messages/en/freeTripPlanner.json",
    "messages/en/backpacker.json",
    "messages/en/budgetTripPlanner.json",
    "messages/en/familyTripPlanner.json",
    "messages/en/groupTripPlanner.json",
    "messages/en/soloTripPlanner.json",
    "messages/en/weekendTripPlanner.json",
    "messages/en/multiCityTripPlanner.json",
    "messages/en/aiItineraryGenerator.json",
    "messages/en/honeymoonPlanner.json",
    "messages/en/japanTripPlanner.json",
    "messages/en/italyTripPlanner.json",
  ],
  LASTMOD_TOOLS: ["app/[locale]/tools", "app/[locale]/where-should-i-go", "messages/en/match.json"],
  LASTMOD_EXPLORE: ["app/[locale]/(app)/explore"],
  LASTMOD_DESTINATIONS: [
    "lib/destinations/data.ts",
    "app/[locale]/destinations",
    "messages/en/destinations.json",
    "public/images/destinations",
  ],
  LASTMOD_LEGAL: ["app/[locale]/privacy", "app/[locale]/terms", "lib/legal"],
  LASTMOD_HOSTS: ["app/[locale]/for-hosts", "components/hosts", "messages/en/hosts.json"],
};

function gitAvailable(): boolean {
  try {
    const shallow = execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
      cwd: REPO,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return shallow === "false";
  } catch {
    return false;
  }
}

/**
 * Commits that touched a constant's files without changing what its pages
 * show. Subjects typed perf, chore, test, refactor, ci, build, style or docs
 * never do; list the odd fix here by sha. Listing beats a false lastmod bump.
 */
const NOT_CONTENT: Record<string, string[]> = {};
const NOT_CONTENT_SUBJECT = /^(perf|chore|test|refactor|ci|build|style|docs)(\([^)]*\))?!?:/;

/** YYYY-MM-DD of the newest content commit touching any of `paths`, or null. */
function lastCommitDate(name: string, paths: string[]): string | null {
  try {
    const out = execFileSync(
      "git",
      ["log", "--format=%H %ad %s", "--date=short", "--", ...paths],
      { cwd: REPO, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();
    const skip = new Set(NOT_CONTENT[name] ?? []);
    for (const line of out.split("\n")) {
      const [sha, date, ...subject] = line.split(" ");
      if (skip.has(sha) || NOT_CONTENT_SUBJECT.test(subject.join(" "))) continue;
      return /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? date : null;
    }
    return null;
  } catch {
    return null;
  }
}

function declaredValue(source: string, name: string): string | null {
  const m = new RegExp(`const\\s+${name}\\s*=\\s*"(\\d{4}-\\d{2}-\\d{2})"`).exec(source);
  return m ? m[1] : null;
}

describe("sitemap LASTMOD constants track real content changes", () => {
  const source = readFileSync(SITEMAP, "utf-8");
  const haveGit = gitAvailable();

  for (const [name, paths] of Object.entries(COVERAGE)) {
    it(`${name} is not behind its content`, () => {
      const declared = declaredValue(source, name);
      expect(declared, `${name} not found in sitemap.ts`).not.toBeNull();

      if (!haveGit) return; // shallow clone / no git — nothing trustworthy to compare
      const actual = lastCommitDate(name, paths);
      if (!actual) return; // paths matched no history (renamed?) — don't fail blind

      expect(
        declared! >= actual,
        `${name} declares ${declared} but ${paths[0]} et al. last changed ${actual}. ` +
          `Bump the constant in app/sitemap.ts. Stale lastmod also removes these URLs ` +
          `from 'npm run seo:indexnow -- --since N', which filters on lastmod.`,
      ).toBe(true);
    });
  }

  it("declares no lastmod in the future", () => {
    const today = new Date().toISOString().slice(0, 10);
    for (const name of Object.keys(COVERAGE)) {
      const declared = declaredValue(source, name);
      expect(declared! <= today, `${name} declares ${declared}, which is in the future`).toBe(true);
    }
  });

  it("every covered path still exists, so the guard cannot silently pass", () => {
    if (!haveGit) return;
    for (const [name, paths] of Object.entries(COVERAGE)) {
      for (const p of paths) {
        const tracked = execFileSync("git", ["ls-files", "--", p], {
          cwd: REPO,
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        expect(
          tracked.length > 0,
          `${name} covers "${p}", which matches no tracked file — the guard for ` +
            `that path is dead. Update COVERAGE in this file.`,
        ).toBe(true);
      }
    }
  });
});
