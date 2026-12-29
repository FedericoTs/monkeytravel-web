/**
 * Wikimedia Commons photos we serve for destinations (lib/images/wikimedia.ts)
 * carry their credit in the URL: author, licence and Commons file name. Every
 * place that shows the photo (hero, trip card, share page) can then credit it
 * without a lookup, as the free licences require. Client-safe.
 */

export const WIKIMEDIA_IMAGE_PATH = "/api/images/wikimedia/";

export interface PhotoCredit {
  author: string;
  license: string;
  /** Commons file name, without "File:". */
  file: string;
}

/**
 * The licences a photo is shown under: public domain, CC0, and the 4.0 Creative Commons ones.
 */
const SHOWN_LICENCE = /^(cc0|public domain|pd\b|cc by(-sa)? 4\.0\b)/i;

/** Whether a photo can be shown with the credit its licence asks for: the file, and an author unless it is public domain. */
export function canCredit({ author, license, file }: PhotoCredit): boolean {
  const name = license.trim();
  return file !== "" && SHOWN_LICENCE.test(name) && (author.trim() !== "" || !/^cc by/i.test(name));
}

/** The served path with its credit attached. */
export function withCredit(path: string, credit: PhotoCredit): string {
  const q = new URLSearchParams({ a: credit.author, l: credit.license, f: credit.file });
  return `${path}?${q.toString()}`;
}

/**
 * Photos the site no longer shows, though a stored row or a saved trip may still
 * name one: by the id in their served path, with the licensed local photo served
 * in place of it (null: none); and every photo by an author, by authorKey of the
 * name Commons credits.
 */
const WITHDRAWN = new Map<string, string | null>([
  ["5aaefd053513ea3039ee", "/images/destinations/lisbon.jpg"],
  ["aa88985714eee8246b9d", null],
  ["a21158be61caeef01471", null],
  ["dcb700ac562cfdb0909b", null],
  ["4cfc3c2d5c281c944b99", null],
  ["764eee482c9b18780044", null],
  // Named after the Roman Forum, but shows Trajan's Market.
  ["3e49b2e2685bdb5d4d35", null],
]);
const WITHDRAWN_AUTHORS: ReadonlySet<string> = new Set(["9a5917dc"]);

/** A short fingerprint of an author's name, whatever its case and spacing. */
export function authorKey(author: string): string {
  const s = author.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * For a photo the site no longer shows, by its served id or its author: the
 * local photo that stands in for it, or null for none. Undefined for any other.
 */
export function withdrawnStandIn(
  id: string,
  author: string,
  authors: ReadonlySet<string> = WITHDRAWN_AUTHORS,
): string | null | undefined {
  if (WITHDRAWN.has(id)) return WITHDRAWN.get(id) ?? null;
  return authors.has(authorKey(author)) ? null : undefined;
}

const SERVED_ID = /\/([0-9a-f]{20})-\d+\.jpg(?=\?|$)/;

/** The credit a served photo's query carries; a part it doesn't name is empty. */
export function creditFrom(query: URLSearchParams): PhotoCredit {
  return { author: query.get("a") ?? "", license: query.get("l") ?? "", file: query.get("f") ?? "" };
}

const creditOf = (url: string) => creditFrom(new URLSearchParams(url.split("?")[1] ?? ""));

/** Whether a served photo's URL names one the site no longer shows, or can't credit. */
export function isWithdrawnUrl(url: string | null | undefined, authors: ReadonlySet<string> = WITHDRAWN_AUTHORS): boolean {
  if (!url?.startsWith(WIKIMEDIA_IMAGE_PATH)) return false;
  const credit = creditOf(url);
  return !canCredit(credit) || withdrawnStandIn(SERVED_ID.exec(url)?.[1] ?? "", credit.author, authors) !== undefined;
}

/** The credit of a stored Wikimedia photo URL; null for any other URL, and for one the site no longer shows. */
export function readCredit(url: string | null | undefined): PhotoCredit | null {
  if (!url?.startsWith(WIKIMEDIA_IMAGE_PATH) || isWithdrawnUrl(url)) return null;
  return creditOf(url);
}

/** The photo's page on Commons: author, licence and source in full. */
export function commonsPage(file: string): string {
  return `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, "_"))}`;
}

const CC_LICENCE = /^cc (by(?:-sa)?) (\d)(?:\.(\d))?(?: ([a-z]{2,3}))?$/i;

/** The licence itself on creativecommons.org, from its short name on Commons; null for public domain and any other. */
export function licenceUrl(license: string): string | null {
  const name = license.trim();
  if (/^cc0\b/i.test(name)) return "https://creativecommons.org/publicdomain/zero/1.0/";
  const m = CC_LICENCE.exec(name);
  if (!m) return null;
  const port = m[4] ? `${m[4].toLowerCase()}/` : "";
  return `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}.${m[3] ?? "0"}/${port}`;
}

const STORED_WIDTH = /-(\d+)\.jpg(?=\?|$)/;

/** The same stored photo at another of its stored widths. */
export function atStoredWidth(url: string, width: number): string {
  return url.replace(STORED_WIDTH, `-${width}.jpg`);
}

/** A stored cover at its 960px copy, for cards; any other URL unchanged. */
export function wikimediaCardSrc(url: string): string {
  if (!url.startsWith(WIKIMEDIA_IMAGE_PATH)) return url;
  return Number(STORED_WIDTH.exec(url)?.[1]) > 960 ? atStoredWidth(url, 960) : url;
}

/** A stored activity photo (500px, for cards) at its 960px copy, for the activity sheet; any other URL unchanged. */
export function wikimediaSheetSrc(url: string): string;
export function wikimediaSheetSrc(url: string | null | undefined): string | null | undefined;
export function wikimediaSheetSrc(url: string | null | undefined) {
  return url?.startsWith(WIKIMEDIA_IMAGE_PATH) && /-500\.jpg(\?|$)/.test(url) ? atStoredWidth(url, 960) : url;
}

/** A srcset for a stored activity photo, so a wide card gets the 960px copy. Undefined for other URLs. */
export function wikimediaStopSrcSet(url: string): string | undefined {
  const larger = wikimediaSheetSrc(url);
  return larger === url ? undefined : `${url} 500w, ${larger} 960w`;
}

/** The `sizes` for it: a phone keeps the 500px copy whatever its pixel density, and a wide card is about 1120px. */
export const STOP_PHOTO_SIZES = "(max-width: 640px) 160px, 1120px";

/** A srcset for a stored cover, so phones get the 960px copy. Undefined for other URLs. */
export function wikimediaSrcSet(url: string | null | undefined): string | undefined {
  if (!url?.startsWith(WIKIMEDIA_IMAGE_PATH)) return undefined;
  const width = Number(STORED_WIDTH.exec(url)?.[1]);
  if (!(width > 960)) return undefined;
  return `${atStoredWidth(url, 960)} 960w, ${url} ${width}w`;
}
