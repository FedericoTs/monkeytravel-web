import { createHash } from "crypto";
import { haversineKm, type LatLng } from "@/lib/map/geo";
import { canCredit, WIKIMEDIA_IMAGE_PATH, withCredit, withdrawnStandIn } from "@/lib/images/wikimedia-credit";

/**
 * Destination photos from Wikimedia Commons, under free licences. The cover is
 * one of the place's own photos when one is large: its Wikidata images, then
 * its English Wikipedia article's lead image, then, only when none of those is,
 * the lead images of its articles in other languages; else a photo from the
 * See, Do and Understand sections of its Wikivoyage article, where the gallery
 * comes from. Nothing is stored: a photo's URL names the Commons file, and the
 * CDN keeps what app/api/images/wikimedia/[file]/route.ts fetches from there.
 */

export const COMMONS_USER_AGENT = "MonkeyTravel/1.0 (https://monkeytravel.app; support@monkeytravel.app)";
const WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php";
export const WIKIDATA_API = "https://www.wikidata.org/w/api.php";
const WIKIVOYAGE_API = "https://en.wikivoyage.org/w/api.php";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";

/** Copies of older photos, for when Commons can't serve one. Nothing new goes here. */
export const DESTINATION_IMAGES_BUCKET = "destination-images";
const GALLERY_SIZE = 4;
/** How wide a gallery photo is served: a smaller one is all a tile needs. */
const TILE_WIDTH = 330;
const MAX_CANDIDATES = 30;
/** The other languages whose article on the place may lead with a large photo of it, in the order they're asked. */
const OTHER_WIKIS = ["de", "fr", "es", "it", "pt"];

// Not a view of the place: maps, flags and emblems, or a transport hub.
const NOT_A_VIEW =
  /\b(maps?|flags?|logos?|icons?|seals?|coat of arms|emblems?|locator|banners?|diagrams?|charts?|plans?|airport|aeroporto|aeropuerto|aéroport|flughafen|bus (station|terminal|stop)|buseta)\b/i;
// Wikivoyage sections where travel editors put the sights. "Nearby popular
// Wikipedia articles" was tried instead and surfaced crimes and disasters.
const TRAVEL_SECTION = /^(see|do|understand|districts)\b/i;
// A Districts section shows its district map as a [[File:]] whose name may not
// say "map" (its caption does), next to photos of the districts.
const DISTRICT_MAP = /\bmaps?\b/i;

export interface CommonsFile {
  /** Commons file name, without "File:". */
  name: string;
  width: number;
  height: number;
  mime: string;
  license: string;
  artist: string;
  restrictions: string;
  /** An old artwork, print or photo: its picture is not how the place looks now. */
  old?: boolean;
}

export interface DestinationPhotos {
  /** Served cover URL, credit attached, at its largest stored width. */
  cover: string;
  /** Served gallery thumbnails, credit attached. */
  gallery: string[];
  /** Where the place the photos show is. */
  at?: LatLng;
}

/** Where a trip is: the middle of its stops, and how far from it they spread. */
export interface NearPoint extends LatLng {
  km: number;
}

// The place a destination names lies within the trip's spread and this much
// more. Past it, it is another place of the same name: "Seul" (Portuguese for
// Seoul) is also a lake in Ontario.
const NEAR_SLACK_KM = 100;

export const isNear = (at: LatLng, near: NearPoint) => haversineKm(at, near) <= near.km + NEAR_SLACK_KM;

const sameName = (a: string, b: string) => a.replace(/_/g, " ").toLowerCase() === b.replace(/_/g, " ").toLowerCase();

/**
 * Big enough (a hero by default), landscape, a JPEG photo, one the site can
 * credit (canCredit), and not one it no longer shows.
 */
export function isUsablePhoto(f: CommonsFile, minWidth = 1280): boolean {
  return isUsableView(f, minWidth, 1.2);
}

