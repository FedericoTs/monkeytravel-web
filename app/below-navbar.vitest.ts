// @vitest-environment node
import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The menu bar (components/Navbar.tsx) is fixed to the top of the window, so it takes no room in the page: what a
 * page puts first starts at the very top, under the bar, unless the page leaves room for it. Each page that shows the
 * bar is read from the bar down to the first element that gives a top padding or a top margin. That room has to be
 * the bar's height and 1rem at every width, or the `below-navbar` class (globals.css), which also counts the notch.
 * A heading, a paragraph, a link or a picture reached before any room sits under the bar. A component is followed
 * into its own file. The live check measures the deployed pages on a phone (outside CI).
 */

const ROOT = join(__dirname, "..");

const sources = new Map<string, string>();
/** A file's source with plain newlines and its block comments blanked, so a tag in a comment is not read. */
function read(file: string): string {
  let src = sources.get(file);
  if (src === undefined) {
    src = readFileSync(join(ROOT, file), "utf-8")
      .replace(/\r\n/g, "\n")
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
    sources.set(file, src);
  }
  return src;
}

/** The bar is h-16, 16 steps of a quarter rem. A page leaves that and 1rem more. */
const BAR = 16;
const ROOM = BAR + 4;
const WIDTHS = ["", "sm", "md", "lg", "xl", "2xl"];

type Tag = { name: string; attrs: string; selfClosing: boolean; end: number };

/** The next opening tag at or after `from`: its name, the source of its attributes, and where it ends. */
function nextTag(src: string, from: number): Tag | null {
  const open = /<([A-Za-z][\w.]*)/g;
  open.lastIndex = from;
  const found = open.exec(src);
  if (!found) return null;
  let i = open.lastIndex;
  let depth = 0;
  let quote = "";
  for (; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") {
      quote = c;
    } else if (c === "{") {
      depth++;
    } else if (c === "}") {
      depth--;
    } else if (c === ">" && depth === 0) {
      break;
    }
  }
  const attrs = src.slice(open.lastIndex, i);
  return { name: found[1], attrs, selfClosing: attrs.trimEnd().endsWith("/"), end: i + 1 };
}

/** Where the element that `tag` opens ends: after its closing tag, or at the tag itself when it closes itself. */
function elementEnd(src: string, tag: Tag): number {
  if (tag.selfClosing) return tag.end;
  const same = new RegExp(`<(/?)${tag.name.replace(".", "\\.")}\\b`, "g");
  same.lastIndex = tag.end;
  let depth = 1;
  for (let m = same.exec(src); m; m = same.exec(src)) {
    if (m[1]) depth--;
    else if (!nextTag(src, m.index)?.selfClosing) depth++;
    if (depth === 0) return src.indexOf(">", m.index) + 1;
  }
  return src.length;
}

/** The classes a tag's className gives: a plain string, or every string in an expression (a template, a call). */
function classesOf(attrs: string): string[] {
  const at = attrs.search(/\bclassName=/);
  if (at < 0) return [];
  const rest = attrs.slice(at + "className=".length);
  let value = "";
  if (rest.startsWith('"') || rest.startsWith("'")) {
    value = rest.slice(1, rest.indexOf(rest[0], 1));
  } else if (rest.startsWith("{")) {
    let depth = 0;
    let i = 0;
    for (; i < rest.length; i++) {
      if (rest[i] === "{") depth++;
      else if (rest[i] === "}" && --depth === 0) break;
    }
    value = (rest.slice(1, i).match(/"[^"]*"|'[^']*'|`[^`]*`/g) ?? [])
      .map((s) => s.slice(1, -1).replace(/\$\{[^}]*\}/g, " "))
      .join(" ");
  }
  return value.split(/\s+/).filter(Boolean);
}

const SPACING = /^(?:(sm|md|lg|xl|2xl):)?(pt|py|p|mt|my|m)-(.+)$/;
/** A spacing value in quarter rems: 1px is a quarter of one, anything else (auto, a [calc]) counts as none. */
const steps = (value: string) => (/^\d+(\.\d+)?$/.test(value) ? Number(value) : value === "px" ? 0.25 : 0);

/**
 * The room above an element's content at each width (none, sm, md, lg, xl, 2xl), in quarter rems: its top padding and
 * its top margin. A wider width's class wins over a narrower one's, and at one width pt beats py beats p, as in
 * Tailwind. Null when no class gives either.
 */
function roomOf(classes: string[]): number[] | null {
  const found = classes.map((c) => SPACING.exec(c)).filter((m): m is RegExpExecArray => m !== null);
  if (found.length === 0) return null;
  const side = (kinds: string[], width: number) => {
    for (let w = width; w >= 0; w--) {
      const here = found.filter((m) => (m[1] ?? "") === WIDTHS[w]);
      for (const kind of kinds) {
        const hit = here.find((m) => m[2] === kind);
        if (hit) return steps(hit[3]);
      }
    }
    return 0;
  };
  return WIDTHS.map((_, w) => side(["pt", "py", "p"], w) + side(["mt", "my", "m"], w));
}

