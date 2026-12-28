/**
 * Reads Wikipedia's "Visa requirements for … citizens" tables into the visa checker's cells ({ status, days? }).
 * Pure: scripts/refresh-visa-data.mjs fetches the pages and writes the files.
 *
 * Each row names a country ({{flag|…}}), gives its rule in a coloured template ({{yes|Visa not required}}) and the
 * stay allowed. When a rule can be read two ways it is read the stricter way: a traveller told to check once too often
 * loses nothing. A rule with words not known here is reported, and read as "visa required".
 */

import { readFileSync } from "node:fs";

const PAGES = JSON.parse(readFileSync(new URL("../lib/visa/wikipedia-pages.json", import.meta.url), "utf8"));

/** Country names as the tables write them, where they aren't the English names the platform gives. */
const OTHER_NAMES = {
  "czech republic": "CZ", turkey: "TR", "ivory coast": "CI", myanmar: "MM", burma: "MM", "republic of the congo": "CG", congo: "CG",
  "democratic republic of the congo": "CD", "dr congo": "CD", eswatini: "SZ", swaziland: "SZ", "saint kitts and nevis": "KN", "saint lucia": "LC",
  "saint vincent and the grenadines": "VC", palestine: "PS", "state of palestine": "PS", "hong kong": "HK", macau: "MO", macao: "MO",
  "bosnia and herzegovina": "BA", "trinidad and tobago": "TT", "antigua and barbuda": "AG", "east timor": "TL", "timor leste": "TL",
  "federated states of micronesia": "FM", micronesia: "FM", "sao tome and principe": "ST", "united states of america": "US", usa: "US", uk: "GB",
  vatican: "VA", "republic of ireland": "IE", "people s republic of china": "CN", "republic of china": "TW", macedonia: "MK", "cabo verde": "CV", "cape verde": "CV",
};
const nameKey = (name) =>
  name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z]+/g, " ").replace(/^the /, "").trim();
const english = new Intl.DisplayNames(["en"], { type: "region" });
const CODE_OF = new Map([...Object.keys(PAGES).map((code) => [nameKey(english.of(code) ?? code), code]), ...Object.entries(OTHER_NAMES)]);

/** The table's text without comments, references and markup around words. */
const withoutNotes = (text) =>
  text.replace(/<!--[\s\S]*?-->/g, "").replace(/<ref[^>]*\/>/gi, "").replace(/<ref[\s\S]*?<\/ref>/gi, "");

/** The template a cell opens with, up to its own closing braces: "{{yes|{{sort|a|b}}}}". */
function firstTemplate(cell) {
  const from = cell.indexOf("{{");
  if (from < 0) return null;
  let depth = 0;
  for (let i = from; i < cell.length - 1; i++) {
    const two = cell.slice(i, i + 2);
    if (two === "{{") {
      depth++;
      i++;
    } else if (two === "}}") {
      depth--;
      i++;
      if (depth === 0) return cell.slice(from + 2, i - 1);
    }
  }
  return null;
}

/** The words of a rule: "{{yes|{{sort|x|[[Visa Waiver Program]]}}}}" is "visa waiver program". */
export function ruleWords(cell) {
  const template = firstTemplate(cell);
  const inside = template === null ? cell : template.slice(template.indexOf("|") + 1);
  return inside
    .replace(/\{\{sort\|[^|]*\|([\s\S]*?)\}\}/gi, "$1")
    .replace(/\{\{(?:n\/a|unknown|small|nowrap)\|([^{}]*)\}\}/gi, "$1")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/(?:style|color|data-sort-value)\s*=\s*(?:"[^"]*"|[^|]*)\|?/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[{}'"]+/g, " ")
    .replace(/[’‘]/g, " ")
    .replace(/[\s|]+/g, " ")
    .trim()
    .toLowerCase();
}

const FREE = /\bvisa (?:is )?not required\b|\bvisa free\b|freedom of (?:movement|travel)|id card valid|^indefinite$|not required/;
const REFUSED = /refused|prohibited|admission restrict|^travel (?:banned|restricted)$/;
const PERMIT =
  /visa waiver program|\besta\b|\be-?ta\b|\bk-?eta\b|\bnzeta\b|eta-il|evisitors?|electronic(?:al)? (?:travel )?auth|electronic border system|\bease\b|\bave\b/;
const ON_ARRIVAL = /(?:visa|permit) on arrival|^(?:e-?voa|voa)$/;
const ONLINE = /e-?visa|online visa|electronic (?:entry )?visa|e600 visa|e-?tourist card|online entry permit|easy visitor permit|^e-?voa$/;
const NEEDED = /visa(?: de facto)? req|de facto visa|permit required|permission|invitation|certificate|endorsement|special (?:entry )?permit|visa restrict|visa issuance suspended|restricted visa|tourist card|visa regime|identity required|pre-enrolment|pre-visa/;

