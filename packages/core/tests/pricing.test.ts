import { describe, expect, test } from "vitest";
import { computePricedMetrics, lookupModelPricing, PRICING_DATE } from "../src/pricing.js";
import type { TraceTurn } from "../src/schema.js";

function makeTurn(
  index: number,
  model: string | undefined,
  usage: NonNullable<TraceTurn["usage"]>,
): TraceTurn {
  return {
    index,
    role: "assistant",
    model,
    usage,
    toolCalls: [],
    toolOutcomes: [],
  };
}

describe("pricing", () => {
  test("computes exact additive cost and effectiveInputMultiplier for Claude models including 5m and 1h writes", () => {
    const turns: TraceTurn[] = [
      makeTurn(0, "claude-sonnet-4-20250514", {
        uncachedInput: 100_000,
        cacheWrite: 200_000,
        cacheWrite5m: 150_000,
        cacheWrite1h: 50_000,
        cacheRead: 700_000,
        output: 100_000,
        totalInput: 1_000_000,
        providerAccounting: "additive",
      }),
      makeTurn(1, "claude-sonnet-4-20250514", {
        uncachedInput: 50_000,
        cacheWrite: 100_000,
        cacheRead: 850_000,
        output: 100_000,
        totalInput: 1_000_000,
        providerAccounting: "additive",
      }),
    ];

    const result = computePricedMetrics(turns);

    // Turn 0 weighted input: 100k*1.0 + 150k*1.25 + 50k*2.0 + 700k*0.1 = 457,500
    // Turn 1 weighted input: 50k*1.0 + 100k*1.25 + 850k*0.1 = 260,000
    // Total weighted input: 717,500 / 2,000,000 = 0.35875
    // Cost: (717,500 / 1M) * $3 + (200,000 / 1M) * $15 = $2.1525 + $3.0000 = $5.1525
    expect(result.estimatedApiCostUsd).toBeCloseTo(5.1525, 4);
    expect(result.effectiveInputMultiplier).toBeCloseTo(0.3588, 4);
    expect(result.unpricedModels).toEqual([]);
    expect(result.pricingDate).toBe(PRICING_DATE);

    const baseline = computePricedMetrics([
      makeTurn(0, "claude-sonnet-4", {
        uncachedInput: 1_000_000,
        cacheWrite: 0,
        cacheRead: 0,
        output: 1_000_000,
        totalInput: 1_000_000,
        providerAccounting: "additive",
      }),
    ]);
    expect(baseline.estimatedApiCostUsd).toBeCloseTo(18.0, 4);
    expect(baseline.effectiveInputMultiplier).toBeCloseTo(1.0, 4);
  });

  test("resolves known models and release suffixes while rejecting unknown variants", () => {
    expect(lookupModelPricing("o3")).toEqual({
      inputPerMillionUsd: 2,
      outputPerMillionUsd: 8,
      cacheReadMultiplier: 0.25,
      cacheWrite5mMultiplier: 1.0,
      cacheWrite1hMultiplier: 1.0,
    });
    expect(lookupModelPricing("gemini-2.5-pro")?.inputPerMillionUsd).toBe(1.25);
    expect(lookupModelPricing("gemini-2.5-flash")?.inputPerMillionUsd).toBe(0.3);
    expect(lookupModelPricing("gpt-5-codex")?.inputPerMillionUsd).toBe(1.25);
    expect(lookupModelPricing("claude-3-7-sonnet-20250219")?.inputPerMillionUsd).toBe(3);
    expect(lookupModelPricing("claude-opus-4-5")?.inputPerMillionUsd).toBe(5);
    expect(lookupModelPricing("claude-opus-4-6")?.outputPerMillionUsd).toBe(25);
    expect(lookupModelPricing("claude-opus-4")?.inputPerMillionUsd).toBe(15);
    expect(lookupModelPricing("gpt-4o-mini")?.inputPerMillionUsd).toBe(0.15);

    expect(lookupModelPricing("o3-pro")).toBeUndefined();
    expect(lookupModelPricing("gpt-4o-quantum")).toBeUndefined();
    expect(lookupModelPricing("gemini-2.5-flash-image")).toBeUndefined();

    const unknownResult = computePricedMetrics([
      makeTurn(0, "o3-pro", {
        uncachedInput: 1_000,
        cacheWrite: 0,
        cacheRead: 0,
        output: 500,
        totalInput: 1_000,
        providerAccounting: "inclusive-cached",
      }),
      makeTurn(1, "gpt-4o-quantum", {
        uncachedInput: 1_000,
        cacheWrite: 0,
        cacheRead: 0,
        output: 500,
        totalInput: 1_000,
        providerAccounting: "inclusive-cached",
      }),
      makeTurn(2, "gemini-2.5-flash-image", {
        uncachedInput: 1_000,
        cacheWrite: 0,
        cacheRead: 0,
        output: 500,
        totalInput: 1_000,
        providerAccounting: "inclusive-cached",
      }),
    ]);

    expect(unknownResult.estimatedApiCostUsd).toBeNull();
    expect(unknownResult.effectiveInputMultiplier).toBeNull();
    expect(unknownResult.unpricedModels).toEqual([
      "o3-pro",
      "gpt-4o-quantum",
      "gemini-2.5-flash-image",
    ]);
  });

  test("returns null cost and multiplier when zero turns match MODEL_PRICING and lists unpricedModels", () => {
    const turns: TraceTurn[] = [
      makeTurn(0, "custom-local-model", {
        uncachedInput: 2_000,
        cacheWrite: 0,
        cacheRead: 8_000,
        output: 400,
        totalInput: 10_000,
        providerAccounting: "inclusive-cached",
      }),
      makeTurn(1, "unknown-llm-v9", {
        uncachedInput: 1_000,
        cacheWrite: 0,
        cacheRead: 4_000,
        output: 200,
        totalInput: 5_000,
        providerAccounting: "inclusive-cached",
      }),
      makeTurn(2, "custom-local-model", {
        uncachedInput: 500,
        cacheWrite: 0,
        cacheRead: 500,
        output: 100,
        totalInput: 1_000,
        providerAccounting: "inclusive-cached",
      }),
    ];

    const result = computePricedMetrics(turns);

    expect(result.estimatedApiCostUsd).toBeNull();
    expect(result.effectiveInputMultiplier).toBeNull();
    expect(result.unpricedModels).toEqual(["custom-local-model", "unknown-llm-v9"]);
    expect(result.pricingDate).toBe(PRICING_DATE);
  });

  test("excludes unpriced turns from both cost and effectiveInputMultiplier in mixed sessions", () => {
    const pricedTurn = makeTurn(0, "gemini-2.5-pro", {
      uncachedInput: 200_000,
      cacheWrite: 0,
      cacheRead: 800_000,
      output: 100_000,
      totalInput: 1_000_000,
      providerAccounting: "inclusive-cached",
    });
    const unpricedTurn = makeTurn(1, "mystery-model-x", {
      uncachedInput: 500_000,
      cacheWrite: 0,
      cacheRead: 0,
      output: 500_000,
      totalInput: 500_000,
      providerAccounting: "inclusive-cached",
    });

    const mixed = computePricedMetrics([pricedTurn, unpricedTurn]);

    // gemini-2.5-pro: weighted input = 200k*1.0 + 800k*0.25 = 400k -> mult = 0.4000
    // cost = 0.4 * $1.25 + 0.1 * $10.00 = $0.5000 + $1.0000 = $1.5000
    expect(mixed.estimatedApiCostUsd).toBeCloseTo(1.5, 4);
    expect(mixed.effectiveInputMultiplier).toBeCloseTo(0.4, 4);
    expect(mixed.unpricedModels).toEqual(["mystery-model-x"]);
  });

  test("handles zero-token turns without NaN or Infinity", () => {
    const turns: TraceTurn[] = [
      makeTurn(0, "gpt-5-codex", {
        uncachedInput: 0,
        cacheWrite: 0,
        cacheRead: 0,
        output: 0,
        totalInput: 0,
        providerAccounting: "inclusive-cached",
      }),
    ];

    const result = computePricedMetrics(turns);

    expect(result.estimatedApiCostUsd).toBe(0);
    expect(Number.isNaN(result.estimatedApiCostUsd)).toBe(false);
    expect(Number.isFinite(result.estimatedApiCostUsd)).toBe(true);
    expect(result.effectiveInputMultiplier).toBeNull();
    expect(result.unpricedModels).toEqual([]);
  });
});
