// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ItineraryDay } from "@/types";
import { getModelForPurpose } from "@/lib/ai/model-router";

/**
 * The trip page's assistant hands free-form edits to the wizard's edit engine
 * (lib/ai/assistant/trip-edits.ts) and proposes its days as one multi-day
 * change. Before, only a few phrasings produced a change: "adding Wigwam to
 * Day 3" or "nightclubs on the 2nd, 4th and 6th night" got a promise and no
 * card. The real route runs with the engine, the chat model and Supabase faked.
 */

const proposeTripEdits = vi.fn();
vi.mock("@/lib/ai/assistant/trip-edits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/assistant/trip-edits")>()),
  proposeTripEdits: (input: unknown) => proposeTripEdits(input),
}));

const chatCalls = vi.fn();
let chatReply = '{"summary": "Which day should it go on?", "cards": []}';
vi.mock("@/lib/ai/genai-compat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/genai-compat")>()),
  GoogleGenerativeAI: class {
    getGenerativeModel({ model }: { model: string }) {
      return {
        generateContent: async (prompt: unknown) => {
          chatCalls(prompt, model);
          return { response: { text: () => chatReply, usageMetadata: {} } };
        },
      };
    }
  },
}));
vi.mock("@/lib/ai/cache-metrics", () => ({ logCacheMetrics: vi.fn() }));
vi.mock("@/lib/ai/regenerate-day", () => ({ regenerateSingleDay: vi.fn() }));
vi.mock("@/lib/trip/coordinate-fallback", () => ({ validateAndFixCoordinates: (days: unknown) => days }));
const logApiCall = vi.fn(async (_row: unknown) => {});
vi.mock("@/lib/api-gateway", () => ({
  checkApiAccess: async () => ({ allowed: true }),
  logApiCall: (row: unknown) => logApiCall(row),
}));
vi.mock("@/lib/usage-limits", () => ({
  checkUsageLimit: async () => ({ allowed: true, used: 1, remaining: 9, limit: 10, tier: "free", resetAt: "2026-10-17T00:00:00Z" }),
  incrementUsage: vi.fn(),
}));
const recordUsage = vi.fn();
vi.mock("@/lib/ai/usage", () => ({ recordUsage: (u: unknown) => recordUsage(u) }));
vi.mock("@/lib/ai/observability", () => ({ recordAiOutcome: vi.fn() }));
vi.mock("@/lib/ai/assistant-access", () => ({ resolveAssistantRole: async () => "owner", ASSISTANT_FORBIDDEN_MESSAGE: "no" }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const act = (id: string, name: string, start: string, slot: string) => ({
  id, name, type: "attraction", time_slot: slot, start_time: start, duration_minutes: 90,
  description: `${name} in full.`, location: "Centre", estimated_cost: { amount: 10, currency: "EUR", tier: "budget" },
});
const storedTrip = {
  id: "trip-1",
  user_id: "user-1",
  title: "Dublin Trip",
  start_date: "2027-03-11",
  end_date: "2027-03-13",
  budget: { total: 900, currency: "EUR" },
  tags: [],
  trip_meta: { destination: "Dublin, Ireland", locale: "en" } as Record<string, unknown>,
  itinerary: [
    { day_number: 1, date: "2027-03-11", activities: [act("a1", "Trinity College", "09:00", "morning")] },
    { day_number: 2, date: "2027-03-12", activities: [act("b1", "National Gallery", "10:00", "morning")] },
    { day_number: 3, date: "2027-03-13", activities: [act("c1", "Grafton Street", "14:00", "afternoon")] },
  ],
};
const savedMessages = [
  { role: "user", content: "Add nightclubs", timestamp: "2026-10-16T11:26:01Z" },
  { role: "assistant", content: "Which nights would you like them on?", timestamp: "2026-10-16T11:26:02Z" },
];

type Call = { table: string; op: string; value?: unknown };
let calls: Call[];
// The row a conversation id finds, and the rows a trip's history lists.
let storedConversation: Record<string, unknown>;
let conversationRows: Record<string, unknown>[];
// Reads of ai_conversations fail with this when set.
let conversationReadError: { code: string; message: string } | null;
function fakeSupabase() {
  const from = (table: string) => {
    let op = "select";
    let value: unknown;
    const result = (list = false) => {
      calls.push({ table, op, value });
      if (table === "users") return { data: { preferred_language: "en" }, error: null };
      if (table === "trips") return op === "update" ? { data: null, error: null } : { data: storedTrip, error: null };
      if (table === "ai_conversations") {
        if (op === "insert") return { data: { id: "conv-new" }, error: null };
        if (op === "update") return { data: null, error: null };
        if (conversationReadError) return { data: null, error: conversationReadError };
        return { data: list ? conversationRows : storedConversation, error: null };
      }
      return { data: null, error: null };
    };
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "or", "not", "limit", "order", "is", "neq", "in"]) chain[m] = () => chain;
    chain.insert = (v: unknown) => ((op = "insert"), (value = v), chain);
    chain.update = (v: unknown) => ((op = "update"), (value = v), chain);
    chain.single = async () => result();
    chain.maybeSingle = async () => result();
    chain.then = (res: (r: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result(true)).then(res, rej);
    return chain;
  };
  return { from };
}
vi.mock("@/lib/api/auth", () => ({
  getAuthenticatedUser: async () => ({ user: { id: "user-1", email: "owner@example.com" }, supabase: fakeSupabase(), errorResponse: null }),
}));

const { POST, GET } = await import("./route");
const { chatLanguageInstruction } = await import("@/lib/ai/assistant/chat-language");

async function send(message: string, extra: Record<string, unknown> = {}) {
  const res = await POST(
    new NextRequest("http://localhost/api/ai/assistant", {
      method: "POST",
      body: JSON.stringify({ tripId: "trip-1", message, conversationId: "conv-1", ...extra }),
    }),
  );
  return { status: res.status, json: await res.json() };
}

const wigwamDay3: ItineraryDay = {
  day_number: 3,
  date: "2027-03-13",
  activities: [
    act("c1", "Grafton Street", "14:00", "afternoon"),
    { ...act("edit-3-1-wigwam", "Wigwam", "22:00", "evening"), type: "nightlife" },
  ] as ItineraryDay["activities"],
};
const meta = { model: "engine-model", costUsd: 0.002, generationTimeMs: 1200 };
const savedAssistantMessage = () => {
  const update = calls.filter((c) => c.table === "ai_conversations" && c.op === "update").at(-1);
  const msgs = (update?.value as { messages: Array<Record<string, unknown>> }).messages;
  return msgs[msgs.length - 1];
};

beforeEach(() => {
  storedTrip.trip_meta = { destination: "Dublin, Ireland", locale: "en" };
  calls = [];
  storedConversation = { id: "conv-1", messages: savedMessages, context: {} };
  conversationRows = [];
  conversationReadError = null;
  proposeTripEdits.mockReset();
  logApiCall.mockClear();
  chatCalls.mockReset();
  recordUsage.mockReset();
  chatReply = '{"summary": "Which day should it go on?", "cards": []}';
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("trip-page assistant: free-form edits", () => {
  it("proposes the engine's days as one multi-day change, from the request and the conversation", async () => {
    proposeTripEdits.mockResolvedValue({
      reply: "Ready: Wigwam on Day 3 at 22:00, after Grafton Street.",
      revisedDays: [wigwamDay3],
      summary: "Day 3: Wigwam at 22:00.",
      meta,
    });
    const { status, json } = await send("adding Wigwam to Day 3");
    expect(status).toBe(200);

    expect(proposeTripEdits).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "adding Wigwam to Day 3",
        destination: "Dublin, Ireland",
        locale: "en",
        history: [
          { role: "user", text: "Add nightclubs" },
          { role: "assistant", text: "Which nights would you like them on?" },
        ],
      }),
    );
    expect(json.pendingChange).toEqual({
      type: "apply_draft",
      days: [wigwamDay3],
      changedDayNumbers: [3],
      unmappedDayNumbers: [],
      reason: "Day 3: Wigwam at 22:00.",
    });
    expect(json.message.content).toBe("Ready: Wigwam on Day 3 at 22:00, after Grafton Street.");
    // The engine's reply is the reply: no second model call.
    expect(chatCalls).not.toHaveBeenCalled();
    // Nothing is written before Apply, and the history records a pending change.
    expect(calls.some((c) => c.table === "trips" && c.op === "update")).toBe(false);
    expect(savedAssistantMessage().action).toMatchObject({ type: "apply_draft", pending: true, applied: false, dayCount: 1 });
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ modelId: "engine-model", costCents: 0.2 }));
  });

  it("keeps on the saved message the correction the engine made, so the rate can be read back", async () => {
    proposeTripEdits.mockResolvedValue({
      reply: "Ready: Wigwam on Day 3.",
      revisedDays: [wigwamDay3],
      summary: "",
      corrected: { rule: "named_day", answer: "second" },
      meta,
    });
    await send("adding Wigwam to Day 3");
    expect(savedAssistantMessage().corrected).toEqual({ rule: "named_day", answer: "second" });
  });

  it("keeps on the saved message the restaurants the change put on two days, so the rate can be read back", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Ready.", revisedDays: [wigwamDay3], summary: "", mealRepeats: { found: 1, replaced: 1 }, meta });
    await send("lunch every day");
    expect(savedAssistantMessage().mealRepeats).toEqual({ found: 1, replaced: 1 });
  });

  it("keeps on the saved message the sunset stops and opening hours the change touched, so the rates can be read back", async () => {
    const sunStops = { found: 1, onTime: 0, moved: 1, left: { closesFirst: 0, noRoom: 0 } };
    const visitHours = { checked: 2, outside: 1, moved: 1, shortened: 0, left: [] };
    proposeTripEdits.mockResolvedValue({ reply: "Ready.", revisedDays: [wigwamDay3], summary: "", sunStops, visitHours, meta });
    await send("Wigwam for the sunset on Day 3");
    expect(savedAssistantMessage().sunStops).toEqual(sunStops);
    expect(savedAssistantMessage().visitHours).toEqual(visitHours);
  });

  it("hands the engine a change still waiting on its card, and says when the new one keeps it", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Ready: Wigwam on Day 3.", revisedDays: [wigwamDay3], summary: "", waitingKept: true, meta });
    const waiting = { days: [wigwamDay3], reason: "Day 3: Wigwam." };
    const { json } = await send("and Temple Bar too", { waiting });
    expect(proposeTripEdits).toHaveBeenCalledWith(expect.objectContaining({ waiting }));
    expect(json.waitingKept).toBe(true);

    // A day the trip doesn't have isn't one, and a new change that doesn't keep it says nothing.
    proposeTripEdits.mockResolvedValue({ reply: "Ready.", revisedDays: [wigwamDay3], summary: "", meta });
    const { json: plain } = await send("and Temple Bar too", { waiting: { days: [{ ...wigwamDay3, day_number: 40 }] } });
    expect(proposeTripEdits).toHaveBeenLastCalledWith(expect.objectContaining({ waiting: undefined }));
    expect(plain.waitingKept).toBeUndefined();
  });

  // The note follows the answer: put first, it would read "Not saved yet: …
  // Absolutely! I've extended…".
  it("keeps the honesty rule: a reply claiming the change is done keeps its answer, then says it isn't saved", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "I've added Wigwam to Day 3. It's a 10-minute walk from Grafton Street.", revisedDays: [wigwamDay3], summary: "", meta });
    const { json } = await send("adding Wigwam to Day 3");
    expect(json.message.content).toBe("I've added Wigwam to Day 3. It's a 10-minute walk from Grafton Street.");
    // Beside the reply, so the chat can drop it once the change is applied.
    expect(json.message.pendingNote).toBe(`Not saved yet: tap "Save to my trip" below to update your trip.`);
    expect(savedAssistantMessage().pendingNote).toBe(json.message.pendingNote);
    expect(json.pendingChange?.type).toBe("apply_draft");
    expect(json.pendingChange?.reason).toBeUndefined();
  });

  it("lets a prepared change be called a proposal, and replaces the words when nothing was prepared", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Here's the proposal: Wigwam on Day 3.", revisedDays: [wigwamDay3], summary: "", meta });
    expect((await send("adding Wigwam to Day 3")).json.message.content).toBe("Here's the proposal: Wigwam on Day 3.");

    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    chatReply = '{"summary": "Here is the proposed change: no dinner on Day 2.", "cards": []}';
    const { json } = await send("togliamo il ristorante alla sera");
    expect(json.pendingChange).toBeNull();
    expect(json.message.content).toMatch(/^I haven't changed your itinerary/);
    expect(savedAssistantMessage().guarded).toBe(true);
  });

  it("tells the engine and the chat the traveller's own messages left, as the counter shows them", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "You have 8 messages left.", revisedDays: [], summary: "", meta });
    await send("how many free questions do I get?");
    expect(proposeTripEdits).toHaveBeenCalledWith(
      expect.objectContaining({ allowance: { left: 8, limit: 10, period: "monthly", renews: "2026-10-17T00:00:00Z" } }),
    );
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    await send("how many free questions do I get?");
    expect(String(chatCalls.mock.calls.at(-1)?.[0])).toContain("8 of 10 messages left this month");
  });

  it("tells the engine and the chat who the trip is for, as it was planned", async () => {
    storedTrip.trip_meta = { destination: "Dublin, Ireland", locale: "en", trip_intent: "family", children_ages: ["under3"], pace: "relaxed", dietary: ["vegetarian"] };
    proposeTripEdits.mockResolvedValue({ reply: "Which evening?", revisedDays: [], summary: "", meta });
    await send("add something fun for the evening");
    expect(proposeTripEdits).toHaveBeenCalledWith(
      expect.objectContaining({ facts: { tripIntent: "family", childrenAges: ["under3"], pace: "relaxed", dietary: ["vegetarian"] } }),
    );
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    await send("add something fun for the evening");
    const chat = String(chatCalls.mock.calls.at(-1)?.[0]);
    expect(chat).toContain("Who the trip is for");
    expect(chat).toContain("Don't plan bars or late nights as stops.");
    expect(chat).toContain("Diet: Vegetarian (no meat or fish).");
  });

  it("tells nothing of a trip planned without answers", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Which evening?", revisedDays: [], summary: "", meta });
    await send("add something fun for the evening");
    expect(proposeTripEdits).toHaveBeenCalledWith(expect.objectContaining({ facts: {} }));
  });

  it("uses the engine's answer when nothing needs to change", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Which nights would you like?", revisedDays: [], summary: "", meta });
    const { json } = await send("add nightclubs");
    expect(json.message.content).toBe("Which nights would you like?");
    expect(json.pendingChange).toBeNull();
    expect(chatCalls).not.toHaveBeenCalled();
  });

  it("hands a currency request to the page to switch, and says so as it is", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Done: prices now show in EUR.", revisedDays: [], summary: "", currency: "EUR", meta });
    const { json } = await send("show the costs in euros");
    expect(json.currency).toBe("EUR");
    expect(json.message.content).toBe("Done: prices now show in EUR.");
    expect(json.pendingChange).toBeNull();
    expect(chatCalls).not.toHaveBeenCalled();
    // Any other turn leaves the page's currency alone.
    proposeTripEdits.mockResolvedValue({ reply: "Day 2 comes to about 22 USD.", revisedDays: [], summary: "", meta });
    expect((await send("How much is day 2?")).json.currency).toBeUndefined();
  });

  it("answers a question with the engine, in the currency the page shows", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Day 2 comes to about 22 USD.", revisedDays: [], summary: "", meta });
    const { json } = await send("How much is day 2?", { display: { currency: "USD", rate: 1.08 } });
    expect(proposeTripEdits).toHaveBeenCalledWith(
      expect.objectContaining({ message: "How much is day 2?", display: { currency: "USD", rate: 1.08 } }),
    );
    expect(chatCalls).not.toHaveBeenCalled();
    expect(json.message.content).toBe("Day 2 comes to about 22 USD.");
  });

  it("makes a change asked as a question, which the chat could only promise", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Ready: Wigwam on Day 3.", revisedDays: [wigwamDay3], summary: "", meta });
    const { json } = await send("can we fix that?");
    expect(json.pendingChange?.type).toBe("apply_draft");
    expect(chatCalls).not.toHaveBeenCalled();
  });

  it("still answers a question from the chat when the engine fails", async () => {
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    chatReply = '{"summary": "It opens at 9:30.", "cards": []}';
    const { json } = await send("What time does the Guinness Storehouse open?");
    expect(chatCalls).toHaveBeenCalledTimes(1);
    expect(json.message.content).toBe("It opens at 9:30.");
  });

  it("asks one chat model, whatever words the message uses", async () => {
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const message of ["What time does it open?", "Replan the entire trip", "Suggest a museum"]) {
      await send(message);
    }
    const models = chatCalls.mock.calls.map((call) => call[1]);
    expect(models).toEqual(Array(3).fill(getModelForPurpose("assistant-chat")));
    expect(recordUsage).toHaveBeenCalledWith(expect.objectContaining({ modelId: getModelForPurpose("assistant-chat") }));
  });

  it("falls back to the chat when the engine fails", async () => {
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, json } = await send("add a museum");
    expect(status).toBe(200);
    expect(chatCalls).toHaveBeenCalledTimes(1);
    expect(json.message.content).toBe("Which day should it go on?");
    expect(json.pendingChange).toBeNull();
  });

  it("works in the trip's own language: the engine, and the chat when it takes over", async () => {
    storedTrip.trip_meta.locale = "it";
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await send("add a museum");
    expect(proposeTripEdits).toHaveBeenCalledWith(expect.objectContaining({ locale: "it" }));
    expect(String(chatCalls.mock.calls[0][0])).toContain(chatLanguageInstruction("it"));
  });

  it("says the model is out of service when the engine is refused, without asking the chat too", async () => {
    proposeTripEdits.mockRejectedValue(new Error(`{"error":{"code":402,"message":"Your prepayment credits are depleted."}}`));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, json } = await send("add a museum");
    expect(status).toBe(503);
    expect(json.code).toBe("MODEL_OUTAGE");
    expect(chatCalls).not.toHaveBeenCalled();
  });

  it("says the model is out of service when the chat is refused", async () => {
    proposeTripEdits.mockResolvedValue(null);
    chatCalls.mockImplementation(() => {
      throw new Error(`{"error":{"code":402,"message":"Your prepayment credits are depleted."}}`);
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, json } = await send("add a museum");
    expect(status).toBe(503);
    expect(json.code).toBe("MODEL_OUTAGE");
  });

  it("logs a failed turn with who asked, for the reports and the credit check", async () => {
    proposeTripEdits.mockRejectedValue(new Error("Your prepayment credits are depleted."));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await send("add a museum");
    expect(logApiCall).toHaveBeenCalledWith(
      expect.objectContaining({
        apiName: "gemini",
        endpoint: "/api/ai/assistant",
        status: 503,
        error: "Your prepayment credits are depleted.",
        userId: "user-1",
        costUsd: 0,
        exactCost: true,
      })
    );
  });

  it("logs a failure for another reason as what it is", async () => {
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    chatCalls.mockImplementation(() => {
      throw new Error("the chat broke");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await send("add a museum");
    expect(logApiCall).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: "/api/ai/assistant", status: 500, error: "the chat broke", userId: "user-1" })
    );
  });

  it("logs nothing for a turn that went through", async () => {
    await send("which day is the museum?");
    expect(logApiCall).not.toHaveBeenCalled();
  });

  it("keeps its own failure when the chat fails for another reason", async () => {
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    chatCalls.mockImplementation(() => {
      throw new Error("model overloaded");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, json } = await send("add a museum");
    expect(status).toBe(500);
    expect(json.code).not.toBe("MODEL_OUTAGE");
  });

  // "Add 7 more days" must add them, not only say so.
  const howthDay4: ItineraryDay = {
    day_number: 4,
    date: "2027-03-14",
    theme: "Howth",
    activities: [act("act_howth1", "Howth Cliff Walk", "10:00", "morning")] as ItineraryDay["activities"],
  };

  it("proposes the days the engine adds, with the end date they move", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Ecco il giorno 4 a Howth.", revisedDays: [howthDay4], tripLength: 4, summary: "Giorno 4: Howth.", meta });
    const { json } = await send("aggiungi un altro giorno a Howth");
    expect(proposeTripEdits).toHaveBeenCalledWith(expect.objectContaining({ canAddDays: true }));
    expect(json.pendingChange).toEqual({
      type: "apply_draft",
      days: [howthDay4],
      changedDayNumbers: [4],
      unmappedDayNumbers: [],
      reason: "Giorno 4: Howth.",
      newEndDate: "2027-03-14",
      previousEndDate: "2027-03-13",
    });
    expect(calls.some((c) => c.table === "trips" && c.op === "update")).toBe(false);
  });

  it("sends 'add a day' to the engine, and to the one-day handler only when the engine fails", async () => {
    const gemini = await import("@/lib/ai/regenerate-day");
    const regenerateSingleDay = vi.mocked(gemini.regenerateSingleDay);
    regenerateSingleDay.mockReset();
    proposeTripEdits.mockResolvedValue({ reply: "Here's Day 4 in Howth.", revisedDays: [howthDay4], tripLength: 4, summary: "", meta });
    await send("add a day to go to Howth");
    expect(proposeTripEdits).toHaveBeenCalledTimes(1);
    expect(regenerateSingleDay).not.toHaveBeenCalled();

    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    regenerateSingleDay.mockResolvedValue(howthDay4 as never);
    const { json } = await send("add a day to go to Howth");
    expect(regenerateSingleDay).toHaveBeenCalledTimes(1);
    expect(json.pendingChange).toMatchObject({ type: "add_day", dayNumber: 4, newEndDate: "2027-03-14" });
  });

  it("keeps a failure's own text on the server: the log has it, the response and the model do not", async () => {
    const gemini = await import("@/lib/ai/regenerate-day");
    const regenerateSingleDay = vi.mocked(gemini.regenerateSingleDay);
    regenerateSingleDay.mockReset();
    regenerateSingleDay.mockRejectedValue(new Error("upstream 503 from models/internal-name"));
    proposeTripEdits.mockRejectedValue(new Error("model overloaded"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    chatReply = '{"summary": "I could not add that day. Want to try again?", "cards": []}';

    const { json } = await send("add a day to go to Howth");

    expect(json.pendingChange).toBeNull();
    expect(JSON.stringify(json)).not.toContain("internal-name");
    const prompt = String(chatCalls.mock.calls[0][0]);
    expect(prompt).toContain("THE CHANGE DID NOT HAPPEN");
    expect(prompt).not.toContain("internal-name");
    expect(logged.mock.calls.flat().map(String).join(" ")).toContain("internal-name");
  });

  it("never writes the trip, even when the caller asks for no preview", async () => {
    proposeTripEdits.mockResolvedValue({ reply: "Done: Day 4 in Howth.", revisedDays: [howthDay4], tripLength: 4, summary: "", meta });
    const { json } = await send("add a day in Howth", { previewMode: false });
    expect(calls.some((c) => c.table === "trips" && c.op === "update")).toBe(false);
    expect(json.modifiedItinerary).toBeUndefined();
    expect(json.message.action).toMatchObject({ type: "apply_draft", applied: false, pending: true });
    expect(json.pendingChange).toMatchObject({ type: "apply_draft", changedDayNumbers: [4], newEndDate: "2027-03-14" });
  });
});

