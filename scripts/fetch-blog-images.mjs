/**
 * Fetch high-quality blog cover images from Pexels API.
 * Replaces placeholder gradient images (< 60KB) with real photos.
 * Resizes to 1200x630 using sharp.
 *
 * Records each photo it saves (Pexels page, id, photographer) in public/images/blog/CREDITS.json: the covers show no
 * credit, which only the Pexels licence allows, and the build fails on a picture without a record.
 *
 * Usage: PEXELS_API_KEY=xxx node scripts/fetch-blog-images.mjs
 *   or: source .env.local && node scripts/fetch-blog-images.mjs
 */

import { mkdir, stat } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const API_KEY = process.env.PEXELS_API_KEY;
if (!API_KEY) {
  console.error("❌ PEXELS_API_KEY environment variable is required");
  process.exit(1);
}

const OUT_DIR = join(process.cwd(), "public/images/blog");
const PEXELS_API = "https://api.pexels.com/v1/search";
const MAX_PLACEHOLDER_SIZE = 60_000; // Files under 60KB are considered placeholders

// Map each blog slug to a descriptive Pexels search query
const BLOG_QUERIES = {
  // Winter 2026–27 holiday and festival guides
  "where-to-spend-christmas": "christmas tree snowy town square lights",
  "where-to-spend-new-years-eve": "new year fireworks harbour city night",
  "new-years-eve-in-the-snow": "snowy mountain chalet night lights",
  "epiphany-around-the-world": "three kings nativity figurines",
  "lunar-new-year-where-to-celebrate": "chinese new year red lanterns street",
  "carnival-around-the-world": "carnival parade costumes dancers",
  // 2027 planning pillars
  "2027-travel-calendar": "hand placing pins on world map travel planning",
  "best-places-to-travel-2027": "total solar eclipse sky",
  "solar-eclipse-2027": "total solar eclipse corona Valencia",
  "camino-de-santiago-2027": "Camino de Santiago waymark scallop shell",
  // Standalone August month page
  "where-to-go-in-august": "Dolomites alpine lake mountains summer",
  // Multi-city content
  "most-planned-destinations-2026": "traveler planning trip map passport notebook",
  "japan-golden-route-itinerary": "Fushimi Inari shrine torii gates Kyoto",
  "greek-island-hopping-itinerary": "Santorini Oia caldera white houses sunset",
  // Phase 1B - Itineraries
  "3-day-paris-itinerary": "Paris Eiffel Tower cityscape",
  "5-day-italy-itinerary": "Italy Rome Colosseum travel",
  "bali-7-day-itinerary": "Bali rice terraces temple",
  "tokyo-4-day-itinerary": "Tokyo Shibuya neon cityscape",
  "barcelona-3-day-itinerary": "Barcelona Sagrada Familia architecture",

  // Phase 3 - Seasonal/Natural events
  "best-places-to-see-northern-lights": "northern lights aurora borealis sky",
  "japan-cherry-blossom-season-guide": "cherry blossom Japan sakura spring",
  "best-fall-foliage-destinations": "autumn fall foliage colorful forest",
  "great-migration-africa-when-and-where": "wildebeest migration Africa savanna",
  "midnight-sun-best-destinations": "midnight sun Norway Arctic summer",
  "monsoon-season-where-to-go-and-avoid": "monsoon rain tropical Asia",

  // Phase 4 - More itineraries
  "london-4-day-itinerary": "London Big Ben Thames cityscape",
  "new-york-5-day-itinerary": "New York Manhattan skyline",
  "istanbul-3-day-itinerary": "Istanbul Blue Mosque Bosphorus",
  "lisbon-3-day-itinerary": "Lisbon tram colorful buildings",
  "bangkok-5-day-itinerary": "Bangkok temple golden sunset",

  // Phase 4 - Comparison/Best-of
  "bali-vs-thailand": "tropical beach paradise palm trees",
  "paris-vs-rome": "European architecture romantic cityscape",
  "cheapest-destinations-in-europe": "colorful European village budget travel",
  "cheapest-destinations-in-asia": "Asian street market vibrant food",
  "best-summer-destinations-2026": "summer beach Mediterranean blue water",

  // Phase 5 - Monthly guides
  "where-to-go-in-march": "spring travel cherry blossom destination",
  "where-to-go-in-june": "summer Mediterranean coast travel",
  "where-to-go-in-september": "autumn shoulder season European city",
  "where-to-go-in-december": "Christmas market winter travel snow",
  "best-christmas-markets-europe-2026": "Christmas market Europe wooden stalls warm lights cathedral evening",
  "travel-packing-checklist": "travel suitcase packing luggage",
  "international-travel-checklist": "passport boarding pass travel documents",

  // Phase 6 - Passport/Visa + remaining months
  "passport-power-index-2026": "passport travel world map stamps",
  "visa-free-destinations-by-passport": "airport travel international departure",
  "visa-requirements-us-citizens": "US passport travel visa stamps",
  "where-to-go-in-january": "winter sun tropical beach escape",
  "where-to-go-in-april": "spring tulips Amsterdam colorful",
  "where-to-go-in-july": "peak summer Greek island coast",
  "where-to-go-in-october": "fall foliage autumn destination travel",
  "where-to-go-in-november": "shoulder season temple warm travel",

  // Phase 7 - AI/planning posts + group travel
  "ai-trip-planner-vs-travel-agent": "AI technology travel planning laptop map",
  "can-you-trust-ai-travel-itinerary": "trust technology AI travel smartphone map",
  "how-ai-is-changing-travel-planning": "futuristic travel AI technology globe",
  "how-to-plan-a-trip-with-ai": "person planning trip laptop coffee map",
  "plan-weekend-getaway-with-ai": "weekend getaway couple suitcase road trip",
  "solo-travel-planning-with-ai": "solo traveler backpack scenic landscape",
  "travel-planning-stress-how-ai-helps": "stressed traveler overwhelmed luggage airport",
  "how-to-plan-a-group-trip": "group friends planning trip together table",
  "how-to-plan-a-bachelorette-trip": "bachelorette party celebration friends travel",
  "group-travel-mistakes-to-avoid": "group travelers confused lost map",
  "group-trip-budget-how-to-split-costs": "friends splitting bill money travel budget",
  "best-group-trip-destinations-2026": "group friends beach vacation destination",

  // Phase 8 - Destination-specific + budget
  "first-trip-to-japan-what-you-need-to-know": "Japan Tokyo temple cherry blossom first visit",
  "how-to-plan-trip-to-italy-on-a-budget": "Italy Tuscany vineyard budget travel",
  "best-honeymoon-destinations-2026": "romantic couple honeymoon tropical sunset",

  // Phase 9 - Trending/political
  "is-it-safe-to-travel-to-the-us-2026": "United States American flag travel safety airport",

  // Phase 10 - Tier 1 trending topics April 2026
  "fifa-world-cup-2026-travel-guide": "football stadium crowd World Cup fans celebration",
  "us-tariffs-impact-travel-costs-2026": "airport departure board prices expensive travel costs",
  "coolcation-destinations-2026": "Norway fjord cool summer landscape blue water mountains",
  "mete-estate-2026-mare": "Mediterranean beach turquoise water summer umbrella vacation",
  "dove-andare-agosto-2026": "Greek bay boats turquoise water August summer holiday",
  "cheapest-southeast-asia-backpackers-2026": "backpacker street market Southeast Asia colorful vibrant",

  // Phase 11 - SEO expansion April 2026
  "etias-europe-travel-authorization-2026": "European passport control airport border travel",
  "paris-vs-barcelona": "Paris Eiffel Tower Barcelona Sagrada Familia split comparison",
  "lisbon-vs-porto": "Lisbon tram Porto riverside city comparison Portugal",
  "tokyo-vs-seoul": "Tokyo neon lights Seoul Bukchon hanok village comparison",
  "pianificatore-viaggio-ai-2026": "smartphone travel planning AI map itinerary coffee",
  "itinerario-sardegna-7-giorni": "Sardinia turquoise beach cala crystal clear water",
  "itinerario-puglia-5-giorni": "Puglia Alberobello trulli white houses olive trees",
  "cheapest-european-cities-for-food-2026": "European food market fresh ingredients street vendor",
  "trending-destinations-may-2026": "spring travel trending destination flowers scenic",
  "chatgpt-vs-ai-trip-planners": "AI chatbot travel planning smartphone map comparison",
  "solo-female-travel-safety-guide-2026": "solo woman traveler backpack scenic overlook confident",

  // Phase 12 - 3 pillars from the consolidation. JPGs were hand-downloaded;
  // the entries are here so any future re-run keeps them in sync.
  "2026-travel-calendar": "passport world map travel planning year calendar",
  "honeymoon-planning-guide": "romantic couple sunset honeymoon tropical beach",
  "spring-summer-travel-guide": "summer beach turquoise water ocean vacation",
};

