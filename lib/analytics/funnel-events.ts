// lib/analytics/funnel-events.ts
//
// UX10X Master Plan Phase 0.3 — server-side writes into the funnel_events
// sink (the crew/share loop). Kept separate from wizard_step_events, which
// tracks the pre-generation wizard funnel; funnel_events tracks what happens
// to a trip AFTER it exists (share created/visited, votes, plan-own clicks).
//
// Every writer here swallows all errors — telemetry must never break the
// share/vote/render path it is attached to. Callers needn't await
// logFunnelEventServer: it keeps the function alive until its write is done.
//
// Writes use the service-role admin client, so they bypass RLS and do not
// depend on the anon INSERT policy (that policy is only for the client-fired
// events posted to app/api/funnel-event).

import { cookies } from "next/headers";
import { waitUntil } from "@vercel/functions";
import { createAdminClient } from "@/lib/supabase/admin";
import { logReadError } from "@/lib/supabase/log-read-error";
import { logWriteError } from "@/lib/supabase/log-write-error";

/** The event vocabulary, in step with the funnel_events CHECK (funnel-events.vitest.ts). */
export const FUNNEL_EVENT_TYPES = [
  "share_link_created",
  "share_link_visited",
  "vote_cast",
  "plan_own_clicked",
  // An anonymous trip taken over by a signup (app/api/trips/claim).
  // The claim RPC also stamps trip_meta.claimed_at, so the count survives
  // funnel_events retention; this row carries the user for cohort joins.
  "trip_claimed",
  // The trip card: drawn by /api/og/trip, and shared or downloaded by the owner.
  "trip_card_rendered",
  "trip_card_shared",
  // A reminder or digest email's link opened (lib/analytics/email-click.ts).
  "email_clicked",
  // A trip's story: a friend's guess played to its end, and the story watched to its last part.
  "story_guessed",
  "story_finished",
  "host_link_opened",
  "host_plan_started",
  "host_stats_opened",
  // A trip card's flight or stay search opened (app/api/go).
  "booking_link_opened",
] as const;

export type FunnelEventType = (typeof FUNNEL_EVENT_TYPES)[number];

export interface FunnelEventInput {
  event_type: FunnelEventType;
  trip_id?: string | null;
  session_id?: string | null;
  user_id?: string | null;
  anon_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Generic funnel_events insert (service-role). In waitUntil, so a caller that
 * doesn't await it still gets its row: a function can be frozen once its
 * response is sent, and an unfinished write with it.
 */
export function logFunnelEventServer(input: FunnelEventInput): Promise<void> {
  const write = (async () => {
    try {
      const supabase = createAdminClient();
      logWriteError("funnel-events", await supabase.from("funnel_events").insert({
        event_type: input.event_type,
        trip_id: input.trip_id ?? null,
        session_id: input.session_id ?? null,
        user_id: input.user_id ?? null,
        anon_id: input.anon_id ?? null,
        metadata: input.metadata ?? null,
      }));
    } catch {
      // never break the caller
    }
  })();
  waitUntil(write);
  return write;
}

// The crawler / link-unfurler pattern lives with the visit classifier
// (share-visit-classifier.ts); re-exported here for existing imports.
export { CRAWLER_UA_RE } from "./share-visit-classifier";

/**
 * Record a recipient visit to /shared/[token] — funnel_events.share_link_visited.
 * The CALLER decides whether the render is a visit (classifySharedVisit in
 * share-visit-classifier.ts: a document navigation, not a crawler, not the
 * owner, on a trip somebody shared) and calls this only for "counted";
 * the same verdict gates the PostHog twin so the two counters stay
 * comparable. Router fetches, the owner and fleets on the demo trips are not
 * visits; nor is a signed-out planner opening the link they made
 * (madeThisShareLink).
 *
 * `crewAsk` records how the link was framed (?vote=1 = the crew ask) as
 * metadata.crew_ask, so recipients per shared trip can be read by framing.
 * `day` is set when the link was a day the owner sent from the digest email.
 * `story` is set when the link opened as the trip's story (/shared/[token]/story).
 */
export async function logSharedTripVisit(
  tripId: string,
  opts: { crewAsk: boolean; day?: number | null; story?: boolean } = { crewAsk: false }
): Promise<void> {
  try {
    const c = await cookies();
    const sessionId = c.get("mt_session_id")?.value ?? null;
    await logFunnelEventServer({
      event_type: "share_link_visited",
      trip_id: tripId,
      session_id: sessionId,
      metadata: { crew_ask: opts.crewAsk, ...(opts.day ? { day: opts.day } : {}), ...(opts.story ? { story: true } : {}) },
    });
  } catch {
    // never break the render
  }
}

/**
 * Whether this browser made the trip's share link. A trip shared by a
 * signed-out planner has no owner to tell from its recipients, so the session
 * that made the link stands for one: the link's own row is read
 * (share_link_created carries the sharer's session). False when it can't be
 * told: no session cookie, or the read fails.
 */
export async function madeThisShareLink(tripId: string): Promise<boolean> {
  try {
    const sessionId = (await cookies()).get("mt_session_id")?.value;
    if (!sessionId) return false;
    const { data } = logReadError("share link's maker", await createAdminClient()
      .from("funnel_events")
      .select("id")
      .eq("trip_id", tripId)
      .eq("event_type", "share_link_created")
      .eq("session_id", sessionId)
      .limit(1));
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}