// The concierge keeps one row per question in the same table.
describe("trip-page assistant: its own conversations only", () => {
  it("starts a new thread when the id it's given is a concierge row", async () => {
    storedConversation = { id: "conv-1", messages: savedMessages, context: { surface: "concierge_f4" } };
    proposeTripEdits.mockResolvedValue({ reply: "Ready: Wigwam on Day 3.", revisedDays: [wigwamDay3], summary: "", meta });
    const { json } = await send("adding Wigwam to Day 3");
    const insert = calls.find((c) => c.table === "ai_conversations" && c.op === "insert");
    expect(insert?.value).toMatchObject({ context: { surface: "trip_assistant" } });
    expect(json.conversationId).toBe("conv-new");
    expect(proposeTripEdits.mock.calls[0][0].history).toEqual([]);
  });

  it("lists a trip's threads without the concierge's rows", async () => {
    conversationRows = [
      { id: "c-1", created_at: "t", updated_at: "t", messages: [], context: { surface: "concierge_f4" } },
      { id: "a-1", created_at: "t", updated_at: "t", messages: [], context: {} },
    ];
    const res = await GET(new NextRequest("http://localhost/api/ai/assistant?tripId=trip-1"));
    const json = await res.json();
    expect(json.conversations.map((c: { id: string }) => c.id)).toEqual(["a-1"]);
  });

  it("answers nothing, and starts no second thread, when the thread can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    conversationReadError = { code: "57014", message: "canceling statement due to statement timeout" };
    const { status } = await send("adding Wigwam to Day 3");
    expect(status).toBe(500);
    expect(calls.some((c) => c.table === "ai_conversations" && c.op === "insert")).toBe(false);
    expect(proposeTripEdits).not.toHaveBeenCalled();
  });

  it("does not answer an empty history when the threads can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    conversationReadError = { code: "57014", message: "canceling statement due to statement timeout" };
    expect((await GET(new NextRequest("http://localhost/api/ai/assistant?tripId=trip-1"))).status).toBe(500);
    expect((await GET(new NextRequest("http://localhost/api/ai/assistant?conversationId=conv-1"))).status).toBe(500);
  });
});