/** Tags that show something: reached before any room, it is under the bar. */
const CONTENT = /^(h[1-6]|p|a|img|button|label|li|span|time|figure|blockquote|Link|Image)$/;

type Verdict =
  | { file: string; tag: string; room: number[] | "below-navbar" }
  | { file: string; tag: string; content: true };

/** Where component `name`, used in `file`, writes what it shows: in the same file, or in a file of the repo. */
function sourceOf(src: string, file: string, name: string): { file: string; from: number } | null {
  const base = name.split(".")[0];
  const returned = (text: string, from: number) => {
    const at = text.slice(from).search(/return\s*\(\s*</);
    return at < 0 ? null : from + at;
  };
  const local = src.search(new RegExp(`function ${base}\\b`));
  if (local >= 0) {
    const from = returned(src, local);
    return from === null ? null : { file, from };
  }
  const imported = new RegExp(
    `import\\s+(?:${base}\\b[^;]*?|\\{[^}]*\\b${base}\\b[^}]*\\})\\s+from\\s+["']([^"']+)["']`,
  ).exec(src);
  if (!imported) return null;
  const spec = imported[1];
  const path = spec.startsWith("@/")
    ? spec.slice(2)
    : spec.startsWith(".")
      ? join(dirname(file), spec).replace(/\\/g, "/")
      : null;
  const found = path ? [`${path}.tsx`, `${path}/index.tsx`].find((f) => existsSync(join(ROOT, f))) : undefined;
  if (!found) return null;
  const inner = read(found);
  const named = inner.search(new RegExp(`function ${base}\\b`));
  const from = returned(inner, named >= 0 ? named : Math.max(inner.search(/export default/), 0));
  return from === null ? null : { file: found, from };
}

/**
 * Reads `src` from `from` on, to `until`, for the first element that gives room above it, or the first thing it
 * shows. An element placed out of the flow (absolute, fixed) is passed over with what it holds.
 */
function walk(src: string, file: string, from: number, until = src.length, depth = 0): Verdict | null {
  let at = from;
  for (let tag = nextTag(src, at); tag && tag.end <= until; tag = nextTag(src, at)) {
    at = tag.end;
    const classes = classesOf(tag.attrs);
    if (classes.includes("below-navbar")) return { file, tag: tag.name, room: "below-navbar" };
    if (classes.some((c) => c === "absolute" || c === "fixed" || c === "sr-only")) {
      at = elementEnd(src, tag);
      continue;
    }
    const room = roomOf(classes);
    if (room) return { file, tag: tag.name, room };
    if (CONTENT.test(tag.name)) return { file, tag: tag.name, content: true };
    if (tag.name !== "Navbar" && /^[A-Z]/.test(tag.name) && depth < 3) {
      const inner = sourceOf(src, file, tag.name);
      if (inner) {
        const innerSrc = read(inner.file);
        const root = nextTag(innerSrc, inner.from);
        const verdict = root && walk(innerSrc, inner.file, inner.from, elementEnd(innerSrc, root), depth + 1);
        if (verdict) return verdict;
      }
    }
  }
  return null;
}

/** What is wrong with the room a page leaves under the bar, or "" when it leaves enough. */
function problem(verdict: Verdict | null): string {
  if (!verdict) return "nothing after the bar gives room above the page";
  if ("content" in verdict) return `<${verdict.tag}> in ${verdict.file} shows before any room for the bar`;
  if (verdict.room === "below-navbar") return "";
  const short = verdict.room.some((r) => r < ROOM);
  return short
    ? `<${verdict.tag}> in ${verdict.file} leaves ${verdict.room.join("/")} quarter rems (no width/sm/md/lg/xl/2xl); ` +
        `the bar needs ${ROOM}: use below-navbar`
    : "";
}

function underBar(file: string): string {
  const src = read(file);
  const bar = nextTag(src, src.search(/<Navbar\b/));
  return bar ? problem(walk(src, file, bar.end)) : "no <Navbar> found";
}

const listed = (dir: string) =>
  (readdirSync(join(ROOT, dir), { recursive: true }) as string[])
    .map((f) => `${dir}/${f.replace(/\\/g, "/")}`)
    .filter((f) => f.endsWith(".tsx") && !/\.(vitest|test|spec)\.tsx$/.test(f));

const PAGES = [...listed("app"), ...listed("components")].filter(
  (f) => f !== "components/Navbar.tsx" && /<Navbar\b/.test(read(f)),
);

describe("room under the fixed menu bar", () => {
  it("finds the pages that show the bar", () => {
    expect(PAGES.length).toBeGreaterThan(30);
    expect(PAGES).toContain("components/long-weekends/LongWeekendsPage.tsx");
    expect(PAGES).toContain("app/[locale]/blog/[slug]/page.tsx");
  });

  it.each(PAGES)("%s starts below the bar", (file) => {
    expect(underBar(file)).toBe("");
  });

  it("keeps the bar 4rem tall, as the room is counted", () => {
    const bar = read("components/Navbar.tsx");
    expect(bar).toMatch(/className="fixed top-0[^"]*navbar-safe"/);
    expect(bar).toMatch(/className="[^"]*\bh-16\b/);
  });

  it("makes below-navbar the bar's height, the notch and a gap, on a phone and from sm up", () => {
    const css = read("app/globals.css");
    const rules = css.match(/\.below-navbar\s*\{[^}]*\}/g) ?? [];
    expect(rules).toHaveLength(2);
    for (const rule of rules) {
      expect(rule).toMatch(/padding-top:\s*calc\(4rem \+ env\(safe-area-inset-top, 0px\) \+ [1-9]\d*(\.\d+)?rem\);/);
    }
    expect(css).toMatch(/@media \(width >= 40rem\) \{\s*\.below-navbar\s*\{/);
  });
});

describe("how a page is read", () => {
  it("counts the top padding and margin at each width", () => {
    expect(roomOf(["px-4", "py-8", "sm:py-12", "w-full"])).toEqual([8, 12, 12, 12, 12, 12]);
    expect(roomOf(["pt-20", "pb-8"])).toEqual([20, 20, 20, 20, 20, 20]);
    expect(roomOf(["p-4", "pt-24", "lg:py-6"])).toEqual([24, 24, 24, 6, 6, 6]);
    expect(roomOf(["mt-16", "pt-4", "md:mt-2"])).toEqual([20, 20, 6, 6, 6, 6]);
    expect(roomOf(["pt-28", "sm:pt-32", "pt-[calc(1rem)]"])).toEqual([28, 32, 32, 32, 32, 32]);
    expect(roomOf(["px-4", "pb-10", "mx-auto", "-mt-4"])).toBeNull();
    expect(roomOf(["my-auto", "pt-px"])).toEqual([0.25, 0.25, 0.25, 0.25, 0.25, 0.25]);
  });

  it("reads a class list written as a string, a template or a call", () => {
    expect(classesOf(` className="a  b" id="x"`)).toEqual(["a", "b"]);
    expect(classesOf(` className={\`pt-20 \${open ? "x" : "y"} pb-4\`}`)).toEqual(["pt-20", "pb-4"]);
    expect(classesOf(` className={cn("pt-8", wide && 'sm:pt-12')}`)).toEqual(["pt-8", "sm:pt-12"]);
    expect(classesOf(` id="x"`)).toEqual([]);
  });

  it("finds a tag's end past the arrows and braces inside it", () => {
    const src = `<div onClick={() => go(a > b)} className="pt-4">x</div>`;
    const tag = nextTag(src, 0);
    expect(tag?.name).toBe("div");
    expect(src.slice(tag!.end)).toBe("x</div>");
    expect(elementEnd(src, tag!)).toBe(src.length);
  });

  it("takes the first room, passing over what sits out of the flow", () => {
    const src = [
      `<Navbar />`,
      `<header className="relative overflow-hidden">`,
      `  <div className="absolute -top-32 p-40"><span>blob</span></div>`,
      `  <div className="absolute inset-0 pt-40" />`,
      `  <div className="relative mx-auto px-4 py-7 sm:py-8"><h1>Title</h1></div>`,
      `</header>`,
    ].join("\n");
    expect(walk(src, "page.tsx", nextTag(src, 0)!.end)).toEqual({
      file: "page.tsx",
      tag: "div",
      room: [7, 8, 8, 8, 8, 8],
    });
    expect(problem(walk(src, "page.tsx", nextTag(src, 0)!.end))).toMatch(/leaves 7\/8\/8\/8\/8\/8 .*needs 20/);
  });

  it("stops at what a page shows before any room", () => {
    const src = `<Navbar /><main className="flex-1"><nav aria-label="x"><Link href="/">Home</Link></nav></main>`;
    expect(problem(walk(src, "page.tsx", nextTag(src, 0)!.end))).toBe("<Link> in page.tsx shows before any room for the bar");
  });

  it("follows a component into its file and accepts below-navbar", () => {
    const src = [
      `import LongWeekendsPage from "@/components/long-weekends/LongWeekendsPage";`,
      `export default function Page() { return (<><Navbar /><LongWeekendsPage slug="x" /></>); }`,
    ].join("\n");
    const verdict = walk(src, "app/page.tsx", src.indexOf("<Navbar />") + "<Navbar />".length);
    expect(verdict?.file).toBe("components/long-weekends/LongWeekendsPage.tsx");
    expect(verdict?.tag).toBe("main");
  });

  it("wants room at every width, not only the narrowest", () => {
    expect(problem({ file: "f", tag: "main", room: [24, 24, 12, 12, 12, 12] })).toMatch(/needs 20/);
    expect(problem({ file: "f", tag: "main", room: [20, 20, 20, 20, 20, 20] })).toBe("");
    expect(problem({ file: "f", tag: "main", room: "below-navbar" })).toBe("");
    expect(problem(null)).toBe("nothing after the bar gives room above the page");
  });
});
