// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { articleImages } from "./article-images";

/**
 * A post's 16:9 copy of its cover, for Google Discover: named first in the BlogPosting, and a real 1600x900 file.
 */
const SITE = "https://example.test";

describe("articleImages", () => {
  it("names the 16:9 copy first, then the cover", () => {
    expect(articleImages({ image: "/images/blog/a.jpg", imageWide: "/images/blog/a-wide.jpg" }, SITE)).toEqual([
      "https://example.test/images/blog/a-wide.jpg",
      "https://example.test/images/blog/a.jpg",
    ]);
  });

  it("names the cover alone for a post without a copy, and nothing for a post without a picture", () => {
    expect(articleImages({ image: "/images/blog/a.jpg" }, SITE)).toBe("https://example.test/images/blog/a.jpg");
    expect(articleImages({}, SITE)).toBeUndefined();
  });

  it("names a copy without a cover on its own", () => {
    expect(articleImages({ imageWide: "/images/blog/a-wide.jpg" }, SITE)).toEqual(["https://example.test/images/blog/a-wide.jpg"]);
  });
});

const ROOT = process.cwd();

describe("the post page", () => {
  it("names its BlogPosting's pictures with articleImages", () => {
    const page = readFileSync(join(ROOT, "app/[locale]/blog/[slug]/page.tsx"), "utf8");
    const schema = page.slice(page.indexOf("generateArticleSchema({"));
    expect(schema.slice(0, schema.indexOf("});"))).toContain("image: articleImages(frontmatter, SITE_URL),");
  });
});

const markdownFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? markdownFiles(p) : p.endsWith(".md") ? [p] : [];
  });
const WIDE = /^imageWide:\s*"?([^"\r\n]+)"?\s*$/m;
const wides = markdownFiles(join(ROOT, "content/blog")).flatMap((file) => {
  const m = readFileSync(file, "utf8").match(WIDE);
  return m ? [{ file: file.slice(ROOT.length + 1).replace(/\\/g, "/"), src: m[1] }] : [];
});

/** A JPEG's size, from its first start-of-frame marker. */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    const length = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
    }
    i += 2 + length;
  }
  return null;
}

describe("posts' 16:9 copies", () => {
  it("are 1600x900 files of the site", () => {
    const wrong = wides.filter((w) => {
      const path = join(ROOT, "public", w.src);
      const size = existsSync(path) ? jpegSize(readFileSync(path)) : null;
      return !(size && size.width === 1600 && size.height === 900);
    });
    expect(wrong.map((w) => `${w.file}: ${w.src}`)).toEqual([]);
  });
});
