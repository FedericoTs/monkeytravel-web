import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Structural guard, defense-in-depth: run the EXACT check the `prebuild` step
 * (and every Vercel deploy) runs, so `npm test` fails for the same reasons a
 * deploy would — a missing cover, a cover without a recorded licence, OR a
 * destination slug that isn't a plain lowercase-hyphen literal. Invoking the
 * real script (rather than re-deriving slugs here) means there is one parser,
 * with no chance of the test and the build guard drifting apart.
 */
describe("destination covers guard", () => {
  it("every destination in data.ts has a cover with a recorded licence (scripts/destination-covers.mjs --check)", () => {
    expect(() =>
      execFileSync("node", ["scripts/destination-covers.mjs", "--check"], {
        stdio: "pipe",
      })
    ).not.toThrow();
  });
});

/**
 * The covers are shown with no visible credit, which only the Pexels licence allows. So `--check` also fails on
 * any picture in the covers folder without a Pexels record in CREDITS.json. These run the real script against a
 * fixture folder.
 */
describe("destination covers licence records", () => {
  const SCRIPT = resolve("scripts/destination-covers.mjs");
  const SLUGS = Array.from({ length: 20 }, (_, i) => `city-${String.fromCharCode(97 + i)}`);
  let dir = "";

  function fixture(credits: object[], extraPictures: string[] = []) {
    dir = mkdtempSync(join(tmpdir(), "covers-"));
    const covers = join(dir, "public", "images", "destinations");
    mkdirSync(covers, { recursive: true });
    writeFileSync(
      join(dir, "data.ts"),
      SLUGS.map((s) => `  {\n    slug: "${s}",\n    countryCode: "XX",\n  },\n`).join("")
    );
    for (const s of [...SLUGS, ...extraPictures]) writeFileSync(join(covers, `${s}.jpg`), "jpg");
    writeFileSync(join(covers, "CREDITS.json"), JSON.stringify(credits));
  }

  const pexels = (slug: string, id = 100 + SLUGS.indexOf(slug)) => ({
    slug,
    photographer: "A Photographer",
    url: `https://www.pexels.com/photo/a-city-view-${id}/`,
    pexels_id: id,
  });

  function check(): { ok: boolean; out: string } {
    try {
      const out = execFileSync("node", [SCRIPT, "--check"], {
        cwd: dir,
        env: { ...process.env, COVERS_DATA_TS: join(dir, "data.ts") },
        stdio: "pipe",
      });
      return { ok: true, out: out.toString() };
    } catch (e) {
      const err = e as { stdout?: Buffer; stderr?: Buffer };
      return { ok: false, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
    }
  }

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("passes when every cover has a Pexels record", () => {
    fixture(SLUGS.map((s) => pexels(s)));
    expect(check().ok).toBe(true);
  });

  it("fails on a cover with no record, and names only that one", () => {
    fixture(SLUGS.filter((s) => s !== "city-c").map((s) => pexels(s)));
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("city-c: no entry in CREDITS.json");
    expect(result.out).not.toContain("city-d:");
  });

  it("fails on a record that isn't a Pexels photo page (or only looks like one), has no photographer, or names another photo", () => {
    fixture(
      SLUGS.map((s) =>
        s === "city-a"
          ? { ...pexels(s), url: "https://commons.wikimedia.org/wiki/File:A_city_view.jpg" }
          : s === "city-b"
            ? { ...pexels(s), photographer: " " }
            : s === "city-e"
              ? { ...pexels(s), pexels_id: 999 }
              : s === "city-f"
                ? { ...pexels(s), url: "https://www.pexels.com.example.org/photo/a-city-view-105/" }
                : pexels(s)
      )
    );
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("city-a: url is not a Pexels photo page");
    expect(result.out).toContain("city-b: no photographer");
    expect(result.out).toContain("city-e: pexels_id does not match the url");
    expect(result.out).toContain("city-f: url is not a Pexels photo page");
  });

  it("fails on a picture in the folder that no destination uses, when it has no record", () => {
    fixture(SLUGS.map((s) => pexels(s)), ["old-city"]);
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("old-city: no entry in CREDITS.json");
  });

  it("fails when CREDITS.json can't be read", () => {
    fixture([]);
    writeFileSync(join(dir, "public", "images", "destinations", "CREDITS.json"), "{ not json");
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("CREDITS.json is missing or unreadable");
  });
});
