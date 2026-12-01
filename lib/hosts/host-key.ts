/**
 * A host's private key and the tag their guests' link carries. The key is made in the host's browser and travels
 * only in the host's own stats link; the guest link holds the tag, a fingerprint of the key that can't be worked
 * back into it. A guest's visit is counted by tag, never by who, so only the holder of the key can read the count.
 */

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** A key: 16 letters and digits. */
export const HOST_KEY = /^[a-z0-9]{16}$/;
/** A tag: 8 letters and digits. */
export const HOST_TAG = /^[a-z0-9]{8}$/;

const letters = (bytes: Uint8Array) => Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join("");

/** A new key from the browser's random numbers (a test passes its own). */
export function makeHostKey(random: (count: number) => Uint8Array = (count) => crypto.getRandomValues(new Uint8Array(count))): string {
  return letters(random(16));
}

/** The tag for a key: the first 8 bytes of its SHA-256 as letters and digits. The same in the browser and on the server. */
export async function hostTag(key: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return letters(digest.slice(0, 8));
}

/** The tag from a link's query, or null when it isn't one. */
export function readHostTag(value: unknown): string | null {
  const tag = Array.isArray(value) ? value[0] : value;
  return typeof tag === "string" && HOST_TAG.test(tag) ? tag : null;
}
