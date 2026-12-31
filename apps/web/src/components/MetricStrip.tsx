import type { AuditReport } from "@agent-trace-audit/core";
import { formatMultiplier, formatPercent, formatTokens, formatUsd } from "../lib/format.ts";

interface MetricStripProps {
  report: AuditReport;
}

export function MetricStrip({ report }: MetricStripProps) {
  const { metrics, findings } = report;
  const criticalCount = findings.filter((f) => f.severity === "critical").length;
  const warningCount = findings.filter((f) => f.severity === "warning").length;
  const infoCount = findings.filter((f) => f.severity === "info").length;

  return (
    <section
      aria-label="Key metrics"
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
    >
      <div className="rounded border border-slate-200 bg-white p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          Total Input
        </div>
        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
          {formatTokens(metrics.totalInput)}
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
          {formatTokens(metrics.output)} out · {formatTokens(metrics.cacheWrite)} write
        </div>
      </div>

      <div className="rounded border border-slate-200 bg-white p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          Cache Hit Rate
        </div>
        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
          {formatPercent(metrics.cacheHitRate)}
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
          {formatTokens(metrics.cacheRead)} read · {metrics.cacheBustCount} bust
          {metrics.cacheBustCount === 1 ? "" : "s"}
        </div>
      </div>

      <div className="rounded border border-slate-200 bg-white p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          Effective Multiplier
        </div>
        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
          {formatMultiplier(metrics.effectiveInputMultiplier)}
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
          {metrics.effectiveInputMultiplier === null ? "No priced turns" : "vs 1.00x uncached"}
        </div>
      </div>

      <div className="rounded border border-slate-200 bg-white p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          API-Equiv Cost Floor
        </div>
        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
          {formatUsd(metrics.estimatedApiCostUsd)}
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
          {metrics.unpricedModels.length > 0
            ? `${metrics.unpricedModels.length} unpriced model${metrics.unpricedModels.length === 1 ? "" : "s"}`
            : `Rates ${metrics.pricingDate}`}
        </div>
      </div>

      <div className="rounded border border-slate-200 bg-white p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          Edits vs Checks
        </div>
        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
          {metrics.codeEditCount} / {metrics.verificationRunCount}
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
          {metrics.failedVerificationCount > 0 ? (
            <span className="text-rose-700">
              {metrics.failedVerificationCount} failed check
              {metrics.failedVerificationCount === 1 ? "" : "s"}
            </span>
          ) : (
            "0 failed checks"
          )}
        </div>
      </div>

      <div className="rounded border border-slate-200 bg-white p-3.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
          Findings
        </div>
        <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">
          {findings.length}
        </div>
        <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
          <span className={criticalCount > 0 ? "text-rose-700 font-medium" : ""}>
            {criticalCount}C
          </span>
          {" · "}
          <span className={warningCount > 0 ? "text-amber-700 font-medium" : ""}>
            {warningCount}W
          </span>
          {" · "}
          <span>{infoCount}I</span>
        </div>
      </div>
    </section>
  );
}