async function fetchPexels(query) {
  const url = `${PEXELS_API}?query=${encodeURIComponent(query)}&per_page=15&orientation=landscape&size=large`;
  const res = await fetch(url, {
    headers: { Authorization: API_KEY },
  });

  if (!res.ok) {
    throw new Error(`Pexels API error: ${res.status} ${res.statusText}`);
  }

  const data = await res.json();
  if (!data.photos || data.photos.length === 0) {
    return null;
  }

  // Pick the best photo: prefer wider aspect ratios and larger images
  // Filter for photos that are landscape-oriented (width > height)
  const landscape = data.photos.filter((p) => p.width > p.height);
  const candidates = landscape.length > 0 ? landscape : data.photos;

  // Pick from top 3 by size for variety but quality
  const top = candidates.slice(0, 3);
  const pick = top[Math.floor(Math.random() * top.length)];

  return { src: pick.src.large2x || pick.src.large || pick.src.original, id: pick.id, photographer: pick.photographer, url: pick.url };
}

/** The cover's Pexels record, beside it in CREDITS.json (one per file, sorted). */
function recordCredit(file, photo) {
  const path = join(OUT_DIR, "CREDITS.json");
  const list = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
  const next = list.filter((r) => r.file !== file);
  next.push({ file, photographer: photo.photographer, url: photo.url, pexels_id: photo.id });
  next.sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
}

