/**
 * Every picture the site serves from public/ has a recorded source.
 *
 *   node scripts/public-images.mjs --check
 *
 * Each folder that holds pictures keeps a CREDITS.json: a list of records, one per picture, by file name:
 *   - a Pexels photo:  { "file", "photographer", "url": "https://www.pexels.com/photo/<words>-<id>/", "pexels_id" }
 *   - our own work:    { "file", "own": "what it is" }
 *   - our own screenshot with photos inside it: { "file", "own": "...", "photos": [ <Pexels records> ] }
 * The pictures show no credit, which only the Pexels licence (or owning them) allows; a photo under any other
 * licence needs its credit beside it, and belongs in the app's credited photo paths, not here.
 *
 * Fails (exit 1, naming each picture and why) on a picture with no record or a record that shows no licence, and
 * on a record for a picture that isn't there. public/images/destinations has its own check
 * (scripts/destination-covers.mjs). Pure filesystem: safe and fast as a prebuild guard.
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, basename, sep } from "node:path";

const PUBLIC = join(process.cwd(), "public");
const PICTURE = /\.(jpe?g|png|webp|avif|gif|svg|ico)$/i;
// Checked by scripts/destination-covers.mjs, which also ties each cover to a destination.
const OWN_CHECK = new Set(["images/destinations"]);

// Pictures whose source isn't shown yet: each is to be recorded or replaced, then its line deleted. This list only
// shrinks; a picture added to the site needs its record from the start. PUBLIC_IMAGES_UNRECORDED (a JSON list)
// stands in for it in tests.
const KNOWN_UNRECORDED = new Set(
  process.env.PUBLIC_IMAGES_UNRECORDED
    ? JSON.parse(process.env.PUBLIC_IMAGES_UNRECORDED)
    : [
        "images/blog/2026-travel-calendar.jpg",
        "images/blog/3-day-paris-itinerary.jpg",
        "images/blog/ai-travel-planning-2026.jpg",
        "images/blog/ai-vs-travel-agent.jpg",
        "images/blog/bachelorette-trip-planning.jpg",
        "images/blog/bali-7-day-itinerary.jpg",
        "images/blog/best-digital-nomad-destinations-2026.jpg",
        "images/blog/best-fall-foliage-destinations.jpg",
        "images/blog/best-food-destinations-2026.jpg",
        "images/blog/best-group-trip-destinations-2026.jpg",
        "images/blog/best-summer-destinations-2026.jpg",
        "images/blog/cheapest-flights-2026-when-and-where-to-book.jpg",
        "images/blog/first-trip-japan.jpg",
        "images/blog/first-trip-to-vietnam-2026.jpg",
        "images/blog/group-travel-mistakes.jpg",
        "images/blog/group-trip-destinations-2026.jpg",
        "images/blog/group-trip-itinerary-template.jpg",
        "images/blog/group-trip-planning.jpg",
        "images/blog/group-trip-split-costs.jpg",
        "images/blog/honeymoon-on-a-budget-2026.jpg",
        "images/blog/is-it-safe-to-travel-to-the-us-2026.jpg",
        "images/blog/italy-budget-travel.jpg",
        "images/blog/midnight-sun-best-destinations.jpg",
        "images/blog/new-york-5-day-itinerary.jpg",
        "images/blog/paris-vs-rome.jpg",
        "images/blog/plan-trip-with-ai.jpg",
        "images/blog/seoul-5-day-itinerary.jpg",
        "images/blog/solo-travel-ai.jpg",
        "images/blog/spring-summer-travel-guide.jpg",
        "images/blog/sustainable-travel-guide-2026.jpg",
        "images/blog/travel-packing-checklist.jpg",
        "images/blog/travel-planning-stress-how-ai-helps.jpg",
        "images/blog/travel-planning-stress.jpg",
        "images/blog/trust-ai-itinerary.jpg",
        "images/blog/weekend-getaway-ai.jpg",
        "images/blog/where-to-go-in-april.jpg",
        "images/blog/where-to-go-in-august.jpg",
        "images/blog/where-to-go-in-february.jpg",
        "images/blog/where-to-go-in-january.jpg",
        "images/blog/where-to-go-in-may.jpg",
        "images/blog/where-to-go-in-november.jpg",
        "images/blog/where-to-go-in-october.jpg",
        "images/blog/where-to-go-in-september.jpg",
      ],
);

// A Pexels photo page ends in the photo's id: https://www.pexels.com/photo/<words>-<id>/
const PEXELS_PHOTO = /^https:\/\/www\.pexels\.com\/photo\/(?:[a-z0-9-]+-)?(\d+)\/?$/;

function pexelsProblem(r) {
  if (typeof r.photographer !== "string" || !r.photographer.trim()) return "no photographer";
  const page = typeof r.url === "string" ? r.url.match(PEXELS_PHOTO) : null;
  if (!page) return "url is not a Pexels photo page";
  if (String(r.pexels_id) !== page[1]) return "pexels_id does not match the url";
  return null;
}

/** Why a record shows no licence for its picture, or null when it does. */
function recordProblem(r) {
  if (!r || typeof r !== "object") return "no entry in CREDITS.json";
  if ("own" in r) {
    if (typeof r.own !== "string" || !r.own.trim()) return "own: says nothing";
    if (r.photos === undefined) return null;
    if (!Array.isArray(r.photos) || r.photos.length === 0) return "photos: not a list of Pexels records";
    for (const p of r.photos) {
      const why = pexelsProblem(p ?? {});
      if (why) return `a photo inside it: ${why}`;
    }
    return null;
  }
  return pexelsProblem(r);
}

