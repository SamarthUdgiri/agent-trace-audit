import type { AuditReport } from "@agent-trace-audit/core";
import { formatAgentName, formatTimestampShort, verdictStyles } from "../lib/format.ts";

interface VerdictHeaderProps {
  report: AuditReport;
  isEmbedded: boolean;
  isExportingHtml: boolean;
  onDownloadHtml: () => void;
  onExportJson: () => void;
}

export function VerdictHeader({
  report,
  isEmbedded,
  isExportingHtml,
  onDownloadHtml,
  onExportJson,
}: VerdictHeaderProps) {
  const styles = verdictStyles(report.verdict);
  const { session, costCaveats } = report;

  return (
    <header className={`border-b border-slate-200 bg-white border-l-4 ${styles.border}`}>
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-500">
                agent-trace-audit
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span
                data-testid="verdict-badge"
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-mono text-xs font-semibold tracking-wide ${styles.badge}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${styles.dot}`} aria-hidden="true" />
                {report.verdict}
              </span>
              <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-700">
                {formatAgentName(session.format)}
              </span>
              {session.gitBranch && (
                <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs text-slate-600">
                  branch: {session.gitBranch}
                </span>
              )}
              {session.uninspectedSubagentCount > 0 && (
                <span
                  data-testid="uninspected-subagents-badge"
                  className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs font-medium text-amber-800"
                >
                  +{session.uninspectedSubagentCount} uninspected subagent
                  {session.uninspectedSubagentCount === 1 ? "" : "s"}
                </span>
              )}
            </div>

            <h1 className="text-base font-semibold leading-snug text-slate-900 sm:text-lg">
              {report.verdictReason}
            </h1>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="font-mono text-slate-700">{session.sourceLabel}</span>
              <span className="font-mono tabular-nums">
                Window: {formatTimestampShort(session.startedAt)} →{" "}
                {formatTimestampShort(session.endedAt)}
              </span>
              <span className="font-mono tabular-nums">{session.turnCount} turns</span>
              {session.models.length > 0 && (
                <span className="font-mono text-slate-600">
                  Models: {session.models.join(", ")}
                </span>
              )}
              {session.parseWarningCount > 0 && (
                <span className="font-mono text-amber-700">
                  {session.parseWarningCount} parse warning
                  {session.parseWarningCount === 1 ? "" : "s"}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {isEmbedded ? (
              <button
                type="button"
                onClick={onExportJson}
                className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-2xs transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                <svg
                  className="h-3.5 w-3.5 text-slate-600"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M8 2v8m0 0-3-3m3 3 3-3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1" />
                </svg>
                Re-export redacted JSON
              </button>
            ) : (
              <button
                type="button"
                disabled={isExportingHtml}
                onClick={onDownloadHtml}
                className="inline-flex items-center gap-1.5 rounded border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-slate-500"
              >
                <svg
                  className="h-3.5 w-3.5"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M8 2v8m0 0-3-3m3 3 3-3M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1" />
                </svg>
                {isExportingHtml ? "Building HTML..." : "Download HTML Report"}
              </button>
            )}
          </div>
        </div>

        {costCaveats.length > 0 && (
          <div
            data-testid="cost-caveats-bar"
            className="mt-4 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Disclosure
              </span>
              {costCaveats.map((caveat, idx) => (
                <span key={idx} className="leading-relaxed">
                  {idx > 0 ? "• " : ""}
                  {caveat}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
