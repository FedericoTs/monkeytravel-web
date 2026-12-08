import { getDestinationBySlug } from "@/lib/destinations/data";
import { createClientWithViewer } from "@/lib/supabase/server";
import type { Locale } from "@/lib/destinations/types";
import NewTripWizard, { type PrefilledDestination, type PrefilledTripShape } from "./NewTripWizard";
import { MAX_TRIP_DAYS, MUST_DOS_MAX, MUST_DO_MAX_LENGTH } from "@/lib/trips/request-limits";
import { cleanStayName } from "@/lib/trips/stay";
import { cleanPin } from "@/lib/hosts/guest-link";
import { linkDates } from "@/lib/wizard/link-dates";

/**
 * Server-component shell for the /trips/new wizard.
 *
 * Why this exists (task #152 / #167):
 *   The wizard is a heavy `"use client"` interactive surface. Its only
 *   coupling to the curated destinations dataset (`lib/destinations/data.ts`,
 *   ~477 KB) was a one-line lookup in a mount effect to resolve the
 *   optional `?destination=<slug>` deeplink (e.g. coming from a
 *   /destinations/<slug> page or a blog CTA). Importing
 *   `getDestinationBySlug` from a client component dragged the entire
 *   destinations array into the /trips/new client chunk — ~150 KB gz on
 *   the highest-traffic conversion page.
 *
 * Fix:
 *   - This server component resolves the slug against the dataset
 *     server-side, then hands the client wizard a small JSON-serializable
 *     `prefilledDestination` payload (just name + coords).
 *   - The wizard itself no longer imports `lib/destinations/data`, so the
 *     dataset never reaches the browser.
 *   - `data.ts` is marked `import "server-only"` to keep that boundary
 *     enforced at build time.
 *
 * Metadata for this route still comes from the adjacent `layout.tsx`
 * (which is also server-rendered) — the wizard component can't export
 * `metadata` itself because it's a client component.
 */
type SearchParams = {
  destination?: string | string[];
  days?: string | string[];
  budget?: string | string[];
  vibes?: string | string[];
  must?: string | string[];
  month?: string | string[];
  stay?: string | string[];
  stayLat?: string | string[];
  stayLng?: string | string[];
  start?: string | string[];
  end?: string | string[];
};

/** First value of a possibly-repeated query param. */
function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** The 6 vibes step 2 actually renders. Legacy vibe values are not accepted. */
const PREFILLABLE_VIBES = new Set([
  "adventure",
  "cultural",
  "foodie",
  "romantic",
  "nature",
  "urban",
]);

/**
 * Trip shape carried in from a blog CTA (see lib/blog/trip-prefill.ts).
 *
 * Validated HERE rather than in the client wizard for the same reason the
 * destination slug is: a bad value should resolve to "no prefill", never to a
 * wizard holding a 400-day trip or a budget tier that isn't one of the three.
 * Anything unrecognized is dropped silently — the reader typed none of this,
 * so there is nothing to report to them.
 */
function parseTripShape(sp: SearchParams): PrefilledTripShape {
  const rawDays = one(sp.days);
  const parsedDays = rawDays ? Number.parseInt(rawDays, 10) : Number.NaN;
  const days =
    Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= MAX_TRIP_DAYS
      ? parsedDays
      : null;

  const rawBudget = one(sp.budget);
  const budget =
    rawBudget === "budget" || rawBudget === "balanced" || rawBudget === "premium"
      ? rawBudget
      : null;

  const vibes = (one(sp.vibes) ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter((v) => PREFILLABLE_VIBES.has(v))
    .slice(0, 3);

  // The month a link plans for ("?month=3", from a month's guide): 1-12.
  const rawMonth = one(sp.month);
  const parsedMonth = rawMonth && /^\d{1,2}$/.test(rawMonth) ? Number(rawMonth) : Number.NaN;
  const month = parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : null;

  const mustDos = [sp.must ?? []]
    .flat()
    .map((name) => name.trim().slice(0, MUST_DO_MAX_LENGTH))
    .filter(Boolean)
    .slice(0, MUST_DOS_MAX);

  // Where they're staying, when the link says so: a host's link for their guests carries it.
  const stay = cleanStayName(one(sp.stay)) || null;
  // And where it is, when the host found it on the map: then it is a placed stay, as one picked from the suggestions.
  const stayAt = stay ? (cleanPin(one(sp.stayLat), one(sp.stayLng)) ?? null) : null;

  // The days an event's guide links for ("?start=YYYY-MM-DD&end=YYYY-MM-DD"), as a trip the planner would take.
  const dates = linkDates(one(sp.start), one(sp.end));

  return { days, budget, vibes, mustDos, month, stay, stayAt, dates };
}

/**
 * Signed in and already has trips: step 1 opens with the "welcome back"
 * banner. Known here, the banner is in the first paint instead of pushing the
 * form down once the client has asked. Anonymous visitors pay no round trip,
 * and the count runs while the auth server confirms who is asking.
 */
async function ownTrips(): Promise<{ userId: string | null; hasTrips: boolean }> {
  const notCounted = { userId: null, hasTrips: false };
  try {
    const { supabase, claimedId, verified } = await createClientWithViewer();
    if (!claimedId) return notCounted;
    const [user, { count, error }] = await Promise.all([
      verified,
      supabase.from("trips").select("id", { count: "exact", head: true }).eq("user_id", claimedId),
    ]);
    if (user?.id !== claimedId || error || count === null) return notCounted;
    return { userId: user.id, hasTrips: count > 0 };
  } catch {
    return notCounted;
  }
}

export default async function NewTripPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ locale }, sp, trips] = await Promise.all([params, searchParams, ownTrips()]);

  let prefilledDestination: PrefilledDestination | null = null;
  const rawSlug = Array.isArray(sp.destination) ? sp.destination[0] : sp.destination;
  if (rawSlug) {
    const known = getDestinationBySlug(rawSlug.toLowerCase());
    if (known) {
      // Any other locale that reaches this route gets the English name rather
      // than indexing with `undefined`.
      const safeLocale: Locale =
        locale === "es" || locale === "it" || locale === "pt" || locale === "en"
          ? (locale as Locale)
          : "en";
      prefilledDestination = {
        name: known.name[safeLocale],
        latitude: known.coordinates.lat,
        longitude: known.coordinates.lng,
      };
    }
  }

  const tripShape = parseTripShape(sp);

  return (
    <NewTripWizard
      prefilledDestination={prefilledDestination}
      prefilledTripShape={tripShape}
      returningUser={trips.hasTrips}
      returningUserCheckedFor={trips.userId}
      // A link that plans for a month (a month's guide) or an event's days gets the picks in season then.
      seasonMonth={tripShape.month ?? (tripShape.dates ? Number(tripShape.dates.start.slice(5, 7)) : new Date().getMonth() + 1)}
    />
  );
}
