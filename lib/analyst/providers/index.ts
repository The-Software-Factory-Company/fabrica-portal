// Chooses the analyst's provider. ANALYST_PROVIDER overrides fabrica.config.json: the
// preview environments always run with the simulated one, which needs no key (ADR-088).
import type { AnalystConfig } from "../config.ts";
import type { AnalystProvider } from "../types.ts";
import { SimulatedProvider } from "./simulated.ts";

export function createProvider(
  config: AnalystConfig,
  env: Record<string, string | undefined> = process.env,
): AnalystProvider {
  const name = env.ANALYST_PROVIDER || config.provider;
  switch (name) {
    case "simulated":
      return new SimulatedProvider();
    default:
      throw new Error(`Unknown analyst provider: ${name}`);
  }
}
