// @vitest-environment node
import { describe, it, expect } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

/**
 * Vercel removes what .vercelignore names before it installs and builds, so a hook that runs a removed file stops
 * the production deploy with MODULE_NOT_FOUND. The checks build the whole checkout and can't see it. The file drops
 * `scripts/*` and lets the files the hooks need back in, one `!scripts/<file>` line each.
 */
const HOOKS = ["preinstall", "install", "postinstall", "prepare", "prebuild", "build", "postbuild", "vercel-build"];
/** The commands vercel.json can set: Vercel runs them in the same trimmed copy. */
const VERCEL_COMMANDS = ["installCommand", "buildCommand", "ignoreCommand"];

/** A word that names a script file: what node, tsx, bash or sh is handed. */
const SCRIPT_FILE = /^(?:\.\/)?([\w.][\w./-]*\.(?:[cm]?[jt]s|sh))$/;

/** The script files a command names, through `npm run` of another package.json script too. */
function filesRun(scripts: Record<string, string>, command: string, seen = new Set<string>()): string[] {
  const files = command
    .split(/[\s;&|()]+/)
    .map((word) => SCRIPT_FILE.exec(word.replace(/^["']+|["']+$/g, ""))?.[1])
    .filter((file): file is string => Boolean(file));
  for (const [, name] of command.matchAll(/\bnpm\s+run(?:\s+-\S+)*\s+([^\s&|;]+)/g)) {
    if (seen.has(name)) continue;
    seen.add(name);
    files.push(...filesRun(scripts, scripts[name] ?? "", seen));
  }
  return files;
}

/** The script files Vercel's install and build run: package.json's hooks and vercel.json's commands. */
function hookFiles(scripts: Record<string, string>, vercel: Record<string, unknown> = {}): string[] {
  const commands = [...HOOKS.map((hook) => scripts[hook]), ...VERCEL_COMMANDS.map((key) => vercel[key])];
  return [...new Set(commands.flatMap((command) => (typeof command === "string" ? filesRun(scripts, command) : [])))];
}

const isFile = (file: string) => existsSync(file) && statSync(file).isFile();

/** A file and every file it imports by a relative path, followed through: a helper it loads must reach the build too. */
function withImports(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return [...seen];
  seen.add(file);
  const code = readFileSync(file, "utf8");
  for (const [, rel] of code.matchAll(/(?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
    const base = join(dirname(file), rel).replace(/\\/g, "/");
    const found = ["", ".mjs", ".cjs", ".js", ".ts", "/index.mjs", "/index.js", "/index.ts"].map((ext) => base + ext).find(isFile);
    if (found) withImports(found, seen);
    else seen.add(base);
  }
  return [...seen];
}

/** gitignore's answer for one path: the last line matching it decides, and a line ending in `/` matches folders only. */
function dropped(rules: string[], path: string, isFolder: boolean): boolean {
  let out = false;
  for (const rule of rules) {
    const back = rule.startsWith("!");
    let pattern = back ? rule.slice(1) : rule;
    if (pattern.endsWith("/")) {
      if (!isFolder) continue;
      pattern = pattern.slice(0, -1);
    }
    const anchored = pattern.includes("/");
    const glob = pattern
      .replace(/^\//, "")
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "\0")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")
      .replace(/\0/g, ".*");
    if (new RegExp(anchored ? `^${glob}$` : `(^|/)${glob}$`).test(path)) out = !back;
  }
  return out;
}

/** Whether Vercel keeps a file: no folder above it dropped (a dropped folder can't let a file back in), nor the file. */
function kept(rules: string[], file: string): boolean {
  const parts = file.split("/");
  for (let i = 1; i < parts.length; i++) if (dropped(rules, parts.slice(0, i).join("/"), true)) return false;
  return !dropped(rules, file, false);
}

const rulesIn = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));

/** The files the install and build need that .vercelignore drops, in the checkout at `root`. */
function lostFiles(root: string): string[] {
  const at = (file: string) => join(root, file).replace(/\\/g, "/");
  const json = (file: string) => (isFile(at(file)) ? (JSON.parse(readFileSync(at(file), "utf8")) as Record<string, unknown>) : {});
  const scripts = (json("package.json").scripts ?? {}) as Record<string, string>;
  const needed = hookFiles(scripts, json("vercel.json")).flatMap((file) => withImports(at(file)));
  const rules = rulesIn(isFile(at(".vercelignore")) ? readFileSync(at(".vercelignore"), "utf8") : "");
  const files = [...new Set(needed.map((file) => relative(root, file).replace(/\\/g, "/")))];
  return files.filter((file) => !kept(rules, file));
}

function inFolder(test: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "vercel-ignore-")).replace(/\\/g, "/");
  try {
    test(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe(".vercelignore", () => {
  it("keeps every file the install and build hooks run, and every file those import", () => {
    const { scripts = {} } = JSON.parse(readFileSync("package.json", "utf8")) as { scripts?: Record<string, string> };
    expect(hookFiles(scripts).length, "no hook runs a script file: is package.json read?").toBeGreaterThan(0);
    const lost = lostFiles(".");
    expect(lost, `Vercel drops ${lost.join(", ")} before the build: add a "!<file>" line under "scripts/*"`).toEqual([]);
  });

  it("names a helper a kept script imports, and a script vercel.json runs", () => {
    inFolder((dir) => {
      mkdirSync(join(dir, "scripts", "lib"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { prebuild: "node scripts/a.mjs" } }));
      writeFileSync(join(dir, "scripts", "a.mjs"), 'import "./lib/b.mjs";\n');
      writeFileSync(join(dir, "scripts", "lib", "b.mjs"), "export {};\n");
      writeFileSync(join(dir, ".vercelignore"), "scripts/*\n!scripts/a.mjs\n");
      expect(lostFiles(dir)).toEqual(["scripts/lib/b.mjs"]);
      writeFileSync(join(dir, ".vercelignore"), "scripts/*\n!scripts/a.mjs\n!scripts/lib/\n");
      expect(lostFiles(dir)).toEqual([]);
      writeFileSync(join(dir, "vercel.json"), JSON.stringify({ ignoreCommand: "node scripts/c.mjs" }));
      writeFileSync(join(dir, "scripts", "c.mjs"), "export {};\n");
      expect(lostFiles(dir)).toEqual(["scripts/c.mjs"]);
    });
  });

  it("reads it the way gitignore does", () => {
    const rules = rulesIn("scripts/*\n!scripts/a.mjs\n# a note\nvideo/\nCLAUDE.md\n/top.md\n");
    expect(kept(rules, "scripts/a.mjs")).toBe(true);
    expect(kept(rules, "scripts/b.mjs")).toBe(false);
    expect(kept(rules, "scripts/lib/c.mjs"), "scripts/* drops the folder scripts/lib").toBe(false);
    expect(kept(rulesIn("scripts/\n!scripts/a.mjs"), "scripts/a.mjs"), "a dropped folder can't let a file back in").toBe(false);
    expect(kept(rulesIn("scripts/*.mjs"), "scripts/lib/c.mjs"), "* stays inside one folder").toBe(true);
    expect(kept(rules, "video/clip.mp4")).toBe(false);
    expect(kept(rules, "video"), "video/ matches folders only").toBe(true);
    expect(kept(rules, "docs/CLAUDE.md"), "a line without a slash matches at any depth").toBe(false);
    expect(kept(rules, "docs/top.md"), "a line starting with a slash matches at the top only").toBe(true);
    expect(kept(rules, "top.md")).toBe(false);
    expect(kept(rules, "app/page.tsx")).toBe(true);
    expect(kept(rulesIn("# kept\n#notes.md"), "#notes.md"), "a line starting with # is a note").toBe(true);
  });

  it("reads every install and build hook and vercel.json's commands, and no other script", () => {
    const names = ["preinstall", "install", "postinstall", "prepare", "prebuild", "build", "postbuild", "vercel-build", "dev", "test"];
    const scripts = Object.fromEntries(names.map((name) => [name, `node scripts/${name}.mjs`]));
    const vercel = { installCommand: "bash scripts/vi.sh", buildCommand: "npm run build", ignoreCommand: "node scripts/vg.mjs", devCommand: "node scripts/vd.mjs" };
    expect(hookFiles(scripts, vercel).sort()).toEqual(
      ["build", "install", "postbuild", "postinstall", "prebuild", "preinstall", "prepare", "vercel-build", "vg"]
        .map((name) => `scripts/${name}.mjs`)
        .concat("scripts/vi.sh")
        .sort(),
    );
  });

  it("finds the script files a command names, through npm run", () => {
    const scripts = { check: "node ./scripts/c.mjs --check", all: "npm run -s check && next build", loop: "npm run loop" };
    expect(filesRun(scripts, "node scripts/a.mjs --check && node --no-warnings scripts/b.cjs")).toEqual(["scripts/a.mjs", "scripts/b.cjs"]);
    expect(filesRun(scripts, "node --import tsx scripts/d.ts; bash ./scripts/e.sh")).toEqual(["scripts/d.ts", "scripts/e.sh"]);
    expect(filesRun(scripts, 'node "scripts/f.mjs"')).toEqual(["scripts/f.mjs"]);
    expect(filesRun(scripts, "npm run all")).toEqual(["scripts/c.mjs"]);
    expect(filesRun(scripts, "npm run loop")).toEqual([]);
    expect(filesRun(scripts, "next build --webpack")).toEqual([]);
  });

  it("follows a file's relative imports", () => {
    inFolder((dir) => {
      mkdirSync(join(dir, "lib"));
      writeFileSync(join(dir, "a.mjs"), 'import { b } from "./lib/b.mjs";\nimport fs from "node:fs";\n');
      writeFileSync(join(dir, "lib", "b.mjs"), 'export const b = require("../c");\nimport("./d.mjs");\n');
      writeFileSync(join(dir, "c.js"), "module.exports = 1;\n");
      writeFileSync(join(dir, "lib", "d.mjs"), 'import "../a.mjs";\n');
      expect(withImports(`${dir}/a.mjs`).map((f) => f.slice(dir.length + 1)).sort()).toEqual(["a.mjs", "c.js", "lib/b.mjs", "lib/d.mjs"]);
    });
  });
});
