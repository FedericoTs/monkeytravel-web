import { scrubUrl } from "./scrub-url";

/**
 * PostHog's feature-flag request is not an event, so before_send never sees
 * it, and it carries the visitor's first page as person properties
 * ($initial_current_url, $initial_pathname, $initial_referrer), read from what
 * the SDK stored on that first visit. A first page that was a shared trip or a
 * day link would send its key. The SDK sends the properties set for flags in
 * place of those it stored, so the same three go with the key replaced.
 */

/** What the SDK stores of the first visit: its referrer and its address. */
type FirstVisit = { r?: unknown; u?: unknown };

/** The first-page properties to send in their place, or null when none holds a key. */
export function firstPageForFlags(stored: unknown): Record<string, string> | null {
  if (!stored || typeof stored !== "object") return null;
  const { r, u } = stored as FirstVisit;
  const out: Record<string, string> = {};
  if (typeof u === "string" && scrubUrl(u) !== u) {
    out.$initial_current_url = scrubUrl(u);
    try {
      out.$initial_pathname = new URL(out.$initial_current_url).pathname;
    } catch {
      // Not a whole address: the SDK finds no path in it either.
    }
  }
  if (typeof r === "string" && scrubUrl(r) !== r) out.$initial_referrer = scrubUrl(r);
  return Object.keys(out).length > 0 ? out : null;
}

type FlagsSurface = {
  get_property: (name: string) => unknown;
  setPersonPropertiesForFlags: (properties: Record<string, string>, reloadFeatureFlags?: boolean) => void;
};

/**
 * Sets the first page's properties for flags with the key replaced, when the
 * stored first visit holds one. Called once the SDK has loaded and again after
 * each consent choice: the first visit is stored once the visitor agrees.
 */
export function keepKeysOutOfFlags(ph: FlagsSurface): void {
  const props = firstPageForFlags(ph.get_property("$initial_person_info"));
  if (props) ph.setPersonPropertiesForFlags(props, false);
}
