import { bareCoverImage, tripCardUrl } from "@/lib/seo/og-image";
import { cache } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { signedInUserId } from "@/lib/supabase/server";
import { formatDateRange } from "@/lib/datetime";
import type { ItineraryDay, TripMeta } from "@/types";
import SharedTripView from "../../shared/[token]/SharedTripView";
import { sharedViewTrip } from "../../shared/[token]/view-trip";
import { computeTripDayState } from "@/lib/trip/live";
import TripEngagementSection from "@/components/explore/TripEngagementSection";
import { getTripDestination } from "@/lib/trips/destination";
import { refreshTripItinerary } from "@/lib/places/refreshItineraryPhotos";
import { withCurrentClosingNotes } from "@/lib/ai/known-closings";
import {
  generateTripSchema,
  generateBreadcrumbSchema,
  generatePersonSchema,
  jsonLdScriptProps,
} from "@/lib/seo/structured-data";
import { isTripIndexable, publicTripAlternates } from "@/lib/seo/public-trip";
import { clipMetaDescription } from "@/lib/seo/meta-description";
import { tripLocale } from "@/lib/ai/language";
import { logReadError } from "@/lib/supabase/log-read-error";
import { SITE_URL } from "@/lib/seo/canonical";
import { shownCover } from "@/lib/images/curated-destinations";
import { pickCoverFromItinerary } from "@/lib/trips/cover";


/**
 * /trip/[slug] — the PUBLIC, INDEXABLE trip page.
 *
 * This is the Wanderlog-playbook surface: a stable, crawlable URL per
 * published community trip that earns organic search traffic. It reuses the
 * exact same renderer as /shared/[token] (SharedTripView) but differs in
 * four load-bearing ways:
 *
 *   1. Addressed by `trips.public_slug` (stable, human-readable) rather than
 *      `share_token` (a private capability token that must stay noindex).
 *   2. `robots.index = true` — this URL is MADE to be found. (/shared is
 *      noindex; its canonical points HERE to consolidate link equity.)
 *   3. Fetched via the admin client with an explicit column allowlist, and
 *      guarded by the published predicate — only genuinely public trips
 *      render; anything else 404s.
 *   4. Read-only: the share token never reaches the view, so a visitor
 *      cannot join the group, vote, act on Today or split its costs.
 *
 * Published predicate (must match everywhere):
 *   visibility='public' AND coalesce(is_hidden,false)=false
 *   AND deleted_at IS NULL AND public_slug IS NOT NULL
 */

// Rendered per request: engagement counts and photos change after the
// deploy, and a page regenerated later would no longer match the inline-script
// hashes the CSP pins at build time (scripts/csp-manifest.mjs).
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ locale: string; slug: string }>;
}

/** Public-safe author columns. NEVER widen this to email / payment handles. */
const AUTHOR_COLS = "username, display_name, avatar_url, bio, privacy_settings";

/**
 * Public-safe trip columns. NEVER add share_token: it is the private share
 * link's access to the group (joining, votes, Today, expenses), and anything
 * this page reads can end up in the HTML it sends to anyone.
 */
const TRIP_COLS =
  "id, user_id, title, description, status, start_date, end_date, tags, budget, itinerary, trip_meta, packing_list, cover_image_url, shared_at, visibility, is_hidden, public_slug, like_count, save_count, fork_count";

interface PublicAuthor {
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isPublic: boolean;
}

/**
 * Request-scoped cache for the trip lookup. `generateMetadata` and the page
 * render both need the same row; React's `cache()` memoizes by the slug
 * argument for the lifetime of a single request so we issue one query, not
 * two. Mirrors the /shared page's `getSharedTrip` pattern.
 */
const getPublicTrip = cache(async (slug: string) => {
  const supabase = createAdminClient();

  const { data: trip, error } = await supabase
    .from("trips")
    .select(TRIP_COLS)
    .eq("public_slug", slug)
    .eq("visibility", "public")
    .is("deleted_at", null)
    .maybeSingle();

  if (error) throw error;
  if (!trip) return null;

  // Enforce the rest of the published predicate in code (is_hidden may be
  // null on legacy rows; coalesce to false).
  if (trip.is_hidden === true) return null;
  if (!trip.public_slug) return null;

  return trip;
});

/**
 * The trip's author, by allowlisted columns only. Its own read, so the page
 * asks for it alongside the photos and the metadata never waits for it. A
 * missing or failed lookup must NOT 404 the trip: the page still renders,
 * just without the author byline + Person node.
 */
