import { ImageResponse } from "next/og";
import { after, type NextRequest } from "next/server";
import type { ReactElement } from "react";
import { getTranslations } from "next-intl/server";
import { logFunnelEventServer } from "@/lib/analytics/funnel-events";
import { previewClient } from "@/lib/analytics/preview-client";
import { writesTelemetry } from "@/lib/analytics/telemetry-env";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTripDestination } from "@/lib/trips/destination";
import { tripCardTag } from "@/lib/seo/trip-card-cache";
import { computeTripDayState } from "@/lib/trip/live";
import { cardFonts } from "@/lib/og/fonts";
import { linkCardJpeg } from "@/lib/og/link-card-jpeg";
import {
  CARD_SIZES,
  cardBudget,
  cardFormat,
  cardLocale,
  cardCover,
  formatRange,
  renderBrandCard,
  renderTripCard,
  type CardDay,
  type CardFormat,
} from "@/lib/og/trip-card";
import { renderStorySlide, slideFormat, SLIDE_SIZE } from "@/lib/og/story-slides";
import { firstSunset } from "@/lib/story/sunset";
import { buildTripStory } from "@/lib/story/trip-story";
import { slideWords, type StoryTranslator } from "@/lib/story/words";
import { logReadError } from "@/lib/supabase/log-read-error";
import { isUuid } from "@/lib/utils/uuid";
import { shownCover } from "@/lib/images/curated-destinations";
import { pickCoverFromItinerary } from "@/lib/trips/cover";

/**
 * The trip card as an image: the link preview (1200x630, the default), a
 * square and a story (lib/og/trip-card.tsx draws them). A share link also has
 * its story's two pictures to post, `guess` and `place` (lib/og/story-slides.tsx).
 *
 * WHY THIS IS A ROUTE HANDLER AND NOT app/opengraph-image.tsx
 * ----------------------------------------------------------
 * The file convention is banned here, and lib/seo/og-image.ts says why: Next
 * merges metadata shallowly, so a page that declares its own `openGraph`
 * silently overrides the convention — and a previous attempt at
 * /opengraph-image and /twitter-image returned 404 in production even to
 * facebookexternalhit. Commit 565e9b2 recorded that and explicitly did not
 * diagnose it ("Reason for the 404 isn't worth debugging when a static file
 * works perfectly"), so the cause is still unknown.
 *
 * Rather than re-run that experiment, this lives under /api/, which
 * middleware.ts skips for i18n (shouldSkipIntl, `pathname.startsWith("/api/")`)
 * and which 39 other route groups already prove works in production. The page
 * references it as an explicit absolute URL, so nothing depends on convention
 * merging.
 *
 * WHY IT TAKES A KEY AND NOT TEXT
 * -------------------------------
 * Taking title/subtitle as query params would let anyone render arbitrary text
 * on a MonkeyTravel-branded card. The share token is the capability that
 * already grants public read of this trip, and the public slug names a trip
 * that is public by definition, so neither grants anything new, and the
 * numbers are read from the row rather than supplied by the caller — which
 * also means the card cannot drift from the page it advertises.
 */

export const runtime = "nodejs";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,120}$/i;

type TripRow = {
  id: string;
  title: string | null;
  trip_meta: unknown;
  start_date: string | null;
  end_date: string | null;
  cover_image_url: string | null;
  itinerary: unknown;
  budget: { total?: number; currency?: string } | null;
  is_hidden: boolean | null;
};

