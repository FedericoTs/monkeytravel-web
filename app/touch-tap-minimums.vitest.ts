// @vitest-environment node
import { describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import ts from "typescript";

/**
 * On a touch screen a link or a button is at least 44 px each way. That is a
 * default in app/globals.css, in the base layer, so a min-h-* or min-w-* class on
 * the element decides instead: a larger one is kept, and a smaller one would take
 * the control under 44 px. So a link or button that asks for less than 44 px says
 * what it is on a touch screen beside it (pointer-coarse:min-h-[44px]), or marks
 * the small size with ! when it is meant there too (a photo credit). Read from
 * the source, so a new one is caught whichever page it is on. A browser reads the
 * real sizes in tests/e2e/touch-targets.spec.ts.
 */

/** Leaf rules of a stylesheet, each with the at-rules around it. */
function leafRules(css: string): { selector: string; trail: string[]; body: string }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found: { selector: string; trail: string[]; body: string }[] = [];
  const open: { prelude: string; start: number; nested: boolean }[] = [];
  let last = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") {
      if (open.length) open[open.length - 1].nested = true;
      open.push({ prelude: text.slice(last, i).trim().replace(/\s+/g, " "), start: i + 1, nested: false });
      last = i + 1;
    } else if (ch === "}") {
      const block = open.pop();
      if (block && !block.nested) found.push({ selector: block.prelude, trail: open.map((b) => b.prelude), body: text.slice(block.start, i) });
      last = i + 1;
    } else if (ch === ";") {
      last = i + 1;
    }
  }
  return found;
}

/** The rules that give every link or button a minimum size, with where they sit. */
function tapRules(css: string): string[] {
  return leafRules(css)
    .filter((rule) => /^(button|a)(\s*,\s*(button|a))*$/.test(rule.selector) && /min-(height|width)\s*:/.test(rule.body))
    .map((rule) => {
      const declarations = rule.body.split(";").map((d) => d.trim().replace(/\s+/g, " ")).filter(Boolean);
      return `${rule.trail.join(" > ")} > ${rule.selector} { ${declarations.join("; ")} }`;
    });
}

// html is 15 px on a phone (app/globals.css), so the spacing scale's 11 is 41.25 px there.
const PHONE_REM = 15;

/** What a phone makes of a min-h-* or min-w-* value, in px; null when it isn't a plain length. */
function phonePx(value: string): number | null {
  const arbitrary = /^\[(\d+(?:\.\d+)?)(px|rem)\]$/.exec(value);
  if (arbitrary) return Number(arbitrary[1]) * (arbitrary[2] === "rem" ? PHONE_REM : 1);
  if (value === "px") return 1;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 0.25 * PHONE_REM;
  return null;
}

const MINIMUM = /(?<![\w-])(!?)((?:[\w-]+(?:\[[^\]\s]*\])?:)*)min-(h|w)-(\[[^\]\s]+\]|[\w./]+)(!?)(?![\w-])/g;

/** The minimums under 44 px in a class string that say nothing for a touch screen. */
function untoldMinimums(classes: string): string[] {
  const found = [...classes.matchAll(MINIMUM)].map((m) => {
    const variants = m[2].split(":").filter(Boolean);
    return {
      text: m[0],
      side: m[3],
      px: phonePx(m[4]),
      meant: m[1] === "!" || m[5] === "!",
      touch: variants.some((v) => /^(any-)?pointer-coarse$/.test(v)),
      mouseOnly: variants.some((v) => /^(any-)?pointer-fine$/.test(v)),
    };
  });
  return found
    .filter((t) => !t.touch && !t.mouseOnly && !t.meant && t.px !== null && t.px < 44)
    // min-w-0 lets a label shorten; it is no size for the control.
    .filter((t) => !(t.side === "w" && t.px === 0))
    .filter((t) => !found.some((other) => other.touch && other.side === t.side))
    .map((t) => t.text);
}

const CONTROL = /^(button|a|motion\.(button|a)|\w*(Button|Link))$/;

/** Links and buttons in a file, and class strings kept outside any element, with a minimum under 44 px left untold. */
function untoldIn(file: string, text: string): string[] {
  if (!/min-[hw]-/.test(text)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const report = (node: ts.Node, classes: string) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    for (const minimum of untoldMinimums(classes)) found.push(`${file}:${line} ${minimum}`);
  };
  function visit(node: ts.Node): void {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
        // An element's classes are read as one string, so a touch size given in another branch of them still counts.
        if (CONTROL.test(node.tagName.getText())) report(node, attr.initializer.getText());
        // An element inside an attribute (an icon, an action) is read in its own right.
        ts.forEachChild(attr.initializer, visitInsideAttribute);
      }
      return;
    }
    // Class strings outside an element: which element wears them isn't known here, so they answer too.
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      report(node, node.getText());
      return;
    }
    ts.forEachChild(node, visit);
  }
  function visitInsideAttribute(node: ts.Node): void {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) visit(node);
    else ts.forEachChild(node, visitInsideAttribute);
  }
  visit(source);
  return found;
}

