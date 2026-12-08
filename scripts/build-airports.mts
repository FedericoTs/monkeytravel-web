/**
 * Builds lib/booking/airports-data.json from OurAirports' airports.csv (public
 * domain, https://ourairports.com/data/): every large or medium airport with
 * scheduled flights and an IATA code, as [code, lat, lng, large, name]. The
 * flight card names the airports near a trip's cities from it
 * (lib/booking/airports.ts), with no lookup at request time.
 *
 *   npx tsx scripts/build-airports.mts <path/to/airports.csv>
 *
 * The CSV is read as data only; nothing in it runs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const source = process.argv[2];
if (!source) {
  console.error("Usage: npx tsx scripts/build-airports.mts <path/to/airports.csv>");
  process.exit(1);
}

/** RFC 4180 rows: quoted fields may hold commas, doubled quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The words that say "airport" in the names, dropped: the card shows the code beside the name. */
const AIRPORT_WORDS =
  /\b(international|internacional|internazionale|intl|air ?port|aeroporto|aeropuerto|aéroport|aeroport|flughafen|airfield|aerodrome)\b/giu;

/** "Rome–Fiumicino Leonardo da Vinci International Airport" reads as "Rome–Fiumicino Leonardo da Vinci". */
function shortAirportName(name: string): string {
  const short = name
    .replace(AIRPORT_WORDS, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .replace(/^[\s,.–-]+|[\s,.–-]+$/g, "")
    .replace(/^(de|di|da|del|do|of)\s+/i, "")
    .trim();
  return short || name.trim();
}

const rows = parseCsv(readFileSync(source, "utf8"));
const head = rows.shift() ?? [];
const col = Object.fromEntries(head.map((h, i) => [h, i])) as Record<string, number>;
for (const need of ["type", "name", "latitude_deg", "longitude_deg", "scheduled_service", "iata_code"]) {
  if (col[need] === undefined) {
    console.error(`airports.csv has no ${need} column`);
    process.exit(1);
  }
}

type Row = [code: string, lat: number, lng: number, large: 0 | 1, name: string];
const byCode = new Map<string, Row>();
let duplicates = 0;
for (const r of rows) {
  if (r.length !== head.length) continue;
  const code = r[col.iata_code];
  const type = r[col.type];
  const lat = Number(r[col.latitude_deg]);
  const lng = Number(r[col.longitude_deg]);
  if (r[col.scheduled_service] !== "yes" || !/^[A-Z]{3}$/.test(code)) continue;
  if (type !== "large_airport" && type !== "medium_airport") continue;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
  const row: Row = [code, Number(lat.toFixed(3)), Number(lng.toFixed(3)), type === "large_airport" ? 1 : 0, shortAirportName(r[col.name])];
  const seen = byCode.get(code);
  if (seen) {
    duplicates++;
    // Two rows with one code: the larger airport keeps it.
    if (seen[3] >= row[3]) continue;
  }
  byCode.set(code, row);
}

const airports = [...byCode.values()].sort((a, b) => a[0].localeCompare(b[0]));
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../lib/booking/airports-data.json");
writeFileSync(
  out,
  JSON.stringify({ source: "OurAirports airports.csv (public domain), via scripts/build-airports.mts", airports }) + "\n",
);
console.log(`${airports.length} airports (${airports.filter((a) => a[3]).length} large), ${duplicates} duplicate codes resolved -> ${out}`);
