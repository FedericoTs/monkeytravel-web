import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";

/**
 * The site shows its own pictures with no credit, which only a Pexels photo (or our own work) allows. So the
 * prebuild runs `scripts/public-images.mjs --check`, which fails on any picture in public/ without a record of
 * where it came from. The first test runs it on the real files; the rest on fixture folders.
 */
describe("site pictures guard", () => {
  it("every picture in public/ has a recorded source (scripts/public-images.mjs --check)", () => {
    expect(() => execFileSync("node", ["scripts/public-images.mjs", "--check"], { stdio: "pipe" })).not.toThrow();
  });
});

describe("site pictures records", () => {
  const SCRIPT = resolve("scripts/public-images.mjs");
  let dir = "";

  const pexels = (file: string, id = 4242) => ({
    file,
    photographer: "A Photographer",
    url: `https://www.pexels.com/photo/a-view-${id}/`,
    pexels_id: id,
  });

  /** Writes pictures (paths under public/) and each folder's CREDITS.json. */
  function fixture(pictures: string[], credits: Record<string, object[]>) {
    dir = mkdtempSync(join(tmpdir(), "pictures-"));
    for (const p of pictures) {
      mkdirSync(dirname(join(dir, "public", p)), { recursive: true });
      writeFileSync(join(dir, "public", p), "picture");
    }
    for (const [folder, list] of Object.entries(credits)) {
      mkdirSync(join(dir, "public", folder), { recursive: true });
      writeFileSync(join(dir, "public", folder, "CREDITS.json"), JSON.stringify(list));
    }
  }

  function check(unrecorded: string[] = []): { ok: boolean; out: string } {
    try {
      const out = execFileSync("node", [SCRIPT, "--check"], {
        cwd: dir,
        env: { ...process.env, PUBLIC_IMAGES_UNRECORDED: JSON.stringify(unrecorded) },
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

  it("passes when every picture, in every folder, has a Pexels or own record", () => {
    fixture(["logo.png", "images/blog/a.jpg", "images/blog/map.svg", "screens/home.webp"], {
      "": [{ file: "logo.png", own: "our logo" }],
      "images/blog": [pexels("a.jpg"), { file: "map.svg", own: "a map we drew" }],
      screens: [{ file: "home.webp", own: "a screenshot of our trip page", photos: [pexels("x", 77)] }],
    });
    const result = check();
    expect(result.ok).toBe(true);
    expect(result.out).toContain("4 of 4 with a recorded source");
  });

  it("fails on a picture with no record, and names only that one", () => {
    fixture(["images/blog/a.jpg", "images/blog/b.jpg"], { "images/blog": [pexels("a.jpg")] });
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("images/blog/b.jpg: no entry in CREDITS.json");
    expect(result.out).not.toContain("images/blog/a.jpg");
  });

  it("fails on a folder of pictures with no CREDITS.json at all", () => {
    fixture(["images/new/a.webp"], {});
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("images/new/a.webp: no entry in CREDITS.json");
  });

  it.each([
    ["no photographer", { ...pexels("a.jpg"), photographer: " " }, "no photographer"],
    ["a page on another site", { ...pexels("a.jpg"), url: "https://commons.wikimedia.org/wiki/File:A.jpg" }, "url is not a Pexels photo page"],
    ["a look-alike domain", { ...pexels("a.jpg"), url: "https://www.pexels.com.example.org/photo/a-view-4242/" }, "url is not a Pexels photo page"],
    ["a page that only names a Pexels page", { ...pexels("a.jpg"), url: "https://example.org/https://www.pexels.com/photo/a-view-4242/" }, "url is not a Pexels photo page"],
    ["a page past the photo page", { ...pexels("a.jpg"), url: "https://www.pexels.com/photo/a-view-4242/download/9/" }, "url is not a Pexels photo page"],
    ["an id that isn't the page's", { ...pexels("a.jpg"), pexels_id: 9 }, "pexels_id does not match the url"],
    ["own work that says nothing", { file: "a.jpg", own: "  " }, "own: says nothing"],
    ["own work with an empty photo list", { file: "a.jpg", own: "a screenshot", photos: [] }, "photos: not a list of Pexels records"],
    ["a screenshot with a photo of unknown source", { file: "a.jpg", own: "a screenshot", photos: [{ photographer: "B" }] }, "a photo inside it: url is not a Pexels photo page"],
  ])("fails on %s", (_name, record, why) => {
    fixture(["images/blog/a.jpg"], { "images/blog": [record] });
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain(`images/blog/a.jpg: ${why}`);
  });

  it("fails on a CREDITS.json that isn't a list of records", () => {
    fixture(["images/blog/a.jpg"], {});
    writeFileSync(join(dir, "public", "images", "blog", "CREDITS.json"), JSON.stringify(pexels("a.jpg")));
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("images/blog/CREDITS.json: unreadable (not a list)");
  });

  it("fails on a record for a picture that isn't there", () => {
    fixture(["images/blog/a.jpg"], { "images/blog": [pexels("a.jpg"), pexels("gone.jpg", 5)] });
    const result = check();
    expect(result.ok).toBe(false);
    expect(result.out).toContain("images/blog/gone.jpg: a record for a picture that isn't there");
  });

  it("leaves the destination covers to their own check, and ignores files that aren't pictures", () => {
    fixture(["images/destinations/rome.jpg", "images/blog/notes.txt", "images/blog/data.json"], {});
    expect(check().ok).toBe(true);
  });

  it("lets a listed picture wait for its record, and says how many wait", () => {
    fixture(["images/blog/a.jpg", "images/blog/b.jpg"], { "images/blog": [pexels("a.jpg")] });
    const result = check(["images/blog/b.jpg"]);
    expect(result.ok).toBe(true);
    expect(result.out).toContain("1 of 2 with a recorded source; 1 still to record or replace");
  });

  it("fails once a listed picture is recorded or gone, so the list only shrinks", () => {
    fixture(["images/blog/a.jpg"], { "images/blog": [pexels("a.jpg")] });
    const result = check(["images/blog/a.jpg", "images/blog/old.jpg"]);
    expect(result.ok).toBe(false);
    expect(result.out).toContain("images/blog/a.jpg: recorded now, so delete its line in KNOWN_UNRECORDED");
    expect(result.out).toContain("images/blog/old.jpg: gone, so delete its line in KNOWN_UNRECORDED");
  });
});
