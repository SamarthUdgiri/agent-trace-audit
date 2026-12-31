import type { TraceTurn } from "./schema.js";

export const PRICING_DATE = "2026-12-31";

export interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  cacheReadMultiplier: number;
  cacheWrite5mMultiplier: number;
  cacheWrite1hMultiplier: number;
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  "claude-opus-4-6": {
    inputPerMillionUsd: 5,
    outputPerMillionUsd: 25,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-opus-4-5": {
    inputPerMillionUsd: 5,
    outputPerMillionUsd: 25,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-opus-4-1": {
    inputPerMillionUsd: 15,
    outputPerMillionUsd: 75,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-opus-4": {
    inputPerMillionUsd: 15,
    outputPerMillionUsd: 75,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-sonnet-4-6": {
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-sonnet-4-5": {
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-sonnet-4": {
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-3-7-sonnet": {
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-3-5-sonnet": {
    inputPerMillionUsd: 3,
    outputPerMillionUsd: 15,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-haiku-4-5": {
    inputPerMillionUsd: 1,
    outputPerMillionUsd: 5,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "claude-3-5-haiku": {
    inputPerMillionUsd: 0.8,
    outputPerMillionUsd: 4,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.25,
    cacheWrite1hMultiplier: 2.0,
  },
  "gpt-5-codex": {
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 10,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-5": {
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 10,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-5-mini": {
    inputPerMillionUsd: 0.25,
    outputPerMillionUsd: 2,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-5-nano": {
    inputPerMillionUsd: 0.05,
    outputPerMillionUsd: 0.4,
    cacheReadMultiplier: 0.1,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  o3: {
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 8,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "o3-mini": {
    inputPerMillionUsd: 1.1,
    outputPerMillionUsd: 4.4,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "o4-mini": {
    inputPerMillionUsd: 1.1,
    outputPerMillionUsd: 4.4,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-4.1": {
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 8,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-4.1-mini": {
    inputPerMillionUsd: 0.4,
    outputPerMillionUsd: 1.6,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-4.1-nano": {
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-4o": {
    inputPerMillionUsd: 2.5,
    outputPerMillionUsd: 10,
    cacheReadMultiplier: 0.5,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gpt-4o-mini": {
    inputPerMillionUsd: 0.15,
    outputPerMillionUsd: 0.6,
    cacheReadMultiplier: 0.5,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gemini-2.5-pro": {
    inputPerMillionUsd: 1.25,
    outputPerMillionUsd: 10,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gemini-2.5-flash": {
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gemini-2.5-flash-lite": {
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gemini-3-pro": {
    inputPerMillionUsd: 2,
    outputPerMillionUsd: 12,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
  "gemini-3-flash": {
    inputPerMillionUsd: 0.5,
    outputPerMillionUsd: 3,
    cacheReadMultiplier: 0.25,
    cacheWrite5mMultiplier: 1.0,
    cacheWrite1hMultiplier: 1.0,
  },
};

const PROVIDER_PREFIX_RE = /^(?:anthropic|openai|google|models)\//;
const RELEASE_SUFFIX_RE = /-(?:\d{8}|\d{4}-\d{2}-\d{2}|latest|preview(?:-\d{2}-\d{2})?)$/;

export function lookupModelPricing(modelId: string | undefined): ModelPricing | undefined {
  if (!modelId) {
    return undefined;
  }

  const normalized = modelId.trim().toLowerCase().replace(PROVIDER_PREFIX_RE, "");
  if (normalized.length === 0) {
    return undefined;
  }

  const exact = MODEL_PRICING[normalized];
  if (exact) {
    return exact;
  }

  const stripped = normalized.replace(RELEASE_SUFFIX_RE, "");
  if (stripped !== normalized) {
    return MODEL_PRICING[stripped];
  }

  return undefined;
}

export interface PricedMetricsResult {
  estimatedApiCostUsd: number | null;
  effectiveInputMultiplier: number | null;
  unpricedModels: string[];
  pricingDate: string;
}

export function computePricedMetrics(turns: readonly TraceTurn[]): PricedMetricsResult {
  let pricedTurnCount = 0;
  let totalCostUsd = 0;
  let totalWeightedInput = 0;
  let totalPricedInput = 0;
  const unpricedModels = new Set<string>();

  for (const turn of turns) {
    const usage = turn.usage;
    if (!usage) {
      continue;
    }

    const pricing = lookupModelPricing(turn.model);
    if (!pricing) {
      if (turn.model && turn.model.trim().length > 0) {
        unpricedModels.add(turn.model.trim());
      }
      continue;
    }

    pricedTurnCount += 1;

    const hasExplicitSplit = usage.cacheWrite5m !== undefined || usage.cacheWrite1h !== undefined;
    const write5m = hasExplicitSplit ? (usage.cacheWrite5m ?? 0) : usage.cacheWrite;
    const write1h = hasExplicitSplit ? (usage.cacheWrite1h ?? 0) : 0;
    const writeRemainder = hasExplicitSplit ? Math.max(0, usage.cacheWrite - write5m - write1h) : 0;

    const weightedInput =
      usage.uncachedInput * 1.0 +
      (write5m + writeRemainder) * pricing.cacheWrite5mMultiplier +
      write1h * pricing.cacheWrite1hMultiplier +
      usage.cacheRead * pricing.cacheReadMultiplier;

    const turnInputTotal =
      usage.uncachedInput + write5m + writeRemainder + write1h + usage.cacheRead;

    totalWeightedInput += weightedInput;
    totalPricedInput += turnInputTotal;
    totalCostUsd +=
      (weightedInput / 1_000_000) * pricing.inputPerMillionUsd +
      (usage.output / 1_000_000) * pricing.outputPerMillionUsd;
  }

  return {
    estimatedApiCostUsd: pricedTurnCount > 0 ? totalCostUsd : null,
    effectiveInputMultiplier:
      pricedTurnCount > 0 && totalPricedInput > 0 ? totalWeightedInput / totalPricedInput : null,
    unpricedModels: Array.from(unpricedModels),
    pricingDate: PRICING_DATE,
  };
}
