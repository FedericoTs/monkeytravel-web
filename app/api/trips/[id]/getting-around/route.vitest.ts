// @vitest-environment node
import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { eqOf, fakeSupabase, type FakeQuery } from "@/tests/fake-supabase";

/**
 * The owner saves how they get around between stops, and only the owner: a collaborator or a stranger gets the same
 * answer as for a trip that doesn't exist. The choice joins what trip_meta already holds. The real route and auth
 * helpers run over a faked client.
 */

const OWNER = { id: "owner-1", email: "owner@mail.example.com" };
const STRANGER = { id: "person-1", email: "person@mail.example.com" };
const NO_ROW = { data: null, error: { code: "PGRST116", message: "no rows" } };

const s = vi.hoisted(() => ({
  signedIn: null as { id: string; email: string } | null,
  trip: {} as Record<string, unknown>,
  updateError: null as unknown,
}));

const db = fakeSupabase((q: FakeQuery) => {
  if (q.op === "update") return { data: null, error: s.updateError };
  return eqOf(q, "id") === s.trip.id && eqOf(q, "user_id") === s.trip.user_id ? { data: s.trip, error: null } : NO_ROW;
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ ...db.client, auth: { getUser: async () => ({ data: { user: s.signedIn }, error: null }) } }),
}));
vi.spyOn(console, "error").mockImplementation(() => {});

const { POST } = await import("./route");

const TRIP_ID = "trip-1";
const choose = (body: unknown, id = TRIP_ID) =>
  POST(
    new NextRequest(`https://monkeytravel.app/api/trips/${id}/getting-around`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    { params: Promise.resolve({ id }) }
  );
const updates = () => db.log.filter((q) => q.op === "update");

beforeEach(() => {
  db.log.length = 0;
  s.signedIn = OWNER;
  s.updateError = null;
  s.trip = { id: TRIP_ID, user_id: OWNER.id, trip_meta: { pace: "relaxed", travel_distances_hash: "h1" } };
});

describe("POST /api/trips/[id]/getting-around", () => {
  it("saves the owner's choice beside what trip_meta already holds, on the owner's own trip", async () => {
    const res = await choose({ getting_around: "car" });
    expect(res.status).toBe(200);
    const [update] = updates();
    expect((update.value as { trip_meta: unknown }).trip_meta).toEqual({ pace: "relaxed", travel_distances_hash: "h1", getting_around: "car" });
    expect(eqOf(update, "id")).toBe(TRIP_ID);
    expect(eqOf(update, "user_id")).toBe(OWNER.id);
  });

  it("takes public transport too", async () => {
    expect((await choose({ getting_around: "transit" })).status).toBe(200);
    expect((updates()[0].value as { trip_meta: { getting_around: string } }).trip_meta.getting_around).toBe("transit");
  });

  it("turns down anything but the two ways, and writes nothing", async () => {
    for (const body of [{ getting_around: "bike" }, { getting_around: null }, {}]) {
      expect((await choose(body)).status).toBe(400);
    }
    expect(updates()).toEqual([]);
  });

  it("answers a stranger as for a trip that doesn't exist, and someone signed out with a sign-in", async () => {
    s.signedIn = STRANGER;
    expect((await choose({ getting_around: "car" })).status).toBe(404);
    s.signedIn = null;
    expect((await choose({ getting_around: "car" })).status).toBe(401);
    expect(updates()).toEqual([]);
  });

  it("says so when the write fails", async () => {
    s.updateError = { code: "57014", message: "canceling statement due to statement timeout" };
    expect((await choose({ getting_around: "car" })).status).toBe(500);
  });
});
