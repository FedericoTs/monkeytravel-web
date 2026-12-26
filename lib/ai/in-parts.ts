/**
 * A question that asks for three places for each item it lists (lib/ai/repeated-sights.ts, lib/ai/long-gaps.ts,
 * lib/ai/repeated-meals.ts) is asked about a few items at a time, all at once: the answer for many runs past the
 * length an answer may have, and an answer cut off there can't be read at all, so none of its items would change.
 * Each part numbers its items from one, as a question about them alone would; numberedAsOne puts the parts' answers
 * back in the whole list's numbers.
 * Each part is asked ASKS times: the answers vary, and an item no place in one answer can go in takes another's.
 */

/** At most this many items in one question. */
export const PART = 4;

/** How many times each part is asked, all at once (lib/ai/dinners.ts asks its question twice the same way). */
export const ASKS = 2;

/** The items in order, in parts of at most PART. */
export function inParts<T>(items: T[]): T[][] {
  const parts: T[][] = [];
  for (let start = 0; start < items.length; start += PART) parts.push(items.slice(start, start + PART));
  return parts;
}

/**
 * The parts' answers as one list, each entry numbered as its item is in the whole list: the n-th item of part p is
 * item p * PART + n. An entry not numbered as one of its own part's items is left out, so it can't land on another's.
 */
export function numberedAsOne<E extends { n?: unknown }>(parts: unknown[][], answers: Array<E[] | undefined>): E[] {
  return answers.flatMap((entries, p) =>
    (Array.isArray(entries) ? entries : []).flatMap((entry) => {
      const n = entry?.n;
      const own = typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= (parts[p]?.length ?? 0);
      return own ? [{ ...entry, n: p * PART + n }] : [];
    })
  );
}