const oneRule = (words) => {
  if (REFUSED.test(words)) return "no admission";
  // An e-VOA is asked for online before the trip: on its own it is an online visa.
  if (/^e-?voa$/.test(words)) return "e-visa";
  if (/conditional/.test(words)) return "visa required";
  if (FREE.test(words) && !/ease/.test(words)) return "visa free";
  if (PERMIT.test(words) && !/arrival/.test(words)) return "eta";
  if (ON_ARRIVAL.test(words)) return "visa on arrival";
  if (ONLINE.test(words)) return "e-visa";
  return NEEDED.test(words) ? "visa required" : null;
};

/**
 * The status of a rule, or null when its words aren't known. Of two ways in, the one a traveller can count on: an
 * online visa or one on arrival is on arrival; no visa for some stays, else an online one, is no visa (its stay is the
 * shorter one); any other pair is the stricter.
 */
export function statusOf(rule) {
  const words = rule.replace(/\btravel (?:banned|illegal)\b.*$/, (rest, at) => (at === 0 ? rest : "")).trim();
  const ways = words.split(/\s*\/\s*|\s+or\s+/).filter(Boolean).map(oneRule);
  const known = new Set(ways.filter(Boolean));
  if (known.size === 0) return null;
  if (known.size === 1) return [...known][0];
  if (known.has("no admission")) return "no admission";
  if (known.has("visa required")) return ways.length === 2 && /conditional/.test(words) && known.has("e-visa") && /not required/.test(words) ? "e-visa" : "visa required";
  if (known.has("eta")) return known.has("e-visa") ? "e-visa" : "eta";
  if (known.has("visa on arrival")) return "visa on arrival";
  return "visa free";
}

const DAYS_IN = { day: 1, week: 7, month: 30, year: 365 };

/** The shortest stay a cell gives, in days: "90 days", "3 months", "14 days / 30 days"; none for the rest. */
export function daysOf(cell) {
  const text = cell
    .replace(/\{\{sort\|[^|]*\|([\s\S]*?)\}\}/gi, "$1")
    .replace(/(?:data-sort-value|data-sort-type|style)\s*=\s*(?:"[^"]*"|\S+)\s*\|/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/^[\s*|]+/, "");
  if (!/^(?:up to )?\d/i.test(text)) return undefined;
  const line = text.split("\n")[0];
  const stays = [...line.matchAll(/(\d+)[\s-]*(day|week|month|year)s?/gi)].map(([, n, unit]) => Number(n) * DAYS_IN[unit.toLowerCase()]);
  const days = Math.min(...stays);
  // More than a year is how long a visa stays valid, not a visit.
  return days <= 365 ? days : undefined;
}

/** One passport's cells from its page, by country code, and the rules whose words aren't known. */
export function readVisaPage(wikitext, own) {
  const cells = {};
  const unknown = [];
  for (const table of withoutNotes(wikitext).split(/\n(?=\{\|)/)) {
    if (!/^!.*(?:(?:visa|entry) requirement|conditions of access)/im.test(table.slice(0, 1500))) continue;
    for (const row of table.split(/\n\|-[^\n]*/)) {
      // "{{flagicon|China}} [[Tibet Autonomous Region]]" is a part of a country, not the country.
      const open = /^\s*\|\s*(?:[^|\n{]*\|)?\s*\{\{\s*(?:flag|flagcountry|flagu|flagg)\s*\|\s*([^}|]+)[^\n]*\n([\s\S]*)/i.exec(row);
      const code = open && CODE_OF.get(nameKey(open[1]));
      // The first row on a country is the passport's own rule; later tables are about its other documents.
      if (!code || code === own || cells[code]) continue;
      const [rule = "", stay = ""] = open[2].replace(/^\s*\|/, "").split(/\n\s*\|(?!\})|\|\|/);
      const words = ruleWords(rule);
      const status = statusOf(words);
      if (status === null) unknown.push(`${code}: ${words.slice(0, 80)}`);
      const days = daysOf(stay);
      const canStay = status !== null && status !== "visa required" && status !== "no admission";
      cells[code] = { status: status ?? "visa required", ...(canStay && days ? { days } : {}) };
    }
  }
  return { cells, unknown };
}

/**
 * The matrix with what governments publish themselves (lib/visa/official.json) put over the tables. A rule names its
 * passports, or "others" with the statuses it replaces. Without days, the table's stay is kept, up to its atMost, unless
 * the rule now asks for a visa: the stay was for coming without one.
 */
export function withOfficialRules(matrix, official, today) {
  const out = structuredClone(matrix);
  for (const { to, rules, until } of official) {
    if (until && until < today) continue;
    for (const [passport, row] of Object.entries(out)) {
      const cell = row[to];
      if (passport === to || !cell || typeof cell !== "object") continue;
      const rule = rules.find((r) => (r.from === "others" ? r.was.includes(cell.status) : r.from.includes(passport)));
      if (!rule) continue;
      const asksForVisa = rule.status === "visa required" || rule.status === "e-visa";
      const kept = asksForVisa ? undefined : rule.atMost && cell.days ? Math.min(cell.days, rule.atMost) : cell.days;
      const days = rule.days ?? kept;
      row[to] = { status: rule.status, ...(days ? { days } : {}) };
    }
  }
  return out;
}