/** A usable photo at least `minRatio` times as wide as it is tall: a square one crops well into a card. */
export function isUsableView(f: CommonsFile, minWidth: number, minRatio: number): boolean {
  return (
    f.mime === "image/jpeg" &&
    f.width >= minWidth &&
    f.width / f.height >= minRatio &&
    !f.old &&
    canCredit({ author: f.artist, license: f.license, file: f.name }) &&
    !/trademark/i.test(f.restrictions) &&
    !NOT_A_VIEW.test(f.name.replace(/_/g, " ")) &&
    withdrawnStandIn(commonsPhotoId(f.name), f.artist) === undefined
  );
}

/** File names in a Wikivoyage article's travel sections, in order, without repeats. */
export function travelSectionImages(wikitext: string): string[] {
  const names: string[] = [];
  let section = "";
  for (const line of wikitext.split("\n")) {
    const heading = /^==\s*([^=].*?)\s*==\s*$/.exec(line);
    if (heading) {
      section = heading[1];
      continue;
    }
    if (!TRAVEL_SECTION.test(section)) continue;
    const districts = /^districts\b/i.test(section);
    for (const m of line.matchAll(/\[\[(?:File|Image):([^|\]]+)(?=([^\]]*))/gi)) {
      if (!(districts && DISTRICT_MAP.test(m[2]))) names.push(m[1]);
    }
    for (const m of line.matchAll(/\|\s*image\s*=\s*([^|}\n]+)/gi)) names.push(m[1]);
  }
  const seen = new Set<string>();
  return names
    .map((n) => n.trim().replace(/^(File|Image):/i, ""))
    .filter((n) => {
      const key = n.replace(/_/g, " ").toLowerCase();
      if (!n || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** A link that leads somewhere instead of naming anyone: "(talk)", "[2]", "Flickr", a bare URL. */
function isNotAName(linkText: string): boolean {
  const text = linkText.replace(/<[^>]*>/g, "").trim().replace(/^\((.*)\)$/, "$1").trim();
  return (
    /^(?:uploads|contribs|contributions|more photos|(?:photo )?portfolio|flickr|website|homepage|\[\d+\]|(?:https?:\/\/|www\.)\S*)$/i.test(text) ||
    text.split("/").some((word) => /^talk$/i.test(word.trim()))
  );
}

// What Commons puts around a name, peeled off until nothing changes: "Photo
// by …", "The original uploader was … at English Wikipedia", "User:…",
// "File:x.jpg: …", "(cs:…)", a signature's date, a URL, the rest of a sentence.
const AROUND_A_NAME: [RegExp, string][] = [
  [/^\(([^()]*)\)$/, "$1"],
  [
    /^(?:(?:this|the) (?:photo|photograph|image|picture|file|work)\b[^.]*?\bby\s+|(?:[\p{L}.]+ ){0,3}(?:photo|photograph|image|img|picture) by\s+|by\s+|(?:the )?original uploader was\s+|original(?: work)?:\s*|source:\s*|flickr user:\s*|(?:\p{L}+ )?wikipedia user\s+|(?:[a-z-]{1,3}:){0,2}user(?::\s*|\s+)|\(WT-[a-z]+\)\s*|(?:file:)?[^:]*?\.(?:jpe?g|png|svg|gif|tiff?)\s*:\s*)/iu,
    "",
  ],
  [/\s+(?:at|on) (?:the )?(?:\p{L}+ )?(?:[a-z-]{2,12}[.:])?(?:wikipedia|wikivoyage|commons)\b.*$/iu, ""],
  [/\s+(?:-\s+)?(?:user:|derivative(?: work)?:).*$/i, ""],
  [/\s*\((?:[a-z-]{2,3}:[^()]*|attribution required|own work)\)/gi, ""],
  [/\((?:[a-z]{1,3}:)?user:\s*/gi, "("],
  [/\s*\d{1,2}:\d{2}, \d{1,2}\.? [\p{L}.]+ \d{4} \([A-Z]{2,5}\)/u, ""],
  [/[,;]?\s*(?:https?:\/\/|www\.)\S+|\s*\[\d+\]/gi, ""],
  // "X. Feel free to use my photos…", but not the initials in "A. B. X".
  [/(?<!(?:^|\P{L})\p{Lu})\.\s+(?=\p{Lu}\p{Ll}+\s+\p{Ll}).*$/u, ""],
  [/(?<!(?:^|\P{L})\p{Lu}|\b(?:Jr|Sr|Inc|Ltd|Co))\.$|[\s,;:/–—-]+$/u, ""],
];

/** The user name in a field that is only a link to a profile: a wiki user page or a Flickr page. */
function profileName(html: string): string {
  const user = /\/wiki\/(?:[a-z-]+:)?user:([^"'?#<>\s/]+)/i.exec(html)?.[1];
  if (user) {
    try {
      return decodeURIComponent(user).replace(/_/g, " ");
    } catch {
      return user.replace(/_/g, " ");
    }
  }
  const flickr = /flickr\.com\/(?:photos|people)\/([\w.-]+)\/?["'<\s]/i.exec(html)?.[1];
  return flickr && !/^\d+$/.test(flickr) ? flickr : "";
}

/**
 * Commons' Artist field (HTML) as the author's name, or "" when it names
 * nobody. The field often wraps the name in more ("Photo by X (talk) at
 * English Wikipedia", Flickr's "X from Paris, France"), or is a whole note
 * ("This photo was taken by X. Feel free to use my photos…"); the name is
 * taken out of it.
 */
export function plainArtist(html: string): string {
  const lines = html
    .replace(/<a\b[^>]*>((?:(?!<\/a>)[\s\S])*)<\/a>/gi, (link, text: string) => (isNotAName(text) ? "" : link))
    .replace(/<br\s*\/?>|<\/(?:p|li|div|tr|td|th|dd|dt|h\d)>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((line) =>
      line
        .replace(/\s+/g, " ")
        .replace(/\s+([,;:.!?)\]])/g, "$1")
        .replace(/([(\[])\s+/g, "$1")
        .replace(/\s*\([\s·•|,;:/–—-]*\)/g, "")
        .trim(),
    );
  const first = lines.find((line) => /[\p{L}\p{N}]/u.test(line)) ?? "";
  if (/^(unknown|no machine-readable)/i.test(first)) return "";
  const flickr = /flickr\.com\//i.test(html);
  let name = first;
  for (let before = ""; name !== before; ) {
    before = name;
    for (const [pattern, replacement] of AROUND_A_NAME) name = name.replace(pattern, replacement).trim();
    if (flickr) name = name.replace(/^(.+?) from \S.*$/, "$1");
  }
  if (/\buser:/i.test(first)) name = name.replace(/_/g, " ");
  if (!name) return profileName(html);
  if (name.length <= 60) return name;
  const named = /\bby\s+((?:\p{Lu}[\p{L}'’-]*\.?\s+){0,3}\p{Lu}[\p{L}'’-]+)/u.exec(first);
  return named ? named[1] : "";
}

/** What to search for: the whole destination, then its first place ("Tokyo, Kyoto & Hiroshima"). */
export function searchQueries(destination: string): string[] {
  const whole = destination.replace(/\s+/g, " ").trim();
  const first = whole.split(/[,&;/]| and /)[0].trim();
  return [...new Set([whole, first].filter(Boolean))];
}

/**
 * The cover (the first of the place's own photos large enough for the hero, else the first other one) and up to four
 * gallery photos, each as wide as a tile is served.
 */
export function pickImages(
  files: CommonsFile[],
  isCoverCandidate: (f: CommonsFile) => boolean,
): { cover: CommonsFile; gallery: CommonsFile[] } | null {
  // Called with the photo alone: filter's own second argument, the position in the list, would be read as the width.
  const usable = files.filter((f) => isUsablePhoto(f));
  const cover = usable.find(isCoverCandidate) ?? usable[0];
  if (!cover) return null;
  return { cover, gallery: files.filter((f) => f !== cover && isUsablePhoto(f, TILE_WIDTH)).slice(0, GALLERY_SIZE) };
}

// Wikimedia allows a client three requests at once and turns one away for now (429) past its rate, naming how long to
// wait. Nothing more is asked of it meanwhile: a short wait is sat out and the request made once more; when the wait is
// longer the lookup fails, saying for how long, to be tried another time.
const MAX_AT_ONCE = 3;
const LONGEST_WAIT_MS = 5000;
const UNNAMED_WAIT_MS = 5000;
let asking = 0;
let quietUntil = 0;

/** Wikimedia turned the request away, and takes no more for `waitMs`. */
export class WikimediaBusy extends Error {
  constructor(hostname: string, readonly waitMs: number) {
    super(`${hostname} answered 429, for ${Math.ceil(waitMs / 1000)} s`);
  }
}

const inLine: (() => void)[] = [];

/** Runs the request when fewer than MAX_AT_ONCE others are under way, in the order they came. */
async function inTurn<T>(request: () => Promise<T>): Promise<T> {
  if (asking < MAX_AT_ONCE) asking++;
  else await new Promise<void>((resolve) => inLine.push(resolve));
  try {
    return await request();
  } finally {
    const next = inLine.shift();
    if (next) next();
    else asking--;
  }
}

/** Waits, unless the lookup is called off first. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

export async function wiki(base: string, params: Record<string, string | number>, signal: AbortSignal): Promise<unknown> {
  const query = new URLSearchParams({ format: "json", formatversion: "2" });
  for (const [k, v] of Object.entries(params)) query.set(k, String(v));
  const { hostname } = new URL(base);
  const ask = () =>
    inTurn(async () => {
      const wait = quietUntil - Date.now();
      if (wait > LONGEST_WAIT_MS) throw new WikimediaBusy(hostname, wait);
      if (wait > 0) await pause(wait, signal);
      const res = await fetch(`${base}?${query.toString()}`, { headers: { "User-Agent": COMMONS_USER_AGENT }, signal });
      if (res.status === 429) {
        const named = Number(res.headers.get("retry-after")) * 1000;
        quietUntil = Math.max(quietUntil, Date.now() + (named > 0 ? named : UNNAMED_WAIT_MS));
      }
      return res;
    });
  let res = await ask();
  if (res.status === 429) res = await ask();
  if (res.status === 429) throw new WikimediaBusy(hostname, Math.max(0, quietUntil - Date.now()));
  if (!res.ok) throw new Error(`${hostname} answered ${res.status}`);
  return res.json();
}

interface SearchPage {
  title: string;
  index?: number;
  pageprops?: { wikibase_item?: string };
  coordinates?: unknown[];
  pageimage?: string;
}

/** The Wikipedia article (with coordinates, so a place) the destination names: near the trip, when it says where. */
export async function findPlace(destination: string, signal: AbortSignal, near?: NearPoint) {
  for (const q of searchQueries(destination)) {
    const d = (await wiki(
      WIKIPEDIA_API,
      { action: "query", generator: "search", gsrsearch: q, gsrlimit: 5, prop: "pageprops|coordinates|pageimages", ppprop: "wikibase_item", piprop: "name", pilicense: "free" },
      signal,
    )) as { query?: { pages?: SearchPage[] } };
    const pages = [...(d.query?.pages ?? [])].sort((a, b) => (a.index ?? 99) - (b.index ?? 99));
    for (const p of pages) {
      const point = p.coordinates?.[0] as { lat?: unknown; lon?: unknown } | undefined;
      if (!p.pageprops?.wikibase_item || typeof point?.lat !== "number" || typeof point.lon !== "number") continue;
      const at = { lat: point.lat, lng: point.lon };
      if (near && !isNear(at, near)) continue;
      return { qid: p.pageprops.wikibase_item, lead: p.pageimage, at };
    }
  }
  return null;
}

interface Entity {
  claims?: { P18?: { mainsnak?: { datavalue?: { value?: unknown } } }[] };
  /** The place's Wikivoyage article and its Wikipedia articles in OTHER_WIKIS, by site ("enwikivoyage", "dewiki"). */
  sitelinks?: Record<string, { title?: string } | undefined>;
}

interface ImagePage {
  title: string;
  index?: number;
  imageinfo?: { width?: number; height?: number; mime?: string; extmetadata?: Record<string, { value?: string }> }[];
}

/**
 * Commons details of the named files, in the order given; missing files are
 * left out.
 */
export async function commonsFiles(names: string[], signal: AbortSignal): Promise<CommonsFile[]> {
  if (names.length === 0) return [];
  const d = (await wiki(COMMONS_API, { action: "query", titles: names.map((n) => `File:${n}`).join("|"), ...FILE_DETAILS }, signal)) as {
    query?: { pages?: ImagePage[] };
  };
  const pages = d.query?.pages ?? [];
  return names.flatMap((n) => fileOf(pages.find((p) => sameName(p.title, `File:${n}`))));
}

const FILE_DETAILS = { prop: "imageinfo", iiprop: "size|mime|extmetadata", iiextmetadatafilter: "LicenseShortName|Artist|Restrictions|Categories|DateTimeOriginal" };

// How Commons files a work whose copyright ran out with age, and a copy of an artwork.
const OLD_WORK = /(^|\|)PD[- ](old|art)\b/i;
const PHOTOS_SINCE = 1980;

/** Whether Commons files it as an old work, or dates it before the places looked as they do now. */
function isOld(categories: string, date: string): boolean {
  const year = /\b(1\d{3}|20\d{2})\b/.exec(date.replace(/<[^>]*>/g, " "))?.[1];
  return OLD_WORK.test(categories) || (year !== undefined && Number(year) < PHOTOS_SINCE);
}

function fileOf(page: ImagePage | undefined): CommonsFile[] {
  const info = page?.imageinfo?.[0];
  if (!page || !info) return [];
  const meta = info.extmetadata ?? {};
  return [
    {
      name: page.title.replace(/^File:/, ""),
      width: info.width ?? 0,
      height: info.height || 1,
      mime: info.mime ?? "",
      license: meta.LicenseShortName?.value ?? "",
      artist: plainArtist(meta.Artist?.value ?? ""),
      restrictions: meta.Restrictions?.value ?? "",
      ...(isOld(meta.Categories?.value ?? "", meta.DateTimeOriginal?.value ?? "") ? { old: true } : {}),
    },
  ];
}

/** The photos Commons' reviewers call quality images that show this Wikidata item, best match first. */
export async function reviewedPhotos(item: string, signal: AbortSignal): Promise<CommonsFile[]> {
  const d = (await wiki(
    COMMONS_API,
    {
      action: "query",
      generator: "search",
      gsrnamespace: 6,
      gsrlimit: 20,
      gsrsearch: `haswbstatement:P180=${item} haswbstatement:P6731=Q63348069 filemime:image/jpeg`,
      ...FILE_DETAILS,
    },
    signal,
  )) as { query?: { pages?: ImagePage[] } };
  return [...(d.query?.pages ?? [])].sort((a, b) => (a.index ?? 99) - (b.index ?? 99)).flatMap(fileOf);
}

/**
 * The lead image of each of the place's articles in OTHER_WIKIS, in order, asked one wiki after another; a wiki that
 * can't answer is passed over.
 */
async function otherLeads(sitelinks: Entity["sitelinks"], signal: AbortSignal): Promise<string[]> {
  const leads: string[] = [];
  for (const lang of OTHER_WIKIS) {
    const title = sitelinks?.[`${lang}wiki`]?.title;
    if (!title) continue;
    try {
      const d = (await wiki(
        `https://${lang}.wikipedia.org/w/api.php`,
        { action: "query", prop: "pageimages", piprop: "name", pilicense: "free", titles: title },
        signal,
      )) as { query?: { pages?: { pageimage?: string }[] } };
      const name = d.query?.pages?.[0]?.pageimage;
      if (name && !leads.some((n) => sameName(n, name))) leads.push(name);
    } catch (err) {
      if (signal.aborted) throw err;
    }
  }
  return leads;
}

/** The destination's cover and gallery on Commons, or null when it has no usable photo. */
export async function findDestinationPhotos(destination: string, signal: AbortSignal, near?: NearPoint) {
  const place = await findPlace(destination, signal, near);
  if (!place) return null;
  const sitefilter = ["enwikivoyage", ...OTHER_WIKIS.map((lang) => `${lang}wiki`)].join("|");
  const entity = (
    (await wiki(WIKIDATA_API, { action: "wbgetentities", ids: place.qid, props: "claims|sitelinks", sitefilter }, signal)) as {
      entities?: Record<string, Entity>;
    }
  ).entities?.[place.qid];
  const images = (entity?.claims?.P18 ?? []).map((claim) => claim.mainsnak?.datavalue?.value).filter((v): v is string => typeof v === "string");
  const voyage = entity?.sitelinks?.enwikivoyage?.title;
  const wikitext = voyage
    ? ((await wiki(WIKIVOYAGE_API, { action: "parse", page: voyage, prop: "wikitext", redirects: 1 }, signal)) as { parse?: { wikitext?: string } }).parse
        ?.wikitext ?? ""
    : "";
  // The place's own photos, the ones its editors chose to show it, cover it before a travel guide's.
  const own = [...images, place.lead ?? ""].filter(Boolean);
  const isOwn = (f: CommonsFile) => own.some((c) => sameName(c, f.name));
  const names: string[] = [];
  for (const n of [...own, ...travelSectionImages(wikitext)]) {
    if (!names.some((m) => sameName(m, n))) names.push(n);
  }
  let files = await commonsFiles(names.slice(0, MAX_CANDIDATES), signal);
  if (!files.some((f) => isUsablePhoto(f) && isOwn(f))) {
    const more = (await otherLeads(entity?.sitelinks, signal)).filter((n) => !names.some((m) => sameName(m, n)));
    if (more.length > 0) {
      own.push(...more);
      files = [...files, ...(await commonsFiles(more, signal))];
    }
  }
  const picked = pickImages(files, isOwn);
  return picked && { ...picked, at: place.at };
}

/** The id of a Commons file in a served photo's path. */
export function commonsPhotoId(name: string): string {
  return createHash("sha1").update(name.replace(/ /g, "_")).digest("hex").slice(0, 20);
}

/** Where Commons serves the file at a width, one of its standard thumbnail widths. */
export function commonsPhotoUrl(name: string, width: number): string {
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name.replace(/ /g, "_"))}?width=${width}`;
}

/** The photo's served URL at each width, credit attached. */
export function servedPhotoUrls(f: CommonsFile, widths: number[]): string[] {
  const id = commonsPhotoId(f.name);
  const credit = { author: f.artist, license: f.license.trim(), file: f.name };
  return widths.map((w) => withCredit(`${WIKIMEDIA_IMAGE_PATH}${id}-${w}.jpg`, credit));
}

/** The cover at its largest width, with a smaller copy for cards, and the gallery's thumbnails. */
export function destinationPhotoUrls(cover: CommonsFile, gallery: CommonsFile[]): DestinationPhotos {
  const coverUrls = servedPhotoUrls(cover, cover.width >= 1920 ? [960, 1920] : [960, 1280]);
  return { cover: coverUrls[coverUrls.length - 1], gallery: gallery.map((g) => servedPhotoUrls(g, [TILE_WIDTH])[0]) };
}

/** Finds the destination's photos; null when Commons has no usable one. */
export async function buildDestinationPhotos(destination: string, signal: AbortSignal, near?: NearPoint): Promise<DestinationPhotos | null> {
  const picked = await findDestinationPhotos(destination, signal, near);
  return picked && { ...destinationPhotoUrls(picked.cover, picked.gallery), at: picked.at };
}