async function getPublicAuthor(userId: string | null): Promise<PublicAuthor | null> {
  if (!userId) return null;
  const { data: userRow } = logReadError("public trip: author", await createAdminClient()
    .from("users")
    .select(AUTHOR_COLS)
    .eq("id", userId)
    .maybeSingle());
  if (!userRow) return null;
  const priv = (userRow.privacy_settings ?? {}) as Record<string, unknown>;
  const isPrivate = String(priv.privateProfile ?? "") === "true";
  return {
    username: (userRow.username as string | null) ?? null,
    displayName: (userRow.display_name as string | null) ?? null,
    avatarUrl: (userRow.avatar_url as string | null) ?? null,
    isPublic: !isPrivate,
  };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "common.publicTrip" });

  const trip = await getPublicTrip(slug);
  if (!trip) {
    return {
      title: t("notFoundTitle"),
      robots: { index: false, follow: false },
    };
  }

  const destination = getTripDestination(trip);
  const rawItinerary = (trip.itinerary as ItineraryDay[]) || [];

  // Thin-content guard: pages with almost no itinerary content get
  // classified "Crawled — currently not indexed" and drag down site
  // quality. Below the threshold we still RENDER (a human with the link
  // sees it) but tell Google not to index. The sitemap applies the same rule.
  const indexable = isTripIndexable(rawItinerary);

  const { canonical, languages } = publicTripAlternates(slug, trip.trip_meta);

  // A default trip title ("<City> Trip") only repeats the destination, so the
  // day count is used instead; it also tells same-city trips apart.
  const days = rawItinerary.length;
  const city = destination.split(",")[0].trim().toLowerCase();
  const title =
    days > 0 && city && (!trip.title || trip.title.toLowerCase().includes(city))
      ? t("metaTitleDays", { destination, days })
      : t("metaTitle", { destination, title: trip.title });
  // The snippet says what the searcher gets: the trip's days by their themes, not the destination's blurb.
  const themes = rawItinerary.map((day) => (day.theme || day.title || "").trim()).filter(Boolean);
  const description = clipMetaDescription(
    themes.length > 0
      ? t("metaDescriptionDays", { destination, days, themes: themes.slice(0, 4).join("; ") })
      : trip.description || t("metaDescriptionFallback", { destination }),
  );
  // The generated card (app/api/og/trip), never the raw cover: the cover is
  // a landscape stock photo of another size, and a trip without one had no
  // og:image at all.
  const card = tripCardUrl({ slug }, { locale });

  return {
    title,
    description,
    robots: { index: indexable, follow: true },
    alternates: { canonical, languages },
    openGraph: {
      siteName: "MonkeyTravel",
      title,
      description,
      type: "article",
      url: canonical,
      images: [{ url: card, width: 1200, height: 630, alt: trip.title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [card],
    },
  };
}

export default async function PublicTripPage({ params }: PageProps) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "common.publicTrip" });

  const trip = await getPublicTrip(slug);
  if (!trip) {
    notFound();
  }

  // Read-time itinerary photo refresh (same as /shared) — replaces stale
  // baked-in activity image URLs with the canonical ones from places_v2, and
  // stand-ins with Wikimedia photos found since — the viewer lookup and the
  // author need only the trip, so they run together. getUser() is a local
  // no-op for anonymous visitors, the common case on this page.
  const rawItinerary = (trip.itinerary as ItineraryDay[]) || [];
  const [itinerary, viewerUserId, author] = await Promise.all([
    refreshTripItinerary(rawItinerary, getTripDestination(trip)),
    signedInUserId(),
    getPublicAuthor(trip.user_id as string | null),
  ]);

  const tripMeta = (trip.trip_meta as TripMeta) || {};

  const destination = getTripDestination(trip);

  // ---- Structured data ----------------------------------------------------
  const tripUrl = publicTripAlternates(slug, tripMeta).canonical;

  const tripSchema = generateTripSchema({
    name: trip.title,
    description: trip.description,
    url: tripUrl,
    startDate: trip.start_date,
    endDate: trip.end_date,
    destination,
    image: bareCoverImage(trip.cover_image_url as string | null) ?? undefined,
    datePublished: (trip.shared_at as string | null) ?? undefined,
    inLanguage: tripLocale(tripMeta) ?? "en",
    // Enriched: real per-day itinerary → nested ItemList of TouristAttraction.
    days: itinerary,
  });

  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: t("breadcrumbHome"), url: `${SITE_URL}` },
    { name: t("breadcrumbExplore"), url: `${SITE_URL}/explore` },
    { name: destination, url: tripUrl },
    { name: trip.title, url: tripUrl },
  ]);

  // Author Person node — only when the creator is public (not privateProfile)
  // and has a username to link to. Links the trip to its creator profile,
  // reinforcing the internal-link graph Google uses for authorship signals.
  const authorSchema =
    author && author.isPublic && author.username
      ? generatePersonSchema({
          name: author.displayName || t("anonymousTraveler"),
          url: `${SITE_URL}/creator/${author.username}`,
          ...(author.avatarUrl ? { image: author.avatarUrl } : {}),
        })
      : null;

  const isPublic = trip.visibility === "public" && !trip.is_hidden;

  // Live Trip Phase 2.4: an owner opening their own public trip sees "Who's
  // going", not the recipient bar.
  const isOwner = viewerUserId !== null && viewerUserId === trip.user_id;

  return (
    <>
      <script {...jsonLdScriptProps(tripSchema)} />
      <script {...jsonLdScriptProps(breadcrumbSchema)} />
      {authorSchema && <script {...jsonLdScriptProps(authorSchema)} />}

      <SharedTripView
        viewSource="public"
        isOwner={isOwner}
        liveState={computeTripDayState({
          startDate: trip.start_date,
          endDate: trip.end_date,
          timeZone: tripMeta.timezone ?? null,
        })}
        // The closures its dates meet, from the list as it is now, not as it was when the trip was saved.
        trip={sharedViewTrip(trip, withCurrentClosingNotes(itinerary, destination))}
        // No share token: anyone can open this page, so it renders read-only
        // and shares by its own URL.
        publicPage={{ url: tripUrl }}
        dateRange={formatDateRange(trip.start_date, trip.end_date, locale)}
        coverImageUrl={shownCover(trip.cover_image_url, getTripDestination(trip)) ?? pickCoverFromItinerary(itinerary)}
        engagementSlot={
          <TripEngagementSection
            tripId={trip.id}
            viewerId={viewerUserId}
            likeCount={trip.like_count ?? 0}
            saveCount={trip.save_count ?? 0}
            forkCount={trip.fork_count ?? 0}
            isPublic={isPublic}
          />
        }
      />
    </>
  );
}
