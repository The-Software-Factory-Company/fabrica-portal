// Settings of the analyst, from fabrica.config.json: model, effort (ADR-090), output limit,
// spending cap per conversation (ADR-089) and the price table used to compute costs.
import rawConfig from "../../fabrica.config.json" with { type: "json" };

export interface Prices {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export interface AnalystConfig {
  provider: string;
  model: string;
  effort: string;
  maxOutputTokens: number;
  conversationCapUsd: number;
  /** USD per million tokens, by model. */
  prices: Record<string, Prices>;
}

function positive(value: unknown, key: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`fabrica.config.json: analyst.${key} must be a positive number`);
  }
  return value;
}

export function parseAnalystConfig(raw: unknown): AnalystConfig {
  const analyst = (raw as { analyst?: Record<string, unknown> }).analyst;
  if (!analyst) throw new Error("fabrica.config.json: missing analyst");
  const prices: Record<string, Prices> = {};
  for (const [model, table] of Object.entries(
    (analyst.prices_usd_per_million_tokens ?? {}) as Record<string, Record<string, unknown>>,
  )) {
    prices[model] = {
      input: positive(table.input, `prices.${model}.input`),
      output: positive(table.output, `prices.${model}.output`),
      cacheWrite: positive(table.cache_write, `prices.${model}.cache_write`),
      cacheRead: positive(table.cache_read, `prices.${model}.cache_read`),
    };
  }
  return {
    provider: String(analyst.provider),
    model: String(analyst.model),
    effort: String(analyst.effort),
    maxOutputTokens: positive(analyst.max_output_tokens, "max_output_tokens"),
    conversationCapUsd: positive(analyst.conversation_cap_usd, "conversation_cap_usd"),
    prices,
  };
}

export const analystConfig: AnalystConfig = parseAnalystConfig(rawConfig);
