import type { AuditFinding, AuditReport, BatchAuditReport } from "../schema.js";

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatUsd(usd: number | null): string {
  if (usd === null) {
    return "N/A (unpriced)";
  }
  return `$${usd.toFixed(4)}`;
}

function formatMultiplier(mult: number | null): string {
  if (mult === null) {
    return "N/A";
  }
  return `${mult.toFixed(2)}x`;
}

function formatFindingBlock(finding: AuditFinding): string[] {
  const lines: string[] = [
    `- **[${finding.severity.toUpperCase()}] \`${finding.rule}\`** (turn ${finding.turnIndex}): ${finding.title}`,
    `  - ${finding.detail}`,
  ];
  for (const ev of finding.evidence) {
    lines.push(`  - Evidence: \`${ev}\``);
  }
  return lines;
}

export function formatAuditMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  const { session, metrics } = report;

  lines.push(`# Trace Audit: ${session.sourceLabel} — ${report.verdict}`);
  lines.push("");
  lines.push(`- **Verdict:** \`${report.verdict}\` — ${report.verdictReason}`);
  lines.push(`- **Format:** \`${session.format}\` | **Session ID:** \`${session.id}\``);
  lines.push(
    `- **Turns:** ${session.turnCount} | **Models:** ${session.models.length > 0 ? session.models.join(", ") : "unknown"}`,
  );
  if (session.gitBranch) {
    lines.push(`- **Branch:** \`${session.gitBranch}\``);
  }
  if (session.startedAt || session.endedAt) {
    lines.push(
      `- **Window:** ${session.startedAt ?? "unknown"} -> ${session.endedAt ?? "unknown"}`,
    );
  }
  if (session.uninspectedSubagentCount > 0) {
    lines.push(
      `- **Uninspected Subagents:** ${session.uninspectedSubagentCount} (${session.subagentSessionIds.join(", ")})`,
    );
  }

  lines.push("");
  lines.push("## Metrics");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Total Input Tokens | ${formatNumber(metrics.totalInput)} |`);
  lines.push(`| Uncached Input Tokens | ${formatNumber(metrics.uncachedInput)} |`);
  lines.push(`| Cache Read Tokens | ${formatNumber(metrics.cacheRead)} |`);
  lines.push(`| Cache Write Tokens | ${formatNumber(metrics.cacheWrite)} |`);
  lines.push(`| Output Tokens | ${formatNumber(metrics.output)} |`);
  lines.push(`| Cache Hit Rate | ${formatPercent(metrics.cacheHitRate)} |`);
  lines.push(
    `| Effective Input Multiplier | ${formatMultiplier(metrics.effectiveInputMultiplier)} |`,
  );
  lines.push(
    `| API-Equivalent Cost Floor (${metrics.pricingDate}) | ${formatUsd(metrics.estimatedApiCostUsd)} |`,
  );
  lines.push(`| Code Edits | ${metrics.codeEditCount} |`);
  lines.push(
    `| Verification Runs (Failed) | ${metrics.verificationRunCount} (${metrics.failedVerificationCount}) |`,
  );
  lines.push(`| Cache Busts | ${metrics.cacheBustCount} |`);
  lines.push(`| Retry Spirals | ${metrics.retrySpiralCount} |`);

  lines.push("");
  lines.push(`## Findings (${report.findings.length})`);
  lines.push("");
  if (report.findings.length === 0) {
    lines.push("No findings.");
  } else {
    for (const finding of report.findings) {
      lines.push(...formatFindingBlock(finding));
    }
  }

  if (report.parseWarnings.length > 0) {
    lines.push("");
    lines.push(`## Parse Warnings (${report.parseWarnings.length})`);
    lines.push("");
    for (const warn of report.parseWarnings) {
      const prefix = warn.line !== undefined ? `Line ${warn.line}: ` : "";
      lines.push(`- ${prefix}${warn.reason}`);
    }
  }

  lines.push("");
  lines.push("## Cost Caveats");
  lines.push("");
  for (const caveat of report.costCaveats) {
    lines.push(`- ${caveat}`);
  }

  return lines.join("\n");
}

export function formatBatchMarkdown(batch: BatchAuditReport): string {
  const lines: string[] = [];
  const { summary } = batch;

  lines.push("# Batch Trace Audit");
  lines.push("");
  lines.push(
    "| Total | Verified | Fake Done | Partially Verified | Read Only | Inconclusive | Skipped |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  lines.push(
    `| ${summary.total} | ${summary.verified} | ${summary.fakeDone} | ${summary.partiallyVerified} | ${summary.readOnly} | ${summary.inconclusive} | ${summary.skippedCount} |`,
  );

  lines.push("");
  lines.push("## Sessions");
  lines.push("");
  if (batch.reports.length === 0) {
    lines.push("No valid sessions audited.");
  } else {
    lines.push("| Source | Format | Verdict | Findings | Cache Hit | API-Equiv Cost |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const report of batch.reports) {
      lines.push(
        `| ${report.session.sourceLabel} | ${report.session.format} | \`${report.verdict}\` | ${report.findings.length} | ${formatPercent(report.metrics.cacheHitRate)} | ${formatUsd(report.metrics.estimatedApiCostUsd)} |`,
      );
    }
  }

  if (batch.skippedFiles.length > 0) {
    lines.push("");
    lines.push(`## Skipped Files (${batch.skippedFiles.length})`);
    lines.push("");
    for (const skipped of batch.skippedFiles) {
      lines.push(`- \`${skipped.path}\`: ${skipped.reason}`);
    }
  }

  return lines.join("\n");
}
