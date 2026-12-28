import { isBudgetTier } from "@/types";
import { createClient } from "@/lib/supabase/server";
import { NextRequest } from "next/server";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { ilikeOrTerm } from "@/lib/api/postgrest-filter";
import { isExploreUgcEnabled } from "@/lib/explore/flag";
import { dedupeFeedRows, durationDaysOf } from "@/lib/explore/dedupe";
import { asBudgetTier } from "@/lib/explore/budget-tier";
import { logReadError } from "@/lib/supabase/log-read-error";
import { shownCover } from "@/lib/images/curated-destinations";
import { withStopCovers } from "@/lib/trips/stop-covers";

/**
 * How many ranked rows to pull before deduping and cutting the page.
 * The window is a bound, not a target. Deduping needs the ranked list, not
 * one DB page of it — a fork and its parent can land on different pages.
 */
const FEED_WINDOW = 400;

/**
 * How long the CDN keeps a feed. It's the same for everyone, and pages read it on
 * every visit and crawl. A destination's feed changes rarely; on the main feed a
 * newly shared trip should show up soon.
 */
const FEED_CDN_SECONDS = 300;
const DESTINATION_FEED_CDN_SECONDS = 3600;
const FEED_STALE_SECONDS = 86400;

/**
 * GET /api/explore/trips
 * Returns trending public trips with optional filters.
 *
 * The response includes author info, engagement counts (likes/saves/forks)
 * and the Editor's Picks flag. This GET is intentionally NOT gated by
 * EXPLORE_UGC_ENABLED: the /explore page (template/featured trips) is live
 * and indexed. Only the WRITE endpoints (like/save/fork/publish/report) are
 * env-flag-gated.
 */
