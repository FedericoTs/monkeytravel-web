// @vitest-environment node
import { describe, it, expect } from "vitest";
import { execSync } from "node:child_process";

/**
 * Every text file is kept in the repository with plain line endings. A file written with a carriage return before
 * each newline (or two of them) is kept as git found it: with two, git reads it as binary, so its diffs say only that
 * it changed and two changes on different lines of it conflict over the whole file.
 */
const TEXT = /\.(json|ts|tsx|mts|cts|js|mjs|cjs|md|mdx|css|sql|yml|yaml|txt|html|svg|sh)$/;

/** The text files `git ls-files --eol` lists as kept with something other than plain line endings. */
function oddlyEnded(listing: string): string[] {
  return listing
    .split("\n")
    .map((line) => {
      const [info, file] = line.split("\t");
      return { kept: /^i\/(\S*)/.exec(info ?? "")?.[1], file: file ?? "" };
    })
    .filter(({ kept, file }) => kept !== undefined && kept !== "lf" && kept !== "none" && TEXT.test(file))
    .map(({ file }) => file);
}

describe("line endings", () => {
  it("are plain in every text file the repository keeps", () => {
    const odd = oddlyEnded(execSync("git ls-files --eol", { encoding: "utf8" }));
    expect(odd, `kept with carriage returns: ${odd.join(", ")}. Write them with plain newlines.`).toEqual([]);
  });

  it("reads git's listing: carriage returns or a file read as binary, in text files only", () => {
    const listing = [
      "i/lf    w/crlf  attr/                 \tapp/page.tsx",
      "i/-text w/-text attr/                 \tmessages/en/hosts.json",
      "i/crlf  w/crlf  attr/                 \tlib/a.ts",
      "i/mixed w/mixed attr/                 \tlib/b.md",
      "i/-text w/-text attr/                 \tpublic/images/x.png",
      "i/none  w/none  attr/                 \tlib/empty.ts",
      "",
    ].join("\n");
    expect(oddlyEnded(listing)).toEqual(["messages/en/hosts.json", "lib/a.ts", "lib/b.md"]);
  });
});