function asDays(itinerary: unknown): CardDay[] {
  if (!Array.isArray(itinerary)) return [];
  return itinerary
    .filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
    .map((d) => ({
      day_number: Number(d.day_number),
      date: typeof d.date === "string" ? d.date : null,
      title: typeof d.title === "string" ? d.title : null,
      theme: typeof d.theme === "string" ? d.theme : null,
      city: typeof d.city === "string" ? d.city : null,
      activities: (Array.isArray(d.activities) ? d.activities : [])
        .filter((a): a is Record<string, unknown> => !!a && typeof a === "object")
        .map((a) => ({
          name: typeof a.name === "string" ? a.name : null,
          coordinates: (a.coordinates ?? null) as CardDay["activities"][number]["coordinates"],
        })),
    }))
    .filter((d) => Number.isFinite(d.day_number));
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const format: CardFormat = cardFormat(url.searchParams.get("format"));
  const locale = cardLocale(url.searchParams.get("locale"));
  const logo = `${url.origin}/icon-512.png`;
  const fonts = await cardFonts();
  const respond = async (element: ReactElement, cacheControl: string, tag?: string): Promise<Response> => {
    const headers = { "Cache-Control": cacheControl, ...(tag ? { "Vercel-Cache-Tag": tag } : {}) };
    const draw = () =>
      new ImageResponse(element, { ...CARD_SIZES[format], ...(fonts.length > 0 ? { fonts } : {}), headers });
    // The square and story cards are files people save and post, so they stay PNG.
    if (format !== "og") return draw();
    try {
      const jpeg = await linkCardJpeg(await draw().arrayBuffer());
      return new Response(new Uint8Array(jpeg), { headers: { ...headers, "Content-Type": "image/jpeg" } });
    } catch (err) {
      console.warn("[og/trip] JPEG link card failed, sending PNG:", err instanceof Error ? err.message : err);
      return draw();
    }
  };
  // Short cache for the brand card: a key can start resolving later (a trip
  // un-deleted, a replica catching up), and a year-long cache of the generic
  // card would outlive the reason for it.
  const fallback = () => respond(renderBrandCard(format, logo), "public, max-age=300");

  const token = url.searchParams.get("token");
  const slug = url.searchParams.get("slug");
  const supabase = createAdminClient();
  // deleted_at is re-asserted because service_role bypasses RLS entirely —
  // without it this would render deleted trips.
  let query = supabase
    .from("trips")
    .select("id, title, trip_meta, start_date, end_date, cover_image_url, itinerary, budget, is_hidden")
    .is("deleted_at", null);
  if (token && isUuid(token)) query = query.eq("share_token", token);
  // A slug only names a published trip: the predicate /trip/[slug] uses.
  else if (slug && SLUG_RE.test(slug)) query = query.eq("public_slug", slug).eq("visibility", "public");
  else return fallback();

  const { data, error } = await query.single<TripRow>();
  if (error || !data) return fallback();
  if (!token && data.is_hidden === true) return fallback();

  // A row per drawn picture. The CDN keeps each URL for a day in each region,
  // so rows are cache misses, named by the client that asked (a chat app
  // unfurling a link, or the owner's browser making the image).
  const sessionId = request.cookies.get("mt_session_id")?.value ?? null;
  const logDrawn = (drawn: string) => {
    if (request.method !== "GET" || !writesTelemetry(sessionId)) return;
    const metadata = {
      format: drawn,
      locale,
      via: token && isUuid(token) ? "share_token" : "public_slug",
      client: previewClient(request.headers.get("user-agent")),
    };
    after(() => logFunnelEventServer({ event_type: "trip_card_rendered", trip_id: data.id, session_id: sessionId, metadata }));
  };
  const cached = {
    // Scrapers cache aggressively anyway; this keeps repeat unfurls off the
    // function. s-maxage is what Vercel's CDN reads; the tag lets a deleted,
    // unshared or unpublished trip drop its cards (lib/seo/trip-card-cache).
    "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
    "Vercel-Cache-Tag": tripCardTag(data.id),
  };

  // The story's pictures belong to the share link, which is what tells the story.
  const slide = slideFormat(url.searchParams.get("format"));
  if (slide && token && isUuid(token)) {
    const story = buildTripStory(data, locale, { sunset: firstSunset(data) });
    const t = (await getTranslations({ locale, namespace: "common.story" })) as unknown as StoryTranslator;
    logDrawn(story.guess ? slide : "place");
    return new ImageResponse(renderStorySlide(slide, story, slideWords(story, t, locale), logo), {
      ...SLIDE_SIZE,
      ...(fonts.length > 0 ? { fonts } : {}),
      headers: cached,
    });
  }

  const destination = getTripDestination({ title: data.title, trip_meta: data.trip_meta });
  const days = asDays(data.itinerary);
  const activityCount = days.reduce((sum, d) => sum + d.activities.length, 0);

  // What the page shows: the plan's stops added up, per person, in the plan's
  // own currency. The page converts into the viewer's currency with live
  // rates (useCurrency); there is no viewer at unfurl time.
  const budget = cardBudget(data.itinerary, data.budget?.currency, locale);

  // Nights is a date difference, not days - 1: SharedTripView's `nights` is
  // ceil((end - start) / 86400000), while days come from itinerary.length and
  // the two can disagree. This mirrors the page's formula.
  let nights: number | null = null;
  if (data.start_date && data.end_date) {
    const st = new Date(`${data.start_date}T00:00:00Z`).getTime();
    const en = new Date(`${data.end_date}T00:00:00Z`).getTime();
    if (!Number.isNaN(st) && !Number.isNaN(en) && en >= st) nights = Math.ceil((en - st) / 86_400_000);
  }

  // "N going" = active participants (the same count /shared shows). A HEAD
  // count query — no rows pulled — so it adds negligible cost to the unfurl.
  const { count } = logReadError("trip card: going count", await supabase
    .from("trip_participants")
    .select("*", { count: "exact", head: true })
    .eq("trip_id", data.id)
    .is("left_at", null));

  // Live state, in the trip's OWN timezone, so the card matches what a viewer
  // would see on Today. A trip without a stored zone reads as not-live.
  const meta = (data.trip_meta ?? null) as Record<string, unknown> | null;
  const tripTimeZone = typeof meta?.timezone === "string" ? meta.timezone : null;
  const dayState =
    data.start_date && data.end_date
      ? computeTripDayState({ startDate: data.start_date, endDate: data.end_date, timeZone: tripTimeZone })
      : null;
  let live: { dayNumber: number; totalDays: number; today: string | null } | null = null;
  if (dayState?.isLive && dayState.dayNumber) {
    const today = days.find((d) => d.day_number === dayState.dayNumber);
    const named = today?.activities.find((a) => a.name?.trim())?.name?.trim() ?? null;
    live = { dayNumber: dayState.dayNumber, totalDays: dayState.totalDays, today: named || today?.title?.trim() || null };
  }

  logDrawn(format);

  const stops = Array.isArray(data.itinerary) ? (data.itinerary as Parameters<typeof pickCoverFromItinerary>[0]) : null;
  const picture = cardCover(shownCover(data.cover_image_url, destination) ?? pickCoverFromItinerary(stops), url.origin);
  return respond(
    renderTripCard(
      {
        locale,
        destination,
        dates: formatRange(data.start_date, data.end_date, locale),
        days,
        cover: picture.cover,
        coverCredit: picture.credit,
        logo,
        goingCount: count ?? 0,
        activityCount,
        nights,
        budget,
        live,
      },
      format
    ),
    cached["Cache-Control"],
    cached["Vercel-Cache-Tag"]
  );
}