export async function GET(request: NextRequest) {
  // The `/explore` page is live and indexed — it ran on the LEGACY
  // schema (no like/save/fork/is_hidden/etc.) before the UGC build, and
  // it must keep working until BOTH the migration is applied AND the
  // env flag is set. So we branch the query shape on the flag:
  //   - flag OFF  → legacy SELECT, no new columns referenced. Safe even
  //                 if the migration hasn't been applied yet.
  //   - flag ON   → full SELECT with engagement/author/editors-pick
  //                 columns. Requires migration 20260525_explore_ugc_feed.
  // Migration: supabase/migrations/20260525_explore_ugc_feed.sql
  const ugcOn = isExploreUgcEnabled();

  try {
    const { searchParams } = new URL(request.url);

    // Parse filters
    const destination = searchParams.get("destination");
    const durationMin = searchParams.get("duration_min");
    const durationMax = searchParams.get("duration_max");
    const budgetTier = searchParams.get("budget");
    const tags = searchParams.get("tags")?.split(",").filter(Boolean);
    // Filter on the trips.travel_style column rather than parsing trip_meta
    // JSONB. Whitelist to avoid an arbitrary string flowing into the WHERE.
    const travelStyleParam = searchParams.get("travel_style");
    const travelStyle: "backpacker" | null =
      travelStyleParam === "backpacker" ? "backpacker" : null;
    // parseInt of an arbitrary string is NaN, and query.range(NaN, NaN) is
    // undefined Supabase behaviour: clamp and default.
    const rawPage = parseInt(searchParams.get("page") || "1", 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const rawPerPage = parseInt(searchParams.get("per_page") || "12", 10);
    const perPage = Math.min(
      Number.isFinite(rawPerPage) && rawPerPage > 0 ? rawPerPage : 12,
      50
    );

    const supabase = await createClient();

    // Loose row shape: the new engagement/author/editors-pick fields
    // are optional because pre-migration they aren't in the SELECT.
    // Runtime fallbacks below (`|| 0`, `|| null`) handle missing values.
    type TripRow = {
      id: string;
      title: string;
      description: string | null;
      start_date: string;
      end_date: string;
      tags: string[] | null;
      cover_image_url: string | null;
      shared_at: string | null;
      public_slug: string;
      user_id: string | null;
      // Lineage — set on forks (POST /api/trips/[id]/fork). Feeds the dedupe.
      parent_trip_id?: string | null;
      trending_score: number | null;
      view_count: number | null;
      template_copy_count: number | null;
      trip_meta: unknown;
      like_count?: number;
      save_count?: number;
      fork_count?: number;
      author_display_name?: string | null;
      author_note?: string | null;
      is_editors_pick?: boolean;
      travel_style?: "classic" | "backpacker" | null;
      // Joined from users — the author's public handle for the /creator link.
      // PostgREST embeds the related row under the relationship name.
      users?: { username: string | null } | null;
    };

    // Build query — column set depends on the flag (see top of handler).
    // The two literal SELECTs are kept side-by-side so Supabase's TS
    // plugin can parse each independently; we pick the right one at
    // runtime and cast to TripRow to bridge the union.
    const base = supabase
      .from("trips")
      .select(
        // No `itinerary` or `budget` JSONB: the response uses neither, and
        // they are the heavy columns. public_slug and user_id link the card
        // to /trip/{slug} and the byline to /creator/{username}; user_id
        // feeds a batched, privacy-safe username lookup below (never email
        // or payment handles).
        ugcOn
          ? "id, parent_trip_id, title, description, start_date, end_date, tags, cover_image_url, shared_at, public_slug, user_id, trending_score, view_count, template_copy_count, trip_meta, like_count, save_count, fork_count, author_display_name, author_note, is_editors_pick, travel_style"
          : "id, parent_trip_id, title, description, start_date, end_date, tags, cover_image_url, shared_at, public_slug, user_id, trending_score, view_count, template_copy_count, trip_meta"
      )
      .eq("visibility", "public")
      // Cards link to the public page by slug. The share token opens the trip's
      // private group page, so the feed neither returns nor filters on it.
      .not("public_slug", "is", null)
      .not("submitted_to_trending_at", "is", null)
      .order("trending_score", { ascending: false })
      .order("shared_at", { ascending: false });

    // is_hidden column is only present post-migration. Apply the filter
    // only when the flag is on (post-migration). Pre-migration there's
    // nothing to hide anyway.
    let query = ugcOn ? base.eq("is_hidden", false) : base;

    // Apply filters
    if (destination) {
      // Matched on the city: "City, Country" destinations (the curated
      // /destinations pages) would put a comma, or()'s clause separator, in
      // the filter, and trips name the city anyway. ilikeOrTerm makes the term
      // safe inside or(); `->>` reads the destination as text for ilike.
      const city = ilikeOrTerm(destination.split(",")[0]);
      if (city) query = query.or(`title.ilike.%${city}%,trip_meta->>destination.ilike.%${city}%`);
    }

    if (durationMin) {
      // Filter by duration (end_date - start_date)
      // This requires raw SQL, so we'll filter post-fetch for simplicity
    }

    // budget_tier lives inside the trip_meta JSONB. Use ->> (text) NOT ->
    // (jsonb): the jsonb form casts the raw param to jsonb and 22P02-errors on
    // any non-JSON token (e.g. ?budget=budget → "Token budget is invalid"),
    // 500ing the whole feed. Whitelist the tier so junk params are ignored
    // rather than queried.
    if (isBudgetTier(budgetTier)) {
      query = query.eq("trip_meta->>budget_tier", budgetTier);
    }

    if (tags && tags.length > 0) {
      query = query.contains("tags", tags);
    }

    // Travel style filter — only meaningful post-Tier-1.1 migration when
    // the column exists. The migration is applied in prod so this is
    // always safe; the column defaults to 'classic' for every old row.
    if (travelStyle === "backpacker" && ugcOn) {
      query = query.eq("travel_style", "backpacker");
    }

    // Pagination happens AFTER the dedupe below, on the ranked window —
    // a DB-side range would cut before duplicates are known (Phase 1.4).
    const start = (page - 1) * perPage;
    query = query.limit(FEED_WINDOW);

    const { data: trips, error } = await query;

    if (error) {
      console.error("[Explore] Query error:", error);
      return errors.internal("Failed to fetch trips", "Explore");
    }

    // Resolve author usernames in one batched, privacy-safe lookup so the
    // TripCard byline can deep-link to /creator/{username}. Uses the admin
    // client with an explicit column allowlist (username ONLY) — the RLS
    // server client can't reliably read other users' rows, and we must never
    // widen this to email / payment handles. Best-effort: on any failure the
    // byline simply renders as plain text (username stays undefined).
    const usernameByUserId = new Map<string, string>();
    try {
      const userIds = Array.from(
        new Set(
          ((trips ?? []) as unknown as TripRow[])
            .map((tr) => tr.user_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      if (userIds.length > 0) {
        const { createAdminClient } = await import("@/lib/supabase/admin");
        const admin = createAdminClient();
        const { data: userRows } = logReadError("explore: author usernames", await admin
          .from("users")
          .select("id, username, privacy_settings")
          .in("id", userIds));
        for (const u of userRows ?? []) {
          const username = u.username as string | null;
          if (!username) continue;
          // Don't link to a private profile (it 404s) — leave username unset.
          const priv = (u.privacy_settings ?? {}) as Record<string, unknown>;
          if (String(priv.privateProfile ?? "") === "true") continue;
          usernameByUserId.set(u.id as string, username);
        }
      }
    } catch {
      // Non-fatal — byline degrades to plain text.
    }

    // Post-process trips to extract relevant info. Cast to the loose
    // TripRow because the SELECT shape depends on `ugcOn` at runtime —
    // Supabase's TS plugin can't infer a union across both branches.
    //
    // Dedupe first (lib/explore/dedupe.ts): one trip per lineage — the
    // original beats its fork — and one per (title, author, duration).
    const rankedRows = dedupeFeedRows((trips ?? []) as unknown as TripRow[]);
    const processedTrips = rankedRows.map((trip) => {
      const durationDays = durationDaysOf(trip);

      const meta = trip.trip_meta as Record<string, unknown> || {};

      const coverImage = shownCover(trip.cover_image_url, (meta.destination as string) || trip.title);

      return {
        id: trip.id,
        title: trip.title,
        description: trip.description,
        publicSlug: trip.public_slug,
        destination: meta.destination || trip.title,
        countryCode: meta.country_code as string || null,
        durationDays,
        coverImage,
        tags: trip.tags || [],
        // null when unknown: the card hides the pill rather than invent "$$".
        budgetTier: asBudgetTier(meta.budget_tier),
        trendingScore: trip.trending_score,
        viewCount: trip.view_count || 0,
        // copyCount kept for backward compat; forkCount is the new
        // primary signal for UGC.
        copyCount: trip.template_copy_count || 0,
        likeCount: trip.like_count || 0,
        saveCount: trip.save_count || 0,
        forkCount: trip.fork_count || 0,
        author: {
          displayName: trip.author_display_name || "Anonymous traveler",
          username: trip.user_id
            ? usernameByUserId.get(trip.user_id) ?? undefined
            : undefined,
        },
        authorNote: trip.author_note || null,
        isEditorsPick: !!trip.is_editors_pick,
        // Mirror the new column on the wire so TripCard can render the
        // "🎒 Backpacker" badge without re-fetching trip_meta.
        travelStyle: trip.travel_style ?? "classic",
        sharedAt: trip.shared_at,
      };
    });

    // Apply duration filter post-fetch if needed
    let filteredTrips = processedTrips;
    if (durationMin) {
      filteredTrips = filteredTrips.filter(t => t.durationDays >= parseInt(durationMin));
    }
    if (durationMax) {
      filteredTrips = filteredTrips.filter(t => t.durationDays <= parseInt(durationMax));
    }

    // Cut the page from the deduped, filtered, ranked list.
    const total = filteredTrips.length;
    const cdnSeconds = destination ? DESTINATION_FEED_CDN_SECONDS : FEED_CDN_SECONDS;
    return apiSuccess(
      {
        trips: await withStopCovers(filteredTrips.slice(start, start + perPage)),
        total,
        page,
        perPage,
        totalPages: Math.ceil(total / perPage),
      },
      { headers: { "Cache-Control": `public, s-maxage=${cdnSeconds}, stale-while-revalidate=${FEED_STALE_SECONDS}` } }
    );
  } catch (error) {
    console.error("[Explore] Unexpected error:", error);
    return errors.internal("Internal server error", "Explore");
  }
}
