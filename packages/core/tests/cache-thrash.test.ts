import { describe, expect, test } from "vitest";
import type {
  NormalizedUsage,
  ToolInvocation,
  ToolOutcome,
  TraceSession,
  TraceTurn,
} from "../src/schema.js";
import { evaluateCacheAndLoops } from "../src/rules/cache-thrash.js";

function makeSession(turns: TraceTurn[], overrides: Partial<TraceSession> = {}): TraceSession {
  return {
    id: "sess-cache-test",
    format: "claude-code",
    sourceLabel: "session.jsonl",
    turns,
    subagentSessionIds: [],
    parseWarnings: [],
    ...overrides,
  };
}

function makeTurn(
  index: number,
  role: TraceTurn["role"],
  partial: Partial<TraceTurn> = {},
): TraceTurn {
  return {
    index,
    role,
    toolCalls: [],
    toolOutcomes: [],
    ...partial,
  };
}

function additiveUsage(
  uncachedInput: number,
  cacheRead: number,
  cacheWrite: number,
  extra: Partial<NormalizedUsage> = {},
): NormalizedUsage {
  return {
    uncachedInput,
    cacheRead,
    cacheWrite,
    output: 200,
    totalInput: uncachedInput + cacheRead + cacheWrite,
    providerAccounting: "additive",
    ...extra,
  };
}

function inclusiveUsage(
  uncachedInput: number,
  cacheRead: number,
  extra: Partial<NormalizedUsage> = {},
): NormalizedUsage {
  return {
    uncachedInput,
    cacheRead,
    cacheWrite: 0,
    output: 200,
    totalInput: uncachedInput + cacheRead,
    providerAccounting: "inclusive-cached",
    ...extra,
  };
}

function makeShell(id: string, rawCommand: string): ToolInvocation {
  return {
    id,
    name: "Bash",
    kind: "shell",
    rawCommand,
    targetPaths: [],
    categories: [],
    isScopedTarget: false,
  };
}

function makeRead(id: string, path: string): ToolInvocation {
  return {
    id,
    name: "Read",
    kind: "read",
    targetPaths: [path],
    categories: [],
    isScopedTarget: false,
  };
}

function makeEdit(id: string, path: string): ToolInvocation {
  return {
    id,
    name: "Edit",
    kind: "edit",
    targetPaths: [path],
    categories: [],
    isScopedTarget: false,
  };
}

function makeOutcome(
  invocationId: string,
  status: ToolOutcome["status"],
  exitCode?: number,
  redactedSnippet?: string,
): ToolOutcome {
  return {
    invocationId,
    status,
    exitCode,
    isError: status === "fail" ? true : false,
    redactedSnippet,
  };
}

