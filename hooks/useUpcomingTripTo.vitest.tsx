/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const calls: Array<[string, ...unknown[]]> = [];
let answer: { data: unknown; error: unknown } = { data: [], error: null };
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "is", "neq", "gt", "order", "limit"]) {
      builder[method] = (...args: unknown[]) => {
        calls.push([method, ...args]);
        return method === "limit" ? Promise.resolve(answer) : builder;
      };
    }
    return { from: (table: string) => (calls.push(["from", table]), builder) };
  },
}));
vi.mock("@/lib/utils/date-local", () => ({ localTodayISO: () => "2027-01-10" }));

const { useUpcomingTripTo } = await import("./useUpcomingTripTo");

const trip = (id: string, destination: string) => ({ id, title: `${id} Trip`, start_date: "2027-07-17", end_date: "2027-07-25", trip_meta: { destination } });
const reads = () => calls.filter(([method]) => method === "from").length;
const render = (userId: string | null, destination: string) =>
  renderHook((p: { userId: string | null; destination: string }) => useUpcomingTripTo(p.userId, p.destination), { initialProps: { userId, destination } });

beforeEach(() => {
  calls.length = 0;
  answer = { data: [trip("kyoto", "Kyoto, Japan"), trip("rome-late", "Rome, Italy"), trip("rome-early", "Rome")], error: null };
});

describe("useUpcomingTripTo", () => {
  it("finds the last trip they saved to the same place", async () => {
    const hook = render("me", "Rome, Italy");
    await waitFor(() => expect(hook.result.current?.id).toBe("rome-late"));
    expect(calls).toEqual(
      expect.arrayContaining([
        ["from", "trips"],
        ["eq", "user_id", "me"],
        ["is", "deleted_at", null],
        ["neq", "status", "cancelled"],
        ["gt", "start_date", "2027-01-10"],
        ["order", "created_at", { ascending: false }],
      ])
    );
  });

  it("reads their trips once, whatever place they turn to", async () => {
    const hook = render("me", "Rome");
    await waitFor(() => expect(hook.result.current?.id).toBe("rome-late"));
    hook.rerender({ userId: "me", destination: "Kyoto" });
    expect(hook.result.current?.id).toBe("kyoto");
    hook.rerender({ userId: "me", destination: "Lisbon" });
    expect(hook.result.current).toBeNull();
    hook.rerender({ userId: "me", destination: "" });
    expect(hook.result.current).toBeNull();
    expect(reads()).toBe(1);
  });

  it("reads nothing signed out, or before a place is named", () => {
    expect(render(null, "Rome").result.current).toBeNull();
    expect(render("me", " ").result.current).toBeNull();
    expect(reads()).toBe(0);
  });

  it("drops one account's trips when another signs in", async () => {
    const hook = render("me", "Rome");
    await waitFor(() => expect(hook.result.current?.id).toBe("rome-late"));
    answer = { data: [], error: null };
    hook.rerender({ userId: "someone-else", destination: "Rome" });
    expect(hook.result.current).toBeNull();
    await waitFor(() => expect(reads()).toBe(2));
    hook.rerender({ userId: null, destination: "Rome" });
    expect(hook.result.current).toBeNull();
  });

  it("is no trip when the read fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = { data: null, error: { message: "timeout" } };
    const hook = render("me", "Rome");
    await waitFor(() => expect(logged).toHaveBeenCalledWith("[upcoming trips] read failed:", "timeout"));
    expect(hook.result.current).toBeNull();
    logged.mockRestore();
  });
});
