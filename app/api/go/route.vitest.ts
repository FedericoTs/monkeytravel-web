/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { goHref, partnerUrl, type GoLink } from "@/lib/booking/go";

const logged = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/lib/analytics/funnel-events", () => ({
  logFunnelEventServer: async (input: Record<string, unknown>) => void logged.push(input),
}));

import { GET } from "./route";

const TRIP = "4f1c2b9e-8a7d-4c3b-9e2f-1a2b3c4d5e6f";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const STAY: GoLink = { partner: "booking", place: "Lisbon", start: "2026-12-20", end: "2026-12-27", party: { adults: 2, kids: ["7to12"] }, language: "it", surface: "trip", tripId: TRIP };

function open(href: string, { session = "s-1", ua = CHROME, navigate = true }: { session?: string | null; ua?: string; navigate?: boolean } = {}) {
  const headers: Record<string, string> = { "user-agent": ua };
  if (session) headers.cookie = `mt_session_id=${session}`;
  if (navigate) headers["sec-fetch-mode"] = "navigate";
  return GET(new NextRequest(`https://monkeytravel.app${href}`, { headers }));
}

beforeEach(() => {
  logged.length = 0;
  vi.stubEnv("VERCEL_ENV", "production");
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/go", () => {
  it("forwards a card's link to the partner's search, never kept or indexed", async () => {
    const res = await open(goHref(STAY));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(partnerUrl(STAY));
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("counts the click: the partner, what it books, the place and where the card was", async () => {
    await open(goHref(STAY));
    expect(logged).toEqual([
      {
        event_type: "booking_link_opened",
        trip_id: TRIP,
        session_id: "s-1",
        metadata: { partner: "booking", kind: "stay", place: "Lisbon", surface: "trip", navigate: true },
      },
    ]);
  });

  it("marks the flight home, and a click from a page that isn't a saved trip", async () => {
    await open(goHref({ partner: "google_flights", place: "Porto", from: true, start: "2026-12-27", surface: "plan" }), { navigate: false });
    expect(logged).toEqual([
      {
        event_type: "booking_link_opened",
        trip_id: null,
        session_id: "s-1",
        metadata: { partner: "google_flights", kind: "flight", place: "Porto", surface: "plan", leg: "home", navigate: false },
      },
    ]);
  });

  it("counts a search of one of the city's airports with its code", async () => {
    const pisa: GoLink = { partner: "google_flights", place: "Florence", airport: "PSA", start: "2027-01-10", end: "2027-01-15", surface: "shared", tripId: TRIP };
    const res = await open(goHref(pisa));
    expect(res.headers.get("location")).toBe(partnerUrl(pisa));
    await open(goHref({ partner: "google_flights", place: "Porto", from: true, airport: "OPO", start: "2027-01-15", surface: "trip" }));
    expect(logged.map((row) => row.metadata)).toEqual([
      { partner: "google_flights", kind: "flight", place: "Florence", surface: "shared", airport: "PSA", navigate: true },
      { partner: "google_flights", kind: "flight", place: "Porto", surface: "trip", leg: "home", airport: "OPO", navigate: true },
    ]);
  });

  it("counts a ride between two cities with where it goes", async () => {
    const ride: GoLink = { partner: "google_maps", place: "Lisbon", to: "Porto", start: "2026-12-23", surface: "trip", tripId: TRIP };
    const res = await open(goHref(ride));
    expect(res.headers.get("location")).toBe(partnerUrl(ride));
    expect(logged.map((row) => row.metadata)).toEqual([
      { partner: "google_maps", kind: "ride", place: "Lisbon", surface: "trip", leg: "between", to: "Porto", navigate: true },
    ]);
  });

  it("sends a link it can't read to the home page, uncounted", async () => {
    const res = await open("/api/go?p=elsewhere&place=Lisbon&start=2026-12-20");
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/");
    expect(new URL(res.headers.get("location") ?? "").host).toBe("monkeytravel.app");
    expect(logged).toEqual([]);
  });

  it("forwards a crawler too, without counting it", async () => {
    const res = await open(goHref(STAY), { ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
    expect(res.headers.get("location")).toBe(partnerUrl(STAY));
    expect(logged).toEqual([]);
  });

  it("counts outside production only a tagged probe's click", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await open(goHref(STAY));
    expect(logged).toEqual([]);
    await open(goHref(STAY), { session: "e2eprobe-techdebt-go" });
    expect(logged.map((row) => row.session_id)).toEqual(["e2eprobe-techdebt-go"]);
  });

  it("counts a click without a session in production, with no session on the row", async () => {
    await open(goHref(STAY), { session: null });
    expect(logged.map((row) => row.session_id)).toEqual([null]);
  });
});