const posix = (p) => p.split(sep).join("/");

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!OWN_CHECK.has(posix(relative(PUBLIC, full)))) walk(full, out);
    } else if (PICTURE.test(name)) out.push(full);
  }
  return out;
}

function readCredits(folder, problems) {
  const file = join(folder, "CREDITS.json");
  if (!existsSync(file)) return new Map();
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(list)) throw new Error("not a list");
    return new Map(list.map((r) => [r?.file, r]));
  } catch (e) {
    problems.push(`${posix(relative(PUBLIC, file))}: unreadable (${e.message})`);
    return new Map();
  }
}

function check() {
  const problems = [];
  const pictures = walk(PUBLIC);
  const folders = new Map();
  for (const p of pictures) {
    const folder = dirname(p);
    if (!folders.has(folder)) folders.set(folder, readCredits(folder, problems));
  }
  let waiting = 0;
  for (const p of pictures) {
    const path = posix(relative(PUBLIC, p));
    const why = recordProblem(folders.get(dirname(p)).get(basename(p)));
    if (KNOWN_UNRECORDED.has(path)) {
      if (!why) problems.push(`${path}: recorded now, so delete its line in KNOWN_UNRECORDED`);
      else waiting++;
    } else if (why) problems.push(`${path}: ${why}`);
  }
  for (const [folder, credits] of folders) {
    for (const file of credits.keys()) {
      if (!existsSync(join(folder, String(file)))) problems.push(`${posix(relative(PUBLIC, join(folder, String(file))))}: a record for a picture that isn't there`);
    }
  }
  for (const path of KNOWN_UNRECORDED) {
    if (!existsSync(join(PUBLIC, path))) problems.push(`${path}: gone, so delete its line in KNOWN_UNRECORDED`);
  }
  if (problems.length) {
    console.error(`\n✗ site pictures: ${problems.length} without a recorded source\n`);
    for (const p of problems) console.error(`  • ${p}`);
    console.error(
      `\n  The site shows these with no credit, which only a Pexels photo (or our own work) allows.\n` +
        `  Fix: record the picture in its folder's CREDITS.json (Pexels page, id and photographer, or "own"),\n` +
        `  or replace it with a Pexels photo and record that.\n`,
    );
    process.exit(1);
  }
  console.log(
    `✓ site pictures: ${pictures.length - waiting} of ${pictures.length} with a recorded source` +
      (waiting ? `; ${waiting} still to record or replace (KNOWN_UNRECORDED)` : ""),
  );
}

if (process.argv[2] === "--check") check();
else {
  console.error("usage: node scripts/public-images.mjs --check");
  process.exit(2);
}
