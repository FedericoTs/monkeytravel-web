/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The figure is the same for every visitor, so the CDN holds it for an hour. That is only safe while the handler
 * reads nothing from the request, which the last test checks.
 */
const CDN_CACHE = "public, s-maxage=3600, stale-while-revalidate=86400";

const rpc = vi.fn();
vi.mock("@/lib/supabase/anon", () => ({ createAnonClient: () => ({ rpc }) }));

const row = (plans_30d: number) => ({ plans: 3953, plans_30d, group_plans: 1345, solo_plans: 618, short_plans: 527, activities: 30751, median_plan_seconds: 15 });

/** A fresh copy of the route, so the figures aren't the test before's. */
async function answer() {
  vi.resetModules();
  const res = await (await import("./route")).GET();
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: row(1753), error: null });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://placeholder.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "placeholder");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/wizard/planning-stats", () => {
  it("is the plans made in the last 30 days, rounded down, as the planner pages show it", async () => {
    expect(await answer()).toEqual({ status: 200, cache: CDN_CACHE, body: { plannedLast30d: 1700 } });
    expect(rpc.mock.calls).toEqual([["get_public_stats"]]);
  });

  it("is null under the smallest figure worth showing", async () => {
    rpc.mockResolvedValue({ data: row(300), error: null });
    expect((await answer()).body).toEqual({ plannedLast30d: 300 });
    rpc.mockResolvedValue({ data: row(299), error: null });
    expect((await answer()).body).toEqual({ plannedLast30d: null });
  });

  it("a failed lookup hides the line, and is an answer like any other", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } });
    expect(await answer()).toEqual({ status: 200, cache: CDN_CACHE, body: { plannedLast30d: null } });
  });

  it("reads nothing from the request, so every visitor can share one response", async () => {
    expect((await import("./route")).GET.length).toBe(0);
    const src = readFileSync(path.join(__dirname, "route.ts"), "utf8");
    expect(src).not.toMatch(/next\/headers|cookies\(|headers\(\)|searchParams|nextUrl/);
  });
});
