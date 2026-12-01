import { beforeEach, describe, expect, it, vi } from "vitest";

/** A host's counts: guests, not page loads; our own tests left out; read by the link's tag over 30 days. */

const calls: Array<[string, unknown[]]> = [];
let answer: { data: unknown; error: unknown } = { data: [], error: null };
const chain = new Proxy(
  {},
  {
    get(_target, name: string) {
      if (name === "then") return (resolve: (value: unknown) => void) => resolve(answer);
      return (...args: unknown[]) => {
        calls.push([name, args]);
        return chain;
      };
    },
  }
);
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => chain }));

const { STATS_DAYS, countGuests, hostCounts } = await import("./host-stats");

beforeEach(() => {
  calls.length = 0;
  answer = { data: [], error: null };
});

describe("countGuests", () => {
  it("counts each guest once per event, a row with no session on its own, and never a probe", () => {
    const rows = [
      { event_type: "host_link_opened", session_id: "s1" },
      { event_type: "host_link_opened", session_id: "s1" },
      { event_type: "host_link_opened", session_id: "s2" },
      { event_type: "host_link_opened", session_id: null },
      { event_type: "host_link_opened", session_id: null },
      { event_type: "host_link_opened", session_id: "e2eprobe-techdebt-live-hosts-1" },
      { event_type: "host_plan_started", session_id: "s1" },
      { event_type: "host_plan_started", session_id: "s1" },
    ];
    expect(countGuests(rows)).toEqual({ opened: 4, started: 1 });
  });

  it("is nothing for no rows", () => {
    expect(countGuests([])).toEqual({ opened: 0, started: 0 });
  });
});

describe("hostCounts", () => {
  it("reads the two guest events for the tag over the last 30 days", async () => {
    answer = { data: [{ event_type: "host_link_opened", session_id: "s1" }, { event_type: "host_plan_started", session_id: "s1" }], error: null };
    const now = Date.parse("2026-12-31T12:00:00Z");
    expect(await hostCounts("a1b2c3d4", now)).toEqual({ opened: 1, started: 1 });
    expect(STATS_DAYS).toBe(30);
    expect(calls).toEqual([
      ["from", ["funnel_events"]],
      ["select", ["event_type, session_id"]],
      ["in", ["event_type", ["host_link_opened", "host_plan_started"]]],
      ["eq", ["metadata->>host", "a1b2c3d4"]],
      ["gte", ["created_at", "2026-12-01T12:00:00.000Z"]],
      ["limit", [10000]],
    ]);
  });

  it("says it can't read the counts rather than showing zero", async () => {
    answer = { data: null, error: { message: "timeout" } };
    expect(await hostCounts("a1b2c3d4")).toBeNull();
  });
});
