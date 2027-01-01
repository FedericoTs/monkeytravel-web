/**
 * GET /api/wizard/planning-stats: how many trips were planned in the last 30 days, for the line on the planner's
 * first step. The same figure as the planner pages' "Planned in the last 30 days" (lib/stats/public-stats.ts): only
 * visits that reached a plan count, automation left out. An aggregate, rounded down, and null when it is too small to
 * show or can't be read: the line is then hidden.
 */
import { apiSuccess } from "@/lib/api/response-wrapper";
import { honestFloor, MIN } from "@/lib/stats/live-stats";
import { getPublicStats } from "@/lib/stats/public-stats";

// Shared by every visitor at the CDN. Reading cookies, headers or the query
// here would hand one visitor's response to everyone: drop this header first.
const CDN_CACHE = { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" };

export async function GET() {
  const plans = (await getPublicStats())?.plans30d ?? 0;
  return apiSuccess({ plannedLast30d: plans >= MIN.recent ? honestFloor(plans) : null }, { headers: CDN_CACHE });
}