async function downloadAndResize(imageUrl, outputPath) {
  const res = await fetch(imageUrl, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading image`);

  const buffer = Buffer.from(await res.arrayBuffer());

  await sharp(buffer)
    .resize(1200, 630, { fit: "cover", position: "centre" })
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(outputPath);
}

async function isPlaceholder(filePath) {
  if (!existsSync(filePath)) return true;
  const stats = await stat(filePath);
  return stats.size < MAX_PLACEHOLDER_SIZE;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  // A slug as the only argument fetches just that one.
  const only = process.argv[2];
  const slugs = only ? [only] : Object.keys(BLOG_QUERIES);
  let replaced = 0;
  let skipped = 0;
  let failed = 0;

  console.log(`\n🖼️  Fetching blog images from Pexels (${slugs.length} posts)\n`);

  for (const slug of slugs) {
    const outPath = join(OUT_DIR, `${slug}.jpg`);
    const query = BLOG_QUERIES[slug];

    // Check if current image is already a real photo (> 60KB)
    if (!(await isPlaceholder(outPath))) {
      console.log(`⏭  ${slug} — already has real image, skipping`);
      skipped++;
      continue;
    }

    console.log(`📥 ${slug} — searching "${query}"...`);

    try {
      const photo = await fetchPexels(query);

      if (!photo) {
        console.log(`   ❌ No results for "${query}"`);
        failed++;
        continue;
      }

      await downloadAndResize(photo.src, outPath);
      recordCredit(`${slug}.jpg`, photo);

      const stats = await stat(outPath);
      const sizeKB = Math.round(stats.size / 1024);
      console.log(`   ✅ ${slug}.jpg (${sizeKB}KB, 1200×630)`);
      replaced++;
    } catch (err) {
      console.log(`   ❌ ${slug} failed: ${err.message}`);
      failed++;
    }

    // Rate limit: 200 requests/hour for Pexels free tier
    await new Promise((r) => setTimeout(r, 400));
  }

  console.log(`\n✅ Done: ${replaced} replaced, ${skipped} skipped, ${failed} failed out of ${slugs.length}\n`);
}

main();
