/**
 * What a host's private stats page shows: how many guests opened their link and how many started a plan from it,
 * over the last 30 days, counted by the link's tag (lib/hosts/host-key.ts). A guest is a browser session, so the same
 * guest opening the link twice counts once; our own test sessions don't count.
 */
import { createAdminClient } from "@/lib/supabase/admin";

/** The days the page counts. */
export const STATS_DAYS = 30;

export interface HostCounts {
  opened: number;
  started: number;
}

type Row = { event_type: string; session_id: string | null };

/** The counts from the rows: distinct guests per event, a row with no session counted on its own, probes left out. */
export function countGuests(rows: Row[]): HostCounts {
  const guests = (event: string) =>
    new Set(
      rows
        .map((row, i) => ({ ...row, id: row.session_id ?? `no-session-${i}` }))
        .filter((row) => row.event_type === event && !row.id.startsWith("e2eprobe"))
        .map((row) => row.id)
    ).size;
  return { opened: guests("host_link_opened"), started: guests("host_plan_started") };
}

/** The counts for a tag, or null when they can't be read just now. */
export async function hostCounts(tag: string, now: number = Date.now()): Promise<HostCounts | null> {
  try {
    const since = new Date(now - STATS_DAYS * 86_400_000).toISOString();
    const { data, error } = await createAdminClient()
      .from("funnel_events")
      .select("event_type, session_id")
      .in("event_type", ["host_link_opened", "host_plan_started"])
      .eq("metadata->>host", tag)
      .gte("created_at", since)
      .limit(10000);
    if (error || !data) return null;
    return countGuests(data as Row[]);
  } catch {
    return null;
  }
}
