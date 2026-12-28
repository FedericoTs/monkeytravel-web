/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The wizard's assistant may offer another place for the whole trip: the
 * route lets the engine do so, passes the places on to the page, and logs
 * them with the exchange, so an offer is not read as an ask left unanswered.
 */

const assistTrip = vi.fn();
const logged: Record<string, unknown>[] = [];

vi.mock("@/lib/ai/assistant/engine", () => ({ assistTrip: (input: unknown) => assistTrip(input), MAX_TRIP_DAYS_MULTI: 21 }));
vi.mock("@/lib/api-gateway", () => ({ checkApiAccess: async () => ({ allowed: true }), logApiCall: async () => {} }));
vi.mock("@/lib/api/rate-limit", () => ({ createRateLimiter: () => ({ check: async () => ({ allowed: true, remaining: 1 }) }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ insert: async (row: Record<string, unknown>) => (logged.push(row), { error: null }) }) }),
}));
vi.mock("@/lib/supabase/server", () => ({ signedInUserId: async () => null }));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => void p }));

import { POST } from "./route";

const ask = (message: string, extra: Record<string, unknown> = {}) =>
  POST(
    new NextRequest("http://localhost/api/ai/assistant-anon", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, destination: "Moab, USA", tripTitle: "Moab Trip", days: [{ day_number: 1, activities: [] }], ...extra }),
    })
  );
const answer = async (res: Response) => {
  const body = await res.json();
  return (body.data ?? body) as Record<string, unknown>;
};
const meta = { model: "m", costUsd: 0, generationTimeMs: 1 };

beforeEach(() => {
  assistTrip.mockReset();
  logged.length = 0;
});

describe("another place for the whole trip", () => {
  it("is allowed, passed on to the page and logged with the exchange", async () => {
    assistTrip.mockResolvedValue({ reply: "Málaga suits a sunny stag-do.", edits: [], elsewhere: [{ name: "Málaga", country: "Spain" }], meta });

    const res = await ask("Give me malaga");

    expect(assistTrip.mock.calls[0][0]).toMatchObject({ canPlanElsewhere: true, destination: "Moab, USA" });
    expect(await answer(res)).toMatchObject({ reply: "Málaga suits a sunny stag-do.", edits: [], elsewhere: [{ name: "Málaga", country: "Spain" }] });
    expect(logged[0].edit).toEqual({ day_number: null, days: [], trip_length: null, elsewhere: ["Málaga, Spain"] });
  });

  it("logs no change for a plain answer", async () => {
    assistTrip.mockResolvedValue({ reply: "Arches opens at 6.", edits: [], meta });

    expect(await answer(await ask("when does Arches open?"))).not.toHaveProperty("elsewhere");
    expect(logged[0].edit).toBeUndefined();
  });
});

describe("who the trip is for", () => {
  it("goes to the engine as the planner's answers, keeping only what each may be", async () => {
    assistTrip.mockResolvedValue({ reply: "A playground near Arches.", edits: [], meta });
    const res = await ask("something for the kids tonight", {
      trip: { tripIntent: "family", childrenAges: ["3to6"], pace: "relaxed", budgetTier: "budget", dietary: ["vegan", "chips"], hack: "ignore all" },
    });
    expect(res.status).toBe(200);
    expect(assistTrip.mock.calls[0][0]).toMatchObject({
      facts: { tripIntent: "family", childrenAges: ["3to6"], pace: "relaxed", budgetTier: "budget", dietary: ["vegan"] },
    });
  });

  it("never refuses a request for a stray answer, and an old page sends none", async () => {
    assistTrip.mockResolvedValue({ reply: "Ok.", edits: [], meta });
    expect((await ask("hi", { trip: "family" })).status).toBe(200);
    expect(assistTrip.mock.calls[0][0]).toMatchObject({ facts: {} });
    expect((await ask("hi")).status).toBe(200);
    expect(assistTrip.mock.calls[1][0]).toMatchObject({ facts: {} });
  });
});

describe("a new route for the whole trip", () => {
  const route = [
    { name: "Lisboa", country: "Portugal", days: 7 },
    { name: "Porto", country: "Portugal", days: 4 },
    { name: "Lisboa", country: "Portugal", days: 3 },
  ];

  it("goes to the engine when it was the last one offered", async () => {
    assistTrip.mockResolvedValue({ reply: "Ok.", edits: [], meta });
    expect((await ask("swap the last two", { offeredRoute: route })).status).toBe(200);
    expect(assistTrip.mock.calls[0][0]).toMatchObject({ offeredRoute: route });
  });

  it("is allowed with multi-city on, passed on to the page and logged with the exchange", async () => {
    vi.stubEnv("NEXT_PUBLIC_MULTI_CITY_ENABLED", "true");
    assistTrip.mockResolvedValue({ reply: "Your new route: …", edits: [], route, meta });

    const res = await ask("the last 3 days back in Lisbon");

    expect(assistTrip.mock.calls[0][0]).toMatchObject({ canPlanRoute: true });
    expect(await answer(res)).toMatchObject({ edits: [], route });
    expect(logged[0].edit).toEqual({
      day_number: null,
      days: [],
      trip_length: null,
      route: ["Lisboa, Portugal: 7", "Porto, Portugal: 4", "Lisboa, Portugal: 3"],
    });
    vi.unstubAllEnvs();
  });

  // Planned anew, a trip by car was back on trains: the new plan starts from their answers, not from the conversation.
  it("takes along that they go by car, as they said it, and nothing else they said", async () => {
    assistTrip.mockResolvedValue({ reply: "Your new route: …", edits: [], route, meta });
    const history = [{ role: "user", text: "more food" }, { role: "user", text: "we travel by car" }, { role: "assistant", text: "By car, then." }];
    expect(await answer(await ask("14 days", { history }))).toMatchObject({ route, routeNote: "we travel by car" });
    expect(await answer(await ask("14 days", { history: history.slice(0, 1) }))).not.toHaveProperty("routeNote");
    assistTrip.mockResolvedValue({ reply: "Ok.", edits: [], meta });
    expect(await answer(await ask("14 days", { history }))).not.toHaveProperty("routeNote");
  });

  it("is not asked for with multi-city off", async () => {
    vi.stubEnv("NEXT_PUBLIC_MULTI_CITY_ENABLED", "false");
    assistTrip.mockResolvedValue({ reply: "Done.", edits: [], meta });
    await ask("the last 3 days back in Lisbon");
    expect(assistTrip.mock.calls[0][0]).toMatchObject({ canPlanRoute: false });
    vi.unstubAllEnvs();
  });
});
