import { WIKIMEDIA_IMAGE_PATH, wikimediaCardSrc } from "@/lib/images/wikimedia-credit";

/**
 * Wrap third-party image URLs in our same-origin proxy
 * (`/api/img/proxy/<encoded-url>`) when the host is known to occasionally
 * 504 to direct browser loads (Pexels via Cloudflare, the worst
 * offender). Passes through untouched for hosts not on the list
 * — including own-domain URLs, data: URIs, and anything that's
 * already proxied.
 *
 * Why server-fetch helps when the browser fetch 504s: Pexels'
 * Cloudflare layer appears to apply different rate / bot signatures
 * to browser User-Agent + hot-link Referer combos vs. anonymous
 * Vercel egress: the same JPEG can be curl-able at 200 OK while
 * `<img src="https://images.pexels.com/...">` 504s twice in a row,
 * cache-bust retry included.
 *
 * Add hosts here as you discover them, and to IMG_PROXY_HOSTS in
 * `lib/api/img-proxy.ts`: the proxy rejects anything not on it.
 */

const PROXIED_HOSTS = new Set<string>(["images.pexels.com"]);

export function proxyImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Already proxied or relative — passthrough.
  if (url.startsWith("/")) return url;
  if (url.startsWith("data:")) return url;
  if (url.startsWith("blob:")) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.protocol !== "https:") return url;
  if (!PROXIED_HOSTS.has(parsed.hostname)) return url;
  // Path-encoded, NOT query-string. Next.js 16 requires images.localPatterns
  // to allow-list query strings on local Image src, and `search` only
  // accepts exact-match — no wildcards — so `?url=<varies>` can't be
  // allow-listed. Encoding the URL into a path segment sidesteps that
  // constraint entirely. The proxy route reads it from params.token.
  //
  // A query-string src fails with:
  //   "Image with src \"/api/img/proxy?url=...\" is using a query string
  //    which is not configured in images.localPatterns."
  return `/api/img/proxy/${encodeURIComponent(url)}`;
}

/**
 * True for same-origin API image srcs (the stored Wikimedia photos, /api/img/proxy).
 * Public, crawlable surfaces render these `unoptimized`: robots.txt keeps
 * crawlers off /api/ but not off /_next/image. Private pages keep the optimizer.
 */
export function isApiImageSrc(src: string | null | undefined): boolean {
  return !!src && src.startsWith("/api/");
}

/** A stored Wikimedia cover at its 960px copy, for cards that skip the optimizer; any other src is returned unchanged. */
export function cardSizedSrc(src: string): string {
  return src.startsWith(WIKIMEDIA_IMAGE_PATH) ? wikimediaCardSrc(src) : src;
}
