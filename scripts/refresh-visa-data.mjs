#!/usr/bin/env node
/**
 * Rebuilds the visa checker's data (lib/visa/matrix.json) from Wikipedia's "Visa requirements for … citizens" tables,
 * with what governments publish themselves (lib/visa/official.json) put over them.
 *
 *   node scripts/refresh-visa-data.mjs                      read Wikipedia, write matrix.json and dataset.json
 *   node scripts/refresh-visa-data.mjs --check              only say what would change
 *   node scripts/refresh-visa-data.mjs --pages <file.json>  read pages saved earlier by --save <file.json>
 *
 * Run by hand and read what changed before publishing it: anyone can edit the tables. The text is under CC BY-SA 4.0,
 * so the pages that show the data name Wikipedia, link to the table and say it was adapted.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readVisaPage, withOfficialRules } from "./visa-wikipedia.mjs";

const at = (path) => fileURLToPath(new URL(`../lib/visa/${path}`, import.meta.url));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const argOf = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Each page's text, a few pages a request, one request at a time. */
async function readWikipedia(titles) {
  const pages = {};
  for (let i = 0; i < titles.length; i += 20) {
    let more = {};
    while (more) {
      const query = new URLSearchParams({
        action: "query", prop: "revisions", rvprop: "content|ids|timestamp", rvslots: "main", format: "json", formatversion: "2", maxlag: "5",
        titles: titles.slice(i, i + 20).join("|"), ...more,
      });
      const res = await fetch(`https://en.wikipedia.org/w/api.php?${query}`, { headers: { "User-Agent": "visa-table-reader/1.0 (small batch)" } });
      if (!res.ok) throw new Error(`Wikipedia answered ${res.status}`);
      const body = await res.json();
      if (body.error) throw new Error(`Wikipedia: ${body.error.info}`);
      for (const page of body.query.pages) {
        const revision = page.revisions?.[0];
        if (revision) pages[page.title] = { revid: revision.revid, at: revision.timestamp, text: revision.slots.main.content };
      }
      more = body.continue ?? null;
      await wait(1200);
    }
  }
  return pages;
}

const titles = json(at("wikipedia-pages.json"));
const saved = argOf("--pages");
const pages = saved ? json(saved) : await readWikipedia(Object.values(titles));
if (argOf("--save")) writeFileSync(argOf("--save"), JSON.stringify(pages));

const today = new Date().toISOString().slice(0, 10);
const read = {};
const unknown = [];
for (const [code, title] of Object.entries(titles)) {
  if (!pages[title]) throw new Error(`No page "${title}": was it renamed? (lib/visa/wikipedia-pages.json)`);
  const page = readVisaPage(pages[title].text, code);
  const found = Object.keys(page.cells).length;
  // A table that reads short was edited into a shape this script doesn't know.
  if (found < 185) throw new Error(`Only ${found} countries read from "${title}"`);
  read[code] = { ...page.cells, [code]: -1 };
  unknown.push(...page.unknown.map((rule) => `${code} to ${rule}`));
}
const official = json(at("official.json"));
for (const { to, until } of official) if (until && until < today) console.log(`The official rule for ${to} ended on ${until}: read its source again`);
const matrix = withOfficialRules(read, official, today);

const before = json(at("matrix.json"));
const text = (cell) => (cell && typeof cell === "object" ? `${cell.status}${cell.days ? ` ${cell.days}` : ""}` : "none");
const changes = Object.keys(matrix).flatMap((from) =>
  [...new Set([...Object.keys(matrix[from]), ...Object.keys(before[from] ?? {})])]
    .filter((to) => to !== from && text(before[from]?.[to]) !== text(matrix[from][to]))
    .map((to) => `${from} to ${to}: ${text(before[from]?.[to])} -> ${text(matrix[from][to])}`),
);
console.log(`${changes.length} rules changed`);
for (const change of changes.slice(0, 40)) console.log(`  ${change}`);
if (unknown.length > 0) console.log(`Read as "visa required", in words not known here:\n  ${unknown.join("\n  ")}`);

if (process.argv.includes("--check") || changes.length === 0) process.exit(0);
const sorted = (value) =>
  value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value;
writeFileSync(at("matrix.json"), `${JSON.stringify(sorted(matrix), null, 2)}\n`);
writeFileSync(at("dataset.json"), `${JSON.stringify({ asOf: today }, null, 2)}\n`);
console.log(`Wrote lib/visa/matrix.json, as of ${today}`);
