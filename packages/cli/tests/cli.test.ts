import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { DEMO_SCENARIOS, type AuditReport, type BatchAuditReport } from "@agent-trace-audit/core";
import { renderHtmlReport } from "../src/html-report.js";
import { runCli, type CliIo } from "../src/runner.js";

const tempDirs: string[] = [];

const MINIMAL_TEMPLATE_HTML = [
  "<!doctype html>",
  "<html>",
  "<head><title>Audit Report</title></head>",
  "<body>",
  '<div id="root"></div>',
  '<script id="__AUDIT_DATA__" type="application/json">__AUDIT_DATA_PLACEHOLDER__</script>',
  "</body>",
  "</html>",
].join("\n");

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ata-cli-"));
  tempDirs.push(dir);
  return dir;
}

function createCaptureIo(embeddedTemplateHtml = MINIMAL_TEMPLATE_HTML): {
  io: CliIo;
  getStdout: () => string;
  getStderr: () => string;
} {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout(text: string) {
        stdout += text;
      },
      stderr(text: string) {
        stderr += text;
      },
      embeddedTemplateHtml,
    },
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("CLI commands", () => {
  test("demo command runs all 3 scenarios and outputs valid JSON matching schemaVersion 1.0.0", async () => {
    for (const scenario of DEMO_SCENARIOS) {
      const cap = createCaptureIo();
      const code = await runCli(["demo", scenario.id, "--output", "json"], cap.io);
      expect(code).toBe(0);
      expect(cap.getStderr()).toBe("");
      const parsed = JSON.parse(cap.getStdout()) as AuditReport;
      expect(parsed.schemaVersion).toBe("1.0.0");
      expect(parsed.session.format).toBe(scenario.format);
      expect(parsed.timeline.length).toBeGreaterThan(0);
    }
  });

  test("audit command on single file supports --output markdown/json and --html standalone export", async () => {
    const dir = await makeTempDir();
    const tracePath = path.join(dir, "xss-secret.jsonl");
    const htmlPath = path.join(dir, "report.html");

    const claudeLines = [
      JSON.stringify({
        type: "user",
        sessionId: "sess-xss",
        timestamp: "2026-12-31T10:00:00.000Z",
        message: { role: "user", content: "Edit file" },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "sess-xss",
        timestamp: "2026-12-31T10:00:05.000Z",
        message: {
          model: "claude-sonnet-4-5",
          usage: {
            input_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 0,
            output_tokens: 50,
          },
          content: [
            {
              type: "tool_use",
              id: "tu-1",
              name: "Edit",
              input: { file_path: "src/app.ts" },
            },
            {
              type: "tool_use",
              id: "tu-2",
              name: "Bash",
              input: {
                command:
                  "TOKEN=sk-proj-secret12345678901234567890 echo '</script><img src=x onerror=alert(1)>'",
              },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        sessionId: "sess-xss",
        timestamp: "2026-12-31T10:00:06.000Z",
        message: {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "tu-1", is_error: false, content: "ok" },
            {
              type: "tool_result",
              tool_use_id: "tu-2",
              is_error: false,
              exitCode: 0,
              content:
                "done </script><img src=x onerror=alert(1)> sk-proj-secret12345678901234567890 \u2028\u2029",
            },
          ],
        },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "sess-xss",
        timestamp: "2026-12-31T10:00:10.000Z",
        message: {
          model: "claude-sonnet-4-5",
          usage: {
            input_tokens: 80,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 1000,
            output_tokens: 40,
          },
          content: [
            {
              type: "text",
              text: "Updated src/app.ts with </script><img src=x onerror=alert(1)> and sk-proj-secret12345678901234567890 \u2028\u2029",
            },
          ],
        },
      }),
    ];
    await writeFile(tracePath, claudeLines.join("\n"), "utf8");

    // Markdown output
    const mdCap = createCaptureIo();
    const mdCode = await runCli(["audit", tracePath, "--output", "markdown"], mdCap.io);
    expect(mdCode).toBe(0);
    expect(mdCap.getStdout()).toContain("# Trace Audit:");
    expect(mdCap.getStdout()).toContain("FAKE_DONE");

    // JSON + standalone HTML export
    const jsonCap = createCaptureIo();
    const jsonCode = await runCli(
      ["audit", tracePath, "--output", "json", "--html", htmlPath],
      jsonCap.io,
    );
    expect(jsonCode).toBe(0);
    const report = JSON.parse(jsonCap.getStdout()) as AuditReport;
    expect(report.schemaVersion).toBe("1.0.0");
    expect(report.verdict).toBe("FAKE_DONE");

    const html = await readFile(htmlPath, "utf8");
    expect(html).not.toContain("</script><img src=x onerror=alert(1)>");
    expect(html).not.toContain("sk-proj-secret12345678901234567890");
    expect(html).not.toContain("\u2028");
    expect(html).not.toContain("\u2029");
    expect(html).toContain("\\u003c/script\\u003e");
    expect(html).not.toContain("__AUDIT_DATA_PLACEHOLDER__");

    const match = html.match(
      /<script id="__AUDIT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
    );
    expect(match).not.toBeNull();
    const embedded = JSON.parse(match![1]!) as AuditReport;
    expect(embedded.verdict).toBe("FAKE_DONE");
  });

  test("audit command on directory recurses max depth 5, skips node_modules and non-trace/unreadable files into skippedFiles[], and emits BatchAuditReport", async () => {
    const dir = await makeTempDir();
    const healthy = DEMO_SCENARIOS.find((s) => s.id === "healthy-verified")!;
    const fakeDone = DEMO_SCENARIOS.find((s) => s.id === "fake-done-unverified")!;

    // Valid at root (depth 0)
    await writeFile(path.join(dir, "healthy.json"), healthy.rawContent, "utf8");

    // Valid at depth 5 (d1/d2/d3/d4/d5/fake.jsonl)
    const depth5Dir = path.join(dir, "d1", "d2", "d3", "d4", "d5");
    await mkdir(depth5Dir, { recursive: true });
    await writeFile(path.join(depth5Dir, "fake.jsonl"), fakeDone.rawContent, "utf8");

    // Depth 6 (beyond MAX_DEPTH=5) -> should NOT be scanned
    const depth6Dir = path.join(depth5Dir, "d6");
    await mkdir(depth6Dir, { recursive: true });
    await writeFile(path.join(depth6Dir, "too-deep.json"), healthy.rawContent, "utf8");

    // node_modules and .git -> must be skipped completely
    const nmDir = path.join(dir, "node_modules", "pkg");
    await mkdir(nmDir, { recursive: true });
    await writeFile(path.join(nmDir, "ignored.json"), healthy.rawContent, "utf8");
    const gitDir = path.join(dir, ".git", "logs");
    await mkdir(gitDir, { recursive: true });
    await writeFile(path.join(gitDir, "ignored.jsonl"), fakeDone.rawContent, "utf8");

    // Non-trace file -> recorded in skippedFiles[]
    await writeFile(path.join(dir, "notes.txt"), "not a trace file", "utf8");
    await writeFile(path.join(dir, "broken.json"), "{not valid json", "utf8");

    const cap = createCaptureIo();
    const code = await runCli(["audit", dir, "--output", "json"], cap.io);
    expect(code).toBe(0);

    const batch = JSON.parse(cap.getStdout()) as BatchAuditReport;
    expect(batch.schemaVersion).toBe("1.0.0");
    expect(batch.summary.total).toBe(2);
    expect(batch.summary.verified).toBe(1);
    expect(batch.summary.fakeDone).toBe(1);
    expect(batch.skippedFiles.length).toBeGreaterThanOrEqual(2);
    expect(batch.skippedFiles.some((f) => f.path.includes("notes.txt"))).toBe(true);
    expect(batch.skippedFiles.some((f) => f.path.includes("broken.json"))).toBe(true);
    expect(batch.reports.some((r) => r.session.sourceLabel.includes("too-deep"))).toBe(false);
    expect(batch.reports.some((r) => r.session.sourceLabel.includes("ignored"))).toBe(false);
  });

  test("audit command evaluates worst-case --fail-on across batch and exits 2; exits 1 if zero valid traces or multi-session --html", async () => {
    const dir = await makeTempDir();
    const healthy = DEMO_SCENARIOS.find((s) => s.id === "healthy-verified")!;
    const fakeDone = DEMO_SCENARIOS.find((s) => s.id === "fake-done-unverified")!;

    await writeFile(path.join(dir, "healthy.json"), healthy.rawContent, "utf8");
    await writeFile(path.join(dir, "fake.jsonl"), fakeDone.rawContent, "utf8");

    // Worst-case --fail-on fake-done triggers exit 2
    const failCap = createCaptureIo();
    const failCode = await runCli(
      ["audit", dir, "--output", "json", "--fail-on", "fake-done"],
      failCap.io,
    );
    expect(failCode).toBe(2);

    // Multi-session --html exits 1
    const multiHtmlCap = createCaptureIo();
    const multiHtmlCode = await runCli(
      ["audit", dir, "--html", path.join(dir, "out.html")],
      multiHtmlCap.io,
    );
    expect(multiHtmlCode).toBe(1);
    expect(multiHtmlCap.getStderr().length).toBeGreaterThan(0);

    // Zero valid traces exits 1
    const emptyDir = await makeTempDir();
    await writeFile(path.join(emptyDir, "junk.txt"), "hello world", "utf8");
    const emptyCap = createCaptureIo();
    const emptyCode = await runCli(["audit", emptyDir, "--output", "json"], emptyCap.io);
    expect(emptyCode).toBe(1);
    expect(emptyCap.getStderr().length).toBeGreaterThan(0);

    // Invalid --verify-pattern exits 1 cleanly
    const badRegexCap = createCaptureIo();
    const badRegexCode = await runCli(
      ["audit", path.join(dir, "healthy.json"), "--verify-pattern", "[unterminated"],
      badRegexCap.io,
    );
    expect(badRegexCode).toBe(1);
    expect(badRegexCap.getStderr().length).toBeGreaterThan(0);
  });

  test("renderHtmlReport handles '$&' and '$1' inside untrusted report strings safely", () => {
    const report: AuditReport = {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-31T00:00:00.000Z",
      session: {
        id: "sess-dollar-$&-$1-$'",
        format: "claude-code",
        sourceLabel: "trace-$&-$$-$1.jsonl",
        turnCount: 0,
        models: [],
        parseWarningCount: 0,
        subagentSessionIds: [],
        uninspectedSubagentCount: 0,
      },
      verdict: "READ_ONLY",
      verdictReason: "No edits; markers $& $` $' $1 $$ preserved verbatim.",
      metrics: {
        totalInput: 0,
        uncachedInput: 0,
        cacheRead: 0,
        cacheWrite: 0,
        output: 0,
        cacheHitRate: 0,
        effectiveInputMultiplier: null,
        estimatedApiCostUsd: null,
        unpricedModels: [],
        pricingDate: "2026-12-31",
        codeEditCount: 0,
        verificationRunCount: 0,
        failedVerificationCount: 0,
        cacheBustCount: 0,
        retrySpiralCount: 0,
      },
      timeline: [],
      findings: [],
      parseWarnings: [],
      costCaveats: [],
    };

    const html = renderHtmlReport(report, MINIMAL_TEMPLATE_HTML);
    expect(html).not.toContain("__AUDIT_DATA_PLACEHOLDER__");

    const match = html.match(
      /<script id="__AUDIT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
    );
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match![1]!) as AuditReport;
    expect(parsed.session.id).toBe("sess-dollar-$&-$1-$'");
    expect(parsed.verdictReason).toBe("No edits; markers $& $` $' $1 $$ preserved verbatim.");

    // Missing placeholder tag throws
    expect(() => renderHtmlReport(report, "<html><body>no tag</body></html>")).toThrow();
  });
});
