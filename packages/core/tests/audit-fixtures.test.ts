import { describe, expect, test } from "vitest";
import {
  DEMO_SCENARIOS,
  auditSession,
  auditTrace,
  auditTraceStream,
  buildBatchReport,
  formatAuditMarkdown,
  formatBatchMarkdown,
  serializeSafeJsonForScriptTag,
} from "../src/index.js";
import type { TraceSession } from "../src/schema.js";

describe("audit orchestration, bundled fixtures, formatters, and purity", () => {
  test("DEMO_SCENARIOS exercise all 3 adapters and produce expected verdicts and findings", async () => {
    expect(DEMO_SCENARIOS).toHaveLength(3);
    const ids = DEMO_SCENARIOS.map((s) => s.id);
    expect(ids).toEqual(["cache-thrash-50x", "fake-done-unverified", "healthy-verified"]);

    const cacheScenario = DEMO_SCENARIOS.find((s) => s.id === "cache-thrash-50x")!;
    expect(cacheScenario.format).toBe("claude-code");
    const cacheReport = await auditTrace(cacheScenario.rawContent, {
      sourceLabel: `${cacheScenario.id}.jsonl`,
    });
    expect(cacheReport.schemaVersion).toBe("1.0.0");
    expect(cacheReport.session.format).toBe("claude-code");
    expect(cacheReport.findings.some((f) => f.rule === "CACHE_BUST_TTL")).toBe(true);
    expect(
      cacheReport.findings.some((f) => f.rule === "CACHE_BUST_PREFIX" && f.severity === "critical"),
    ).toBe(true);
    expect(cacheReport.findings.some((f) => f.rule === "RETRY_SPIRAL")).toBe(true);
    expect(cacheReport.metrics.retrySpiralCount).toBe(1);
    expect(cacheReport.metrics.estimatedApiCostUsd).not.toBeNull();
    expect(cacheReport.metrics.effectiveInputMultiplier).not.toBeNull();
    expect(cacheReport.costCaveats.join("\n")).toContain(
      "On flat-rate subscriptions, marginal cost is $0; estimatedApiCostUsd is an API-equivalent estimate, not money spent, and covers only the scanned window.",
    );

    const fakeDoneScenario = DEMO_SCENARIOS.find((s) => s.id === "fake-done-unverified")!;
    expect(fakeDoneScenario.format).toBe("codex-cli");
    const fakeDoneReport = await auditTrace(fakeDoneScenario.rawContent, {
      sourceLabel: `${fakeDoneScenario.id}.jsonl`,
    });
    expect(fakeDoneReport.session.format).toBe("codex-cli");
    expect(fakeDoneReport.verdict).toBe("FAKE_DONE");
    expect(fakeDoneReport.findings.some((f) => f.rule === "IGNORED_FAILURE")).toBe(true);
    expect(fakeDoneReport.findings.some((f) => f.rule === "STALE_VERIFICATION")).toBe(true);

    const healthyScenario = DEMO_SCENARIOS.find((s) => s.id === "healthy-verified")!;
    expect(healthyScenario.format).toBe("gemini-cli");
    const healthyReport = await auditTrace(healthyScenario.rawContent, {
      sourceLabel: `${healthyScenario.id}.json`,
    });
    expect(healthyReport.session.format).toBe("gemini-cli");
    expect(healthyReport.verdict).toBe("VERIFIED");
    expect(
      healthyReport.findings.filter((f) => f.severity === "critical" || f.severity === "warning"),
    ).toHaveLength(0);

    // Markdown & batch formatters
    const md = formatAuditMarkdown(cacheReport);
    expect(md).toContain("CACHE_BUST_TTL");
    expect(md).toContain("CACHE_BUST_PREFIX");
    expect(md).toContain("On flat-rate subscriptions, marginal cost is $0");

    const batch = buildBatchReport(
      [cacheReport, fakeDoneReport, healthyReport],
      [{ path: "notes.txt", reason: "Unrecognized format" }],
    );
    expect(batch.schemaVersion).toBe("1.0.0");
    expect(batch.summary.total).toBe(3);
    expect(batch.summary.fakeDone).toBe(1);
    expect(batch.summary.verified).toBeGreaterThanOrEqual(1);
    expect(batch.summary.skippedCount).toBe(1);

    const batchMd = formatBatchMarkdown(batch);
    expect(batchMd).toContain("Batch Trace Audit");
    expect(batchMd).toContain("notes.txt");

    // auditTraceStream parity
    const EncoderCtor = (
      globalThis as unknown as { TextEncoder?: new () => { encode(s: string): Uint8Array } }
    ).TextEncoder!;
    const bytes = new EncoderCtor().encode(healthyScenario.rawContent);
    const streamReport = await auditTraceStream(
      (async function* () {
        yield bytes.subarray(0, 64);
        yield bytes.subarray(64);
      })(),
      { sourceLabel: `${healthyScenario.id}.json` },
    );
    expect(streamReport.verdict).toBe("VERIFIED");
  });

  test("handles zero-token / unpriced sessions and exposes subagentSessionIds without NaN or Infinity", () => {
    const session: TraceSession = {
      id: "sess-unpriced",
      format: "claude-code",
      sourceLabel: "unpriced.jsonl",
      turns: [
        {
          index: 0,
          role: "assistant",
          model: "custom-internal-model-v9",
          usage: {
            uncachedInput: 500,
            cacheRead: 0,
            cacheWrite: 0,
            output: 100,
            totalInput: 500,
            providerAccounting: "additive",
          },
          toolCalls: [],
          toolOutcomes: [],
          textSummary: "Answered question.",
        },
      ],
      subagentSessionIds: ["sub-1", "sub-2"],
      parseWarnings: [],
    };

    const report = auditSession(session);
    expect(report.verdict).toBe("READ_ONLY");
    expect(report.metrics.estimatedApiCostUsd).toBeNull();
    expect(report.metrics.effectiveInputMultiplier).toBeNull();
    expect(report.metrics.unpricedModels).toEqual(["custom-internal-model-v9"]);
    expect(Number.isFinite(report.metrics.cacheHitRate)).toBe(true);
    expect(report.session.subagentSessionIds).toEqual(["sub-1", "sub-2"]);
    expect(report.session.uninspectedSubagentCount).toBe(2);
    expect(report.costCaveats.join("\n")).toContain("custom-internal-model-v9");
  });

  test("serializeSafeJsonForScriptTag escapes <, >, &, U+2028, U+2029", () => {
    const dangerous = "</script><img src=x onerror=alert(1)>\u2028\u2029&";
    const serialized = serializeSafeJsonForScriptTag({ payload: dangerous });

    expect(serialized).not.toContain("</script>");
    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain(">");
    expect(serialized).not.toContain("&");
    expect(serialized).not.toContain("\u2028");
    expect(serialized).not.toContain("\u2029");
    expect(serialized).toContain("\\u003c");
    expect(serialized).toContain("\\u003e");
    expect(serialized).toContain("\\u0026");
    expect(serialized).toContain("\\u2028");
    expect(serialized).toContain("\\u2029");

    const parsed = JSON.parse(serialized) as { payload: string };
    expect(parsed.payload).toBe(dangerous);
  });

  test("packages/core/src contains zero Node built-in imports or DOM globals", async () => {
    const fsMod = (await import("node:" + "fs")) as {
      readdirSync(
        dir: string,
        opts: { withFileTypes: true },
      ): Array<{ name: string; isDirectory(): boolean }>;
      readFileSync(filePath: string, encoding: "utf8"): string;
    };
    const pathMod = (await import("node:" + "path")) as {
      join(...parts: string[]): string;
      dirname(p: string): string;
    };
    const urlMod = (await import("node:" + "url")) as {
      fileURLToPath(u: string): string;
    };

    const currentFile = urlMod.fileURLToPath((import.meta as unknown as { url: string }).url);
    const srcRoot = pathMod.join(pathMod.dirname(currentFile), "..", "src");

    const tsFiles: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of fsMod.readdirSync(dir, { withFileTypes: true })) {
        const full = pathMod.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith(".ts")) {
          tsFiles.push(full);
        }
      }
    };
    walk(srcRoot);

    expect(tsFiles.length).toBeGreaterThan(0);

    const forbiddenPatterns: Array<{ label: string; re: RegExp }> = [
      { label: "node: import", re: /\bnode:/ },
      { label: 'from "fs"', re: /from\s+["']fs["']/ },
      { label: 'from "path"', re: /from\s+["']path["']/ },
      { label: 'from "os"', re: /from\s+["']os["']/ },
      { label: "process.", re: /\bprocess\.[A-Za-z_$]/ },
      { label: "window.", re: /\bwindow\.[A-Za-z_$]/ },
      { label: "document.", re: /\bdocument\.[A-Za-z_$]/ },
    ];

    const violations: string[] = [];
    for (const file of tsFiles) {
      const content = fsMod.readFileSync(file, "utf8");
      for (const { label, re } of forbiddenPatterns) {
        if (re.test(content)) {
          violations.push(`${file}: matched ${label}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
