/**
 * Some page addresses work as keys: whoever has a shared-trip, invite, join or
 * feedback link, or a day link's signed key, can open what it points to. The
 * analytics tools get those addresses with the key replaced, so neither they
 * nor anyone reading them holds a working link.
 */

// "/" as written, or percent-encoded (once or more) inside another address.
const SLASH = "(?:/|%(?:25)*2[Ff])";
// A key ends where an address, an encoded address or a quoted attribute ends it.
const KEY = String.raw`[^/?#&%\s"\\]+`;
const KEYED_PATHS = new RegExp(`(${SLASH}(shared|invite|feedback|join|api/invites|api/plans)${SLASH})${KEY}`, "g");
// Unsubscribe and invite tokens, sign-in codes, the day link's signed and send
// keys, and an emailed answer link's key.
const KEY_PARAMS = ["token", "code", "token_hash", "k", "s", "t"];
/** Whether a query parameter of this name holds a key. */
export const isKeyParam = (name: string) => KEY_PARAMS.includes(name);
const KEYED_PARAMS = new RegExp(
  `((?:[?&]|%(?:25)*(?:3[Ff]|26))(?:${KEY_PARAMS.join("|")})(?:=|%(?:25)*3[Dd]))${KEY}`,
  "g",
);

/** A key written anywhere in a text: in a path, or in a query, whose name stays. */
export function scrubText(text: string): string {
  return text
    .replace(KEYED_PATHS, (_whole, lead: string, kind: string) => lead + (kind === "join" ? ":code" : ":token"))
    .replace(KEYED_PARAMS, "$1:key");
}

export function scrubUrl(value: string): string {
  const hashAt = value.indexOf("#");
  const beforeHash = hashAt === -1 ? value : value.slice(0, hashAt);
  // A fragment with parameters (a sign-in return) goes; a plain anchor stays.
  const hash = hashAt === -1 || value.slice(hashAt).includes("=") ? "" : value.slice(hashAt);
  const queryAt = beforeHash.indexOf("?");
  if (queryAt === -1) return scrubText(beforeHash + hash);
  let query = beforeHash.slice(queryAt + 1);
  const params = new URLSearchParams(query);
  // Rebuilt only when a key is in it, so other queries keep their exact form.
  if (KEY_PARAMS.some((name) => params.has(name))) {
    for (const name of KEY_PARAMS) params.delete(name);
    query = params.toString();
  }
  // The text pass finds a key carried inside another address (?redirect=%2Fshared%2F...).
  return scrubText(beforeHash.slice(0, queryAt) + (query ? `?${query}` : "") + hash);
}

// Properties that hold one whole address: a key in its query is dropped, as
// above. In any other text the key alone is replaced.
const URL_KEY = /(url|referrer|href)$/i;

/**
 * Every string in what an event carries, however deep: a clicked link's
 * address sits in a list of elements, a web-vitals reading's in an object.
 */
export function scrubDeep(node: unknown): void {
  if (node === null || typeof node !== "object") return;
  const bag = node as Record<string, unknown>;
  for (const [name, value] of Object.entries(bag)) {
    if (name === "$snapshot_data") scrubRecording(value);
    else if (typeof value === "string") {
      const scrubbed = URL_KEY.test(name) ? scrubUrl(value) : scrubText(value);
      // Written only when it changed: a recording carries the SDK's own settings.
      if (scrubbed !== value) bag[name] = scrubbed;
    } else scrubDeep(value);
    // A heatmap files its points under the page's address.
    const scrubbedName = scrubUrl(name);
    if (scrubbedName === name) continue;
    const moved = bag[name];
    const there = bag[scrubbedName];
    delete bag[name];
    bag[scrubbedName] = Array.isArray(there) && Array.isArray(moved) ? [...there, ...moved] : moved;
  }
}

/**
 * A recording's entries that note a page address, a request or a console line
 * (rrweb's Meta, Custom and Plugin). The page's own copy arrives compressed,
 * and rewriting compressed text would break the recording.
 */
function scrubRecording(entries: unknown): void {
  for (const entry of Array.isArray(entries) ? entries : [entries]) {
    if (entry && (entry.type === 4 || entry.type === 5 || entry.type === 6)) scrubDeep(entry.data);
  }
}

interface Capture {
  event: string;
  properties?: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

/**
 * PostHog's before_send: every address on the event, on the person
 * properties it sets, and on what a recording notes.
 */
export function scrubCapture<T extends Capture>(capture: T | null): T | null {
  if (!capture) return capture;
  scrubDeep(capture.properties);
  scrubDeep(capture.$set);
  scrubDeep(capture.$set_once);
  return capture;
}
