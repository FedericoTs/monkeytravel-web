/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * When the engine's first answer broke one of its rules and got one more try,
 * the log row says which rule and which answer stood, so the daily report can
 * count them. Kept even when the turn changed nothing.
 */

const assistTrip = vi.fn();
const rows: Record<string, unknown>[] = [];

vi.mock("@/lib/ai/assistant/engine", () => ({ assistTrip: (input: unknown) => assistTrip(input), MAX_TRIP_DAYS_MULTI: 21 }));
vi.mock("@/lib/api-gateway", () => ({ checkApiAccess: async () => ({ allowed: true }), logApiCall: async () => {} }));
vi.mock("@/lib/api/rate-limit", () => ({ createRateLimiter: () => ({ check: async () => ({ allowed: true, remaining: 1 }) }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        rows.push(row);
        return { error: null };
      },
    }),
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ signedInUserId: async () => null }));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => void p }));

import { POST } from "./route";

const ask = () =>
  POST(
    new NextRequest("http://localhost/api/ai/assistant-anon", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: "add a gelato stop on day 1",
        destination: "Rome, Italy",
        tripTitle: "Rome",
        days: [{ day_number: 1, activities: [] }],
      }),
    })
  );

const meta = { model: "m", costUsd: 0, generationTimeMs: 1 };

beforeEach(() => {
  assistTrip.mockReset();
  rows.length = 0;
});

describe("the log row of a corrected answer", () => {
  it("says which rule and which answer stood", async () => {
    assistTrip.mockResolvedValue({
      reply: "Done.",
      edits: [{ day_number: 1, summary: "", activities: [{ name: "Gelato at Giolitti" }] }],
      corrected: { rule: "named_day", answer: "second" },
      meta,
    });
    expect((await ask()).status).toBe(200);
    expect(rows[0]?.edit).toMatchObject({ days: [1], corrected: { rule: "named_day", answer: "second" } });
  });

  it("is written when the turn changed nothing", async () => {
    assistTrip.mockResolvedValue({ reply: "I couldn't fit it.", edits: [], corrected: { rule: "named_day", answer: "first" }, meta });
    await ask();
    expect(rows[0]?.edit).toMatchObject({ days: [], corrected: { rule: "named_day", answer: "first" } });
  });

  it("has none on an answer the engine didn't correct", async () => {
    assistTrip.mockResolvedValue({ reply: "Done.", edits: [{ day_number: 1, summary: "", activities: [{ name: "Gelato at Giolitti" }] }], meta });
    await ask();
    expect(rows[0]?.edit).not.toHaveProperty("corrected");
    expect(rows[0]?.edit).not.toHaveProperty("meal_repeats");
    expect(rows[0]?.edit).not.toHaveProperty("longer_dinners");
    expect(rows[0]?.edit).not.toHaveProperty("meals_kept");
    expect(rows[0]?.edit).not.toHaveProperty("sun_stops");
    expect(rows[0]?.edit).not.toHaveProperty("visit_hours");
    expect(rows[0]?.edit).not.toHaveProperty("day_trips");
  });

  it("counts the changed days out of town missing a ride there or back, and how many got it", async () => {
    assistTrip.mockResolvedValue({
      reply: "Done.",
      tripLength: 7,
      edits: [{ day_number: 6, summary: "", activities: [{ name: "Train to Évora" }, { name: "Chapel of Bones" }, { name: "Train to Lisbon" }] }],
      dayTrips: { found: 1, added: 1 },
      meta,
    });
    await ask();
    expect(rows[0]?.edit).toMatchObject({ days: [6], day_trips: { found: 1, added: 1 } });
  });

  it("counts the restaurants the change put on two days, and how many got another", async () => {
    assistTrip.mockResolvedValue({
      reply: "Done.",
      edits: [{ day_number: 3, summary: "", activities: [{ name: "Taberna da Rua das Flores" }] }],
      mealRepeats: { found: 1, replaced: 1 },
      meta,
    });
    await ask();
    expect(rows[0]?.edit).toMatchObject({ days: [3], meal_repeats: { found: 1, replaced: 1 } });
  });

  it("counts a longer trip's days with no dinner asked about, and how many got one", async () => {
    assistTrip.mockResolvedValue({
      reply: "Done.",
      tripLength: 6,
      edits: [{ day_number: 5, summary: "", activities: [{ name: "Pena Palace" }, { name: "Tascantiga" }] }],
      longerDinners: { asked: 2, added: 1 },
      mealsKept: { dropped: 3, back: 2 },
      meta,
    });
    await ask();
    expect(rows[0]?.edit).toMatchObject({ days: [5], longer_dinners: { asked: 2, added: 1 }, meals_kept: { dropped: 3, back: 2 } });
  });

  it("counts the stops for the sunset on the changed days, and what became of them", async () => {
    assistTrip.mockResolvedValue({
      reply: "Done.",
      edits: [{ day_number: 2, summary: "", activities: [{ name: "Terrazza del Pincio" }] }],
      sunStops: { found: 2, onTime: 1, moved: 1, left: { closesFirst: 0, noRoom: 0 } },
      meta,
    });
    await ask();
    expect(rows[0]?.edit).toMatchObject({ days: [2], sun_stops: { found: 2, on_time: 1, moved: 1 } });
    expect((rows[0]?.edit as { sun_stops: object }).sun_stops).not.toHaveProperty("closes_first");
  });

  it("counts the visits to places of known hours on the changed days, and names the ones left outside them", async () => {
    assistTrip.mockResolvedValue({
      reply: "Done.",
      edits: [{ day_number: 2, summary: "", activities: [{ name: "Colosseum" }] }],
      visitHours: { checked: 2, outside: 1, moved: 0, shortened: 0, left: ["Colosseum (2026-12-16 17:30)"] },
      meta,
    });
    await ask();
    expect(rows[0]?.edit).toMatchObject({
      days: [2],
      visit_hours: { checked: 2, outside: 1, moved: 0, shortened: 0, left: ["Colosseum (2026-12-16 17:30)"] },
    });
  });
});
