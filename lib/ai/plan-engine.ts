/**
 * Which way a long trip to one place is written, client-safe so the planner and the server read one rule. Today an
 * outline, then the days written in parts and mended after (lib/ai/plan-in-parts.ts: "parts"); or the outline, then
 * each day's facts asked and the day put in time by code (lib/ai/write-from-facts.ts: "facts"), while our draw
 * (plan_engine, lib/experiments/registry.ts) compares them. PLAN_ENGINE=off on the server writes every trip today's way.
 */

/** Trips this long or longer are written from an outline, in parts or from facts. */
export const PARTS_FROM_DAYS = 6;

export type PlanEngine = "parts" | "facts";

/** Whether a trip is one the facts engine may write: long, to one place, streamed. */
export function factsEngineFits(days: number, streams: boolean): boolean {
  return streams && days >= PARTS_FROM_DAYS;
}

/** The engine a request asked for: "facts" alone is read, anything else is today's. */
export function askedEngine(value: unknown): PlanEngine {
  return value === "facts" ? "facts" : "parts";
}
