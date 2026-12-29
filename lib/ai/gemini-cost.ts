import { AsyncLocalStorage } from "node:async_hooks";

/**
 * What a Gemini response costs, and what one request's Gemini calls cost.
 *
 * WHY
 * Flat per-request guesses, or preview-era token prices, understate what
 * Gemini costs: a trip is a few thousand tokens in and several thousand out,
 * so its cost depends on the tokens, priced at the paid-tier rates below.
 *
 * Prices are LIST prices, USD per 1M tokens: paid tier, Standard, text input,
 * from https://ai.google.dev/gemini-api/docs/pricing, prompts
 * under 200k tokens. A key on the free tier pays nothing, so the bill (Cloud
 * console → Billing → Reports) remains the source of truth.
 */
export const GEMINI_PRICE_PER_1M = {
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4, cachedInput: 0.01 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, cachedInput: 0.03 },
  "gemini-2.5-pro": { input: 1.25, output: 10, cachedInput: 0.125 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cachedInput: 0.075 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75, cachedInput: 0.075 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cachedInput: 0.03 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cachedInput: 0.025 },
} as const;

type PricedModel = keyof typeof GEMINI_PRICE_PER_1M;
type Price = { input: number; output: number; cachedInput: number };

/** Announced price changes: a response from `from` (UTC) on costs the new price. The latest that applies wins. */
const PRICE_CHANGES: Array<{ from: string; prices: Partial<Record<PricedModel, Price>> }> = [
  {
    from: "2027-01-01",
    prices: {
      "gemini-3.8-flash": { input: 1.5, output: 7.5, cachedInput: 0.15 },
      "gemini-3.6-flash": { input: 1.5, output: 7.5, cachedInput: 0.15 },
    },
  },
];

function priceOn(model: PricedModel, at: Date): Price | undefined {
  const changed = PRICE_CHANGES.filter((change) => at >= new Date(change.from) && change.prices[model]);
  return changed.at(-1)?.prices[model] ?? GEMINI_PRICE_PER_1M[model];
}

/** The response's usageMetadata. `thoughtsTokenCount` is billed as output. */
export interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  cachedContentTokenCount?: number;
  thoughtsTokenCount?: number;
}

const warnedModels = new Set<string>();

/**
 * List price of one Gemini response, in USD, on the day it came.
 *
 * An unknown model is priced as the most expensive one (Pro) and warned about
 * once, so a new model can only make the figure too high, never too low.
 */
export function geminiCostUsd(model: string | undefined, usage: GeminiUsage | undefined, at: Date = new Date()): number {
  if (!usage) return 0;
  let price = priceOn(model as PricedModel, at);
  if (!price) {
    const name = model ?? "(none)";
    if (!warnedModels.has(name)) {
      warnedModels.add(name);
      console.warn(`[gemini-cost] no price for model ${name}; priced as gemini-2.5-pro`);
    }
    price = GEMINI_PRICE_PER_1M["gemini-2.5-pro"];
  }
  const prompt = usage.promptTokenCount ?? 0;
  const cached = Math.min(usage.cachedContentTokenCount ?? 0, prompt);
  const output = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  return ((prompt - cached) * price.input + cached * price.cachedInput + output * price.output) / 1_000_000;
}

const meters = new AsyncLocalStorage<GeminiCostMeter>();

/**
 * One request's Gemini spend. Every Gemini response received inside `run()`
 * (logCacheMetrics records each one) is added, retries and parallel per-city
 * calls included, so a route can log what the request really cost:
 *
 *   const geminiCost = new GeminiCostMeter();
 *   const day = await geminiCost.run(() => regenerateSingleDay(...));
 *   await logApiCall({ ..., costUsd: geminiCost.usd, exactCost: true });
 *
 * A request that joins another's in-flight call (lib/gemini.ts dedup) adds
 * nothing: the request that made the call carries its cost.
 */
export class GeminiCostMeter {
  private total = 0;

  /** USD so far. */
  get usd(): number {
    return this.total;
  }

  add(usd: number): void {
    this.total += usd;
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    return meters.run(this, fn);
  }
}

/** Adds one Gemini response to the running request's meter; a no-op outside one. */
export function recordGeminiUsage(model: string | undefined, usage: GeminiUsage | undefined): void {
  meters.getStore()?.add(geminiCostUsd(model, usage));
}
