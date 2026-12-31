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
    const pricing = lookupModelPricing("claude-sonnet-4-20250514");
    expect(pricing).toBeDefined();

    const turns: TraceTurn[] = [
      makeTurn(0, "claude-sonnet-4-20250514", {
        uncachedInput: 1_000,
        cacheWrite: 2_000,
        cacheWrite5m: 1_500,
        cacheWrite1h: 500,
        cacheRead: 10_000,
        output: 500,
        totalInput: 13_000,
        providerAccounting: "additive",
      }),
      makeTurn(1, "claude-sonnet-4-20250514", {
        uncachedInput: 500,
        cacheWrite: 1_000,
        cacheRead: 20_000,
        output: 250,
        totalInput: 21_500,
        providerAccounting: "additive",
      }),
    ];

    const result = computePricedMetrics(turns);

    const p = pricing!;
    const turn0WeightedInput =
      1_000 * 1.0 +
      1_500 * p.cacheWrite5mMultiplier +
      500 * p.cacheWrite1hMultiplier +
      10_000 * p.cacheReadMultiplier;
    const turn1WeightedInput =
      500 * 1.0 + 1_000 * p.cacheWrite5mMultiplier + 20_000 * p.cacheReadMultiplier;

    const totalWeightedInput = turn0WeightedInput + turn1WeightedInput;
    const totalInput = 13_000 + 21_500;
    const expectedMultiplier = totalWeightedInput / totalInput;
    const expectedCost =
      (totalWeightedInput / 1_000_000) * p.inputPerMillionUsd +
      (750 / 1_000_000) * p.outputPerMillionUsd;

    expect(result.estimatedApiCostUsd).not.toBeNull();
    expect(result.effectiveInputMultiplier).not.toBeNull();
    expect(result.estimatedApiCostUsd!).toBeCloseTo(expectedCost, 10);
    expect(result.effectiveInputMultiplier!).toBeCloseTo(expectedMultiplier, 10);
    expect(result.unpricedModels).toEqual([]);
    expect(result.pricingDate).toBe(PRICING_DATE);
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
      uncachedInput: 2_000,
      cacheWrite: 0,
      cacheRead: 8_000,
      output: 1_000,
      totalInput: 10_000,
      providerAccounting: "inclusive-cached",
    });
    const unpricedTurn = makeTurn(1, "mystery-model-x", {
      uncachedInput: 50_000,
      cacheWrite: 0,
      cacheRead: 0,
      output: 5_000,
      totalInput: 50_000,
      providerAccounting: "inclusive-cached",
    });

    const pricedOnly = computePricedMetrics([pricedTurn]);
    const mixed = computePricedMetrics([pricedTurn, unpricedTurn]);

    expect(mixed.estimatedApiCostUsd).not.toBeNull();
    expect(mixed.effectiveInputMultiplier).not.toBeNull();
    expect(mixed.estimatedApiCostUsd).toBeCloseTo(pricedOnly.estimatedApiCostUsd!, 10);
    expect(mixed.effectiveInputMultiplier).toBeCloseTo(pricedOnly.effectiveInputMultiplier!, 10);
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
