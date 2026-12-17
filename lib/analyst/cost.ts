// Cost of the analyst's calls (C8) and the worst case of the next one, checked against the
// conversation's cap before calling (ADR-089).
import type { Prices } from "./config.ts";
import type { Usage } from "./types.ts";

const MILLION = 1_000_000;

export function pricesFor(prices: Record<string, Prices>, model: string): Prices {
  const table = prices[model];
  if (!table) throw new Error(`No price for model ${model} in fabrica.config.json`);
  return table;
}

/** Actual cost of a call, from the usage the provider reports. */
export function callCost(usage: Usage, prices: Prices): number {
  return (
    (usage.inputTokens * prices.input +
      usage.outputTokens * prices.output +
      usage.cacheCreationInputTokens * prices.cacheWrite +
      usage.cacheReadInputTokens * prices.cacheRead) /
    MILLION
  );
}

/**
 * Most a call can cost: every input token at the dearest input price (writing to the
 * cache costs more than plain input) and the whole output limit, reasoning included.
 */
export function worstCaseCost(inputTokens: number, maxOutputTokens: number, prices: Prices): number {
  return (inputTokens * Math.max(prices.input, prices.cacheWrite) + maxOutputTokens * prices.output) / MILLION;
}
