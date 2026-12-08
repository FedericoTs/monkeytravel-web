/**
 * GET /api/go?p=…: a trip card's booking link (lib/booking/go.ts). Counts the
 * click as funnel_events `booking_link_opened` and forwards to the partner's
 * search, built here from the link's facts, so it can only send someone to a
 * listed partner. A link it can't read goes to the home page.
 */
import { NextResponse, type NextRequest } from "next/server";
import { goLinkFrom, partnerUrl, PARTNER_KIND, type GoLink } from "@/lib/booking/go";
import { logFunnelEventServer } from "@/lib/analytics/funnel-events";
import { isAnalyticsBot } from "@/lib/analytics/bot-detection";
import { writesTelemetry } from "@/lib/analytics/telemetry-env";

export const dynamic = "force-dynamic";

function forward(to: string | URL): NextResponse {
  const response = NextResponse.redirect(to, 302);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

/**
 * One row per click by a person, in production or from a tagged probe. Not a
 * crawler's; `navigate` is false for clients that send no fetch metadata, such
 * as link scanners.
 */
function countClick(request: NextRequest, link: GoLink): void {
  const sessionId = request.cookies.get("mt_session_id")?.value ?? null;
  if (!writesTelemetry(sessionId) || isAnalyticsBot(request.headers.get("user-agent"))) return;
  void logFunnelEventServer({
    event_type: "booking_link_opened",
    trip_id: link.tripId ?? null,
    session_id: sessionId,
    metadata: {
      partner: link.partner,
      kind: PARTNER_KIND[link.partner],
      place: link.place,
      ...(link.surface ? { surface: link.surface } : {}),
      ...(link.to ? { leg: "between", to: link.to } : link.from ? { leg: "home" } : {}),
      ...(link.airport ? { airport: link.airport } : {}),
      navigate: request.headers.get("sec-fetch-mode") === "navigate",
    },
  });
}

export async function GET(request: NextRequest) {
  const link = goLinkFrom(request.nextUrl.searchParams);
  if (!link) return forward(new URL("/", request.url));
  countClick(request, link);
  return forward(partnerUrl(link));
}