describe("the 44 px minimum for links and buttons on a touch screen", () => {
  it("is a default in the base layer, where a class on the element can change it", () => {
    expect(tapRules(readFileSync("app/globals.css", "utf8"))).toEqual([
      "@layer base > @media (pointer: coarse) > button, a { min-height: 44px; min-width: 44px }",
    ]);
  });

  it.each([
    ["outside any layer", `@media (pointer: coarse) { button, a { min-height: 44px; min-width: 44px; } }`, "@media (pointer: coarse) > button, a { min-height: 44px; min-width: 44px }"],
    ["a second rule beside it", `@layer base { @media (pointer: coarse) { a { min-height: 40px; } } } p a { min-height: 2rem; }`, "@layer base > @media (pointer: coarse) > a { min-height: 40px }"],
  ])("reads a rule %s as it is written", (_name, css, read) => {
    expect(tapRules(css)).toEqual([read]);
  });
});

describe("a link or button that asks for less than 44 px", () => {
  it("says what it is on a touch screen, across the app", () => {
    // Only the files that set a minimum at all: reading every file made this slow on a busy machine.
    const files = execFileSync("git", ["grep", "-l", "-E", "min-[hw]-", "--", "*.tsx", "*.ts"], { encoding: "utf8" })
      .split("\n")
      .filter((f) => f && !/vitest|\.spec\.|\.d\.ts$|^tests\/|^video\/|^scripts\//.test(f));
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((f) => untoldIn(f, readFileSync(f, "utf8")))).toEqual([]);
  }, 60_000);

  const untold = (code: string) => untoldIn("x.tsx", `const a = (${code});`).length > 0;

  it.each([
    ["a button's 36 px", `<button className="inline-flex min-h-[36px] px-3">Add</button>`],
    ["a link's 40 px", `<Link href="/x" className="min-h-[40px] rounded-xl">Go</Link>`],
    ["the scale's 11, which is 41 px on a phone", `<a href="/x" className="inline-flex min-h-11 items-center">Go</a>`],
    ["a minimum taken away on wider screens", `<button className="min-h-[48px] sm:min-h-0">Next</button>`],
    ["a small width", `<button className="min-h-[44px] min-w-[24px]">×</button>`],
    ["a height told for touch, a width not", `<button className="min-h-[24px] min-w-[24px] pointer-coarse:min-h-[44px]">×</button>`],
    ["a class picked by a condition", `<button className={on ? "min-h-[36px] bg-black" : "min-h-[36px] bg-white"}>Add</button>`],
    ["a template with a small minimum", "<button className={`min-h-[40px] ${tone}`}>Add</button>"],
    ["a moving button", `<motion.button className="min-h-[36px]">Add</motion.button>`],
    ["a component named as a button", `<PartnerButton className="min-h-[40px]" />`],
    ["a class string kept outside the element", `cond ? "inline-flex min-h-[36px] px-3" : null`],
    ["a button inside another element's attribute", `<Card action={<button className="min-h-[36px]">Add</button>} />`],
  ])("catches %s", (_name, code) => {
    expect(untold(code)).toBe(true);
  });

  it.each([
    ["44 px", `<button className="inline-flex min-h-[44px] px-3">Add</button>`],
    ["the scale's 12, which is 45 px on a phone", `<button className="min-h-12">Add</button>`],
    ["a larger minimum", `<Link href="/x" className="min-h-[56px] w-full">Go</Link>`],
    ["a small minimum with its touch size", `<button className="min-h-[36px] pointer-coarse:min-h-[44px]">Add</button>`],
    ["both sides told", `<button className="min-h-[24px] min-w-[24px] pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]">×</button>`],
    ["a wider screen's zero with its touch size", `<button className="min-h-[48px] sm:min-h-0 pointer-coarse:min-h-[44px]">Next</button>`],
    ["a small size that is meant", `<a href="/x" className="min-h-0! min-w-0! text-[10px]">Photo: A. Name</a>`],
    ["a minimum for a mouse only", `<button className="pointer-fine:min-h-[32px]">Add</button>`],
    ["min-w-0, which lets a label shorten", `<button className="min-w-0 truncate">A long name</button>`],
    ["a height that isn't a plain length", `<a href="/x" className="min-h-screen">Go</a>`],
    ["a small minimum on something else", `<div className="min-h-[24px] min-w-[1.25rem]"><input className="min-h-[40px]" /></div>`],
    ["a touch size given in the other branch of the classes", "<button className={`min-h-[40px] ${wide ? \"px-6\" : \"px-3\"} pointer-coarse:min-h-[44px]`}>Add</button>"],
  ])("accepts %s", (_name, code) => {
    expect(untold(code)).toBe(false);
  });
});
