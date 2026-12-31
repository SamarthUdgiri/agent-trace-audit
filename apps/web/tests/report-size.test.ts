// @vitest-environment node
import { auditTrace, DEMO_SCENARIOS } from "@agent-trace-audit/core";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  AUDIT_DATA_PLACEHOLDER,
  AUDIT_DATA_SCRIPT_TAG,
  buildStandaloneHtml,
} from "../src/lib/export-html.ts";

const REPORT_HTML_PATH = fileURLToPath(new URL("../dist-report/report.html", import.meta.url));
const MAX_REPORT_BYTES = 358_400; // 350 KB uncompressed

describe("single-file report bundle budget", () => {
  test("dist-report/report.html exists, contains placeholder script tag exactly once, has zero external script/style URLs, and stays <= 358400 bytes", () => {
    expect(existsSync(REPORT_HTML_PATH)).toBe(true);

    const stats = statSync(REPORT_HTML_PATH);
    expect(stats.size).toBeGreaterThan(0);
    expect(stats.size).toBeLessThanOrEqual(MAX_REPORT_BYTES);

    const html = readFileSync(REPORT_HTML_PATH, "utf8");

    // Exact full script tag must appear exactly once, and the bare placeholder must not appear anywhere else (e.g. minified JS)
    expect(html.split(AUDIT_DATA_SCRIPT_TAG).length - 1).toBe(1);
    expect(html.split(AUDIT_DATA_PLACEHOLDER).length - 1).toBe(1);

    // Zero external script/style CDN references (http:, https:, or protocol-relative //)
    expect(html).not.toMatch(/<script[^>]+src=["'](?:https?:|\/\/)/i);
    expect(html).not.toMatch(/<link[^>]+href=["'](?:https?:|\/\/)/i);
  });

  test("buildStandaloneHtml injects valid JSON into the real dist-report/report.html without modifying the bundled JS", async () => {
    const templateHtml = readFileSync(REPORT_HTML_PATH, "utf8");
    const moduleScriptMatchBefore = templateHtml.match(
      /<script\s+type="module"[^>]*>[\s\S]*?<\/script>/i,
    );
    expect(moduleScriptMatchBefore).not.toBeNull();

    const scenario = DEMO_SCENARIOS.find((s) => s.id === "fake-done-unverified")!;
    const report = await auditTrace(scenario.rawContent, {
      format: scenario.format,
      sourceLabel: "real-template-$&-test.jsonl",
    });
    report.verdictReason = "Real template check with </script>, $&, and $'";

    const exportedHtml = buildStandaloneHtml(report, templateHtml);

    // Placeholder completely replaced
    expect(exportedHtml).not.toContain(AUDIT_DATA_PLACEHOLDER);

    // Bundled JS module script is byte-for-byte untouched
    const moduleScriptMatchAfter = exportedHtml.match(
      /<script\s+type="module"[^>]*>[\s\S]*?<\/script>/i,
    );
    expect(moduleScriptMatchAfter?.[0]).toBe(moduleScriptMatchBefore?.[0]);

    // Data script tag parses cleanly back to the exact report
    const dataTagMatch = exportedHtml.match(
      /<script id="__AUDIT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
    );
    expect(dataTagMatch).not.toBeNull();
    const parsed = JSON.parse(dataTagMatch![1]!) as typeof report;
    expect(parsed.verdict).toBe(report.verdict);
    expect(parsed.verdictReason).toBe(report.verdictReason);
    expect(parsed.findings.length).toBe(report.findings.length);
  });
});