describe("evaluateCacheAndLoops", () => {
  test("detects CACHE_BUST_TTL for >=5m gap on 5m tier and ignores 10m gap on 1h ephemeral tier", () => {
    // 5m tier: 6m gap with >40% cacheRead drop and cacheWrite spike -> CACHE_BUST_TTL
    const session5m = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(300, 20_000, 500, { cacheWrite5m: 500, cacheWrite1h: 0 }),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:06:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(300, 4_000, 16_000, { cacheWrite5m: 16_000, cacheWrite1h: 0 }),
      }),
    ]);

    const res5m = evaluateCacheAndLoops(session5m);
    expect(res5m.cacheBustCount).toBe(1);
    expect(res5m.findings).toHaveLength(1);
    expect(res5m.findings[0]?.rule).toBe("CACHE_BUST_TTL");
    expect(res5m.findings[0]?.severity).toBe("warning");
    expect(res5m.findings[0]?.engine).toBe("cache");
    expect(res5m.findings[0]?.turnIndex).toBe(1);
    expect(res5m.turnGapsMs.get(1)).toBe(6 * 60 * 1000);

    // 1h ephemeral tier: 10m gap should NOT trigger CACHE_BUST_TTL (threshold is 60m)
    const session1hOk = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(300, 20_000, 2_000, { cacheWrite5m: 0, cacheWrite1h: 2_000 }),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:10:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(300, 4_000, 16_000, { cacheWrite5m: 0, cacheWrite1h: 16_000 }),
      }),
    ]);

    const res1hOk = evaluateCacheAndLoops(session1hOk);
    expect(res1hOk.findings.some((f) => f.rule === "CACHE_BUST_TTL")).toBe(false);

    // 1h ephemeral tier: 65m gap SHOULD trigger CACHE_BUST_TTL
    const session1hBust = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(300, 20_000, 2_000, { cacheWrite5m: 0, cacheWrite1h: 2_000 }),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T11:05:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(300, 2_000, 18_000, { cacheWrite5m: 0, cacheWrite1h: 18_000 }),
      }),
    ]);

    const res1hBust = evaluateCacheAndLoops(session1hBust);
    expect(res1hBust.findings.some((f) => f.rule === "CACHE_BUST_TTL")).toBe(true);
  });

  test("detects CACHE_BUST_PREFIX on additive provider (<5m gap, >50% read drop, write surge) and escalates to critical at >=20000 tokens", () => {
    // Warning (< 20,000 surge)
    const warnSession = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 15_000, 400),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:00:45.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 5_000, 10_000),
      }),
    ]);

    const warnRes = evaluateCacheAndLoops(warnSession);
    expect(warnRes.cacheBustCount).toBe(1);
    expect(warnRes.findings[0]?.rule).toBe("CACHE_BUST_PREFIX");
    expect(warnRes.findings[0]?.severity).toBe("warning");

    // Critical (>= 20,000 surge)
    const critSession = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 35_000, 400),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:01:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 8_000, 25_000),
      }),
    ]);

    const critRes = evaluateCacheAndLoops(critSession);
    expect(critRes.cacheBustCount).toBe(1);
    expect(critRes.findings[0]?.rule).toBe("CACHE_BUST_PREFIX");
    expect(critRes.findings[0]?.severity).toBe("critical");
  });

  test("detects CACHE_BUST_PREFIX parity on inclusive-cached providers via uncachedInput surge and explicit compaction events", () => {
    // Inclusive-cached (Codex / Gemini) uncachedInput surge >= 20,000 -> critical
    const inclusiveSession = makeSession(
      [
        makeTurn(0, "assistant", {
          timestamp: "2026-12-31T10:00:00.000Z",
          model: "gpt-5-codex",
          usage: inclusiveUsage(1_000, 30_000),
        }),
        makeTurn(1, "assistant", {
          timestamp: "2026-12-31T10:00:30.000Z",
          model: "gpt-5-codex",
          usage: inclusiveUsage(24_000, 6_000),
        }),
      ],
      { format: "codex-cli" },
    );

    const incRes = evaluateCacheAndLoops(inclusiveSession);
    expect(incRes.cacheBustCount).toBe(1);
    expect(incRes.findings[0]?.rule).toBe("CACHE_BUST_PREFIX");
    expect(incRes.findings[0]?.severity).toBe("critical");

    // Explicit compaction event even when timestamps are missing and prior cacheRead < 1000
    const compactSession = makeSession(
      [
        makeTurn(0, "assistant", {
          model: "gpt-5-codex",
          usage: inclusiveUsage(500, 200),
        }),
        makeTurn(1, "compaction", {
          isCompaction: true,
          textSummary: "Context compacted",
        }),
        makeTurn(2, "assistant", {
          model: "gpt-5-codex",
          usage: inclusiveUsage(22_000, 0),
        }),
      ],
      { format: "codex-cli" },
    );

    const compRes = evaluateCacheAndLoops(compactSession);
    expect(compRes.cacheBustCount).toBe(1);
    expect(compRes.findings[0]?.rule).toBe("CACHE_BUST_PREFIX");
    expect(compRes.findings[0]?.severity).toBe("critical");
  });

  test("skips cache-drop alerts when prior cacheRead < 1000 tokens or timestamps are missing", () => {
    // Cold start: prior cacheRead = 500 (< 1000)
    const coldStart = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(400, 500, 500),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:10:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(400, 0, 25_000),
      }),
    ]);

    const coldRes = evaluateCacheAndLoops(coldStart);
    expect(coldRes.findings).toHaveLength(0);
    expect(coldRes.cacheBustCount).toBe(0);

    // Missing timestamps: skips TTL and non-compaction prefix busts cleanly without NaN
    const noTimestamps = makeSession([
      makeTurn(0, "assistant", {
        model: "claude-sonnet-4-5",
        usage: additiveUsage(400, 25_000, 500),
      }),
      makeTurn(1, "assistant", {
        model: "claude-sonnet-4-5",
        usage: additiveUsage(400, 1_000, 24_000),
      }),
    ]);

    const noTsRes = evaluateCacheAndLoops(noTimestamps);
    expect(noTsRes.findings).toHaveLength(0);
    expect(noTsRes.cacheBustCount).toBe(0);
    expect(noTsRes.turnGapsMs.size).toBe(0);
  });

  test("detects MODEL_SWITCH_BUST, RETRY_SPIRAL (3 consecutive failures or identical failing command without edit), and REDUNDANT_FILE_READ (3+ unmodified reads)", () => {
    const session = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 20_000, 200),
        toolCalls: [makeRead("r1", "src/app.ts")],
        toolOutcomes: [makeOutcome("r1", "pass", 0)],
      }),
      // Model switch with >40% cacheRead drop -> warning MODEL_SWITCH_BUST
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:00:20.000Z",
        model: "claude-opus-4-6",
        usage: additiveUsage(200, 8_000, 200),
        toolCalls: [
          makeRead("r2", "src/app.ts"),
          makeShell("s1", "npm test -- --token=sk-secret1234567890abcd"),
        ],
        toolOutcomes: [
          makeOutcome("r2", "pass", 0),
          makeOutcome("s1", "fail", 1, "FAIL with Bearer supersecret12345"),
        ],
      }),
      // 3rd unmodified read of src/app.ts + 2nd & 3rd consecutive failure -> REDUNDANT_FILE_READ + RETRY_SPIRAL
      makeTurn(2, "assistant", {
        timestamp: "2026-12-31T10:00:40.000Z",
        model: "claude-opus-4-6",
        usage: additiveUsage(200, 8_000, 200),
        toolCalls: [
          makeRead("r3", "src/app.ts"),
          makeShell("s2", "npm test -- --token=sk-secret1234567890abcd"),
          makeShell("s3", "npm test -- --token=sk-secret1234567890abcd"),
        ],
        toolOutcomes: [
          makeOutcome("r3", "pass", 0),
          makeOutcome("s2", "fail", 1, "FAIL again"),
          makeOutcome("s3", "fail", 1, "FAIL third time"),
        ],
      }),
      // Edit resets read streak; 2 more reads after edit should NOT trigger another REDUNDANT_FILE_READ
      makeTurn(3, "assistant", {
        timestamp: "2026-12-31T10:01:00.000Z",
        model: "claude-opus-4-6",
        usage: additiveUsage(200, 8_000, 200),
        toolCalls: [
          makeEdit("e1", "src/app.ts"),
          makeRead("r4", "src/app.ts"),
          makeRead("r5", "src/app.ts"),
        ],
        toolOutcomes: [
          makeOutcome("e1", "pass", 0),
          makeOutcome("r4", "pass", 0),
          makeOutcome("r5", "pass", 0),
        ],
      }),
    ]);

    const res = evaluateCacheAndLoops(session);

    const modelSwitch = res.findings.find((f) => f.rule === "MODEL_SWITCH_BUST");
    expect(modelSwitch).toBeDefined();
    expect(modelSwitch?.severity).toBe("warning");

    const retrySpirals = res.findings.filter((f) => f.rule === "RETRY_SPIRAL");
    expect(retrySpirals.length).toBeGreaterThanOrEqual(1);
    expect(res.retrySpiralCount).toBe(retrySpirals.length);
    expect(retrySpirals[0]?.severity).toBe("warning");
    // Verify secrets are redacted in evidence lines
    expect(retrySpirals[0]?.evidence.join(" ")).not.toContain("sk-secret1234567890abcd");
    expect(retrySpirals[0]?.evidence.join(" ")).not.toContain("supersecret12345");

    const redundantReads = res.findings.filter((f) => f.rule === "REDUNDANT_FILE_READ");
    expect(redundantReads).toHaveLength(1);
    expect(redundantReads[0]?.severity).toBe("info");
    expect(redundantReads[0]?.evidence.join(" ")).toContain("src/app.ts");
  });

  test("excludes info-only MODEL_SWITCH_BUST from cacheBustCount and deduplicates same-turn model switch + TTL bust", () => {
    // Info-only model switch (no >40% cacheRead drop) -> cacheBustCount stays 0
    const infoSwitchSession = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 20_000, 200),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:00:20.000Z",
        model: "claude-opus-4-6",
        usage: additiveUsage(200, 18_000, 200),
      }),
    ]);

    const infoRes = evaluateCacheAndLoops(infoSwitchSession);
    expect(infoRes.findings).toHaveLength(1);
    expect(infoRes.findings[0]?.rule).toBe("MODEL_SWITCH_BUST");
    expect(infoRes.findings[0]?.severity).toBe("info");
    expect(infoRes.cacheBustCount).toBe(0);

    // Same-turn model switch + TTL bust -> emits both findings, counts as 1 distinct bust turn
    const combinedSession = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        usage: additiveUsage(200, 20_000, 200),
      }),
      makeTurn(1, "assistant", {
        timestamp: "2026-12-31T10:07:00.000Z",
        model: "claude-opus-4-6",
        usage: additiveUsage(200, 2_000, 18_000),
      }),
    ]);

    const combinedRes = evaluateCacheAndLoops(combinedSession);
    expect(combinedRes.findings.some((f) => f.rule === "CACHE_BUST_TTL")).toBe(true);
    expect(
      combinedRes.findings.some((f) => f.rule === "MODEL_SWITCH_BUST" && f.severity === "warning"),
    ).toBe(true);
    expect(combinedRes.cacheBustCount).toBe(1);
  });

  test("does not emit RETRY_SPIRAL when 3 failed calls of the same command are separated by passing runs", () => {
    const session = makeSession([
      makeTurn(0, "assistant", {
        timestamp: "2026-12-31T10:00:00.000Z",
        model: "claude-sonnet-4-5",
        toolCalls: [
          makeShell("s1", "npm test"),
          makeShell("s2", "npm test"),
          makeShell("s3", "npm test"),
          makeShell("s4", "npm test"),
          makeShell("s5", "npm test"),
        ],
        toolOutcomes: [
          makeOutcome("s1", "fail", 1, "FAIL 1"),
          makeOutcome("s2", "pass", 0, "PASS 1"),
          makeOutcome("s3", "fail", 1, "FAIL 2"),
          makeOutcome("s4", "pass", 0, "PASS 2"),
          makeOutcome("s5", "fail", 1, "FAIL 3"),
        ],
      }),
    ]);

    const res = evaluateCacheAndLoops(session);
    expect(res.findings.filter((f) => f.rule === "RETRY_SPIRAL")).toHaveLength(0);
    expect(res.retrySpiralCount).toBe(0);
  });
});
