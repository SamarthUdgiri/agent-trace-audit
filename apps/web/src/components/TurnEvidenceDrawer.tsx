import type { AuditFinding, TimelineEntry } from "@agent-trace-audit/core";
import { forwardRef } from "react";
import { formatDurationMs, formatTimeOnly, formatTokens, severityStyles } from "../lib/format.ts";

interface TurnEvidenceDrawerProps {
  timeline: TimelineEntry[];
  findings: AuditFinding[];
  selectedTurnIndex: number | null;
  onSelectTurn: (turnIndex: number) => void;
}

export const TurnEvidenceDrawer = forwardRef<HTMLElement, TurnEvidenceDrawerProps>(
  function TurnEvidenceDrawer({ timeline, findings, selectedTurnIndex, onSelectTurn }, ref) {
    const currentIdx =
      selectedTurnIndex !== null
        ? timeline.findIndex((t) => t.turnIndex === selectedTurnIndex)
        : -1;
    const entry = currentIdx >= 0 ? timeline[currentIdx] : (timeline[0] ?? null);

    if (!entry) {
      return (
        <aside
          ref={ref}
          data-testid="turn-evidence-drawer"
          className="rounded border border-slate-200 bg-white p-4 text-xs text-slate-500"
        >
          No turn evidence available.
        </aside>
      );
    }

    const activePos = currentIdx >= 0 ? currentIdx : 0;
    const prevTurn = activePos > 0 ? timeline[activePos - 1] : null;
    const nextTurn = activePos < timeline.length - 1 ? timeline[activePos + 1] : null;

    const turnFindings = findings.filter(
      (f) => f.turnIndex === entry.turnIndex || f.relatedTurnIndices.includes(entry.turnIndex),
    );
    const totalInput = entry.uncachedInput + entry.cacheWrite + entry.cacheRead;

    return (
      <aside
        ref={ref}
        data-testid="turn-evidence-drawer"
        aria-label="Turn evidence drawer"
        className="flex flex-col rounded border border-slate-200 bg-white"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                Turn #{entry.turnIndex}
              </h2>
              {entry.isCompaction && (
                <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                  COMPACTION
                </span>
              )}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
              {entry.model ?? "unknown model"} · {formatTimeOnly(entry.timestamp)} · gap{" "}
              {formatDurationMs(entry.gapMs)}
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!prevTurn}
              onClick={() => prevTurn && onSelectTurn(prevTurn.turnIndex)}
              className="rounded border border-slate-200 px-2 py-1 font-mono text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Previous turn"
            >
              ←
            </button>
            <button
              type="button"
              disabled={!nextTurn}
              onClick={() => nextTurn && onSelectTurn(nextTurn.turnIndex)}
              className="rounded border border-slate-200 px-2 py-1 font-mono text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Next turn"
            >
              →
            </button>
          </div>
        </div>

        <div className="space-y-4 p-4">
          {/* Normalized token breakdown */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Normalized Token Breakdown
            </h3>
            <dl className="mt-2 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
              <div className="rounded border border-slate-100 bg-slate-50 px-2.5 py-2">
                <dt className="text-[10px] uppercase text-slate-500">Uncached</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {formatTokens(entry.uncachedInput)}
                </dd>
              </div>
              <div className="rounded border border-slate-100 bg-slate-50 px-2.5 py-2">
                <dt className="text-[10px] uppercase text-slate-500">Cache Write</dt>
                <dd className="mt-0.5 font-semibold text-amber-700">
                  {formatTokens(entry.cacheWrite)}
                </dd>
              </div>
              <div className="rounded border border-slate-100 bg-slate-50 px-2.5 py-2">
                <dt className="text-[10px] uppercase text-slate-500">Cache Read</dt>
                <dd className="mt-0.5 font-semibold text-emerald-700">
                  {formatTokens(entry.cacheRead)}
                </dd>
              </div>
              <div className="rounded border border-slate-100 bg-slate-50 px-2.5 py-2">
                <dt className="text-[10px] uppercase text-slate-500">Output</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {formatTokens(entry.output)}
                </dd>
              </div>
            </dl>
            <div className="mt-1.5 font-mono text-[11px] tabular-nums text-slate-500">
              Total Input: {totalInput.toLocaleString("en-US")} tokens
            </div>
          </div>

          {/* Edited paths */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Code / File Edits ({entry.editPaths.length})
            </h3>
            {entry.editPaths.length === 0 ? (
              <p className="mt-1 text-xs text-slate-400">No file mutations on this turn.</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {entry.editPaths.map((p) => (
                  <li
                    key={p}
                    className="rounded border border-blue-100 bg-blue-50/60 px-2 py-1 font-mono text-xs text-blue-900"
                  >
                    {p}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Verification commands */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Verification Runs ({entry.verifications.length})
            </h3>
            {entry.verifications.length === 0 ? (
              <p className="mt-1 text-xs text-slate-400">No verification commands on this turn.</p>
            ) : (
              <ul className="mt-1.5 space-y-1.5">
                {entry.verifications.map((v) => {
                  const statusTone =
                    v.status === "pass"
                      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                      : v.status === "fail"
                        ? "bg-rose-50 text-rose-800 border-rose-200"
                        : "bg-sky-50 text-sky-800 border-sky-200";
                  return (
                    <li
                      key={v.invocationId}
                      className="rounded border border-slate-200 bg-slate-50 px-2.5 py-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${statusTone}`}
                        >
                          {v.status}
                        </span>
                        <div className="flex items-center gap-1 font-mono text-[10px] text-slate-600">
                          {v.categories.map((cat) => (
                            <span
                              key={cat}
                              className="rounded bg-white px-1.5 py-0.5 border border-slate-200"
                            >
                              {cat}
                            </span>
                          ))}
                          {v.isScopedTarget && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800 border border-amber-200">
                              scoped
                            </span>
                          )}
                        </div>
                      </div>
                      {v.command && (
                        <div className="mt-1.5 break-all font-mono text-xs text-slate-800">
                          $ {v.command}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Completion claims */}
          {entry.claimCategories.length > 0 && (
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Completion Claims
              </h3>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {entry.claimCategories.map((cat) => (
                  <span
                    key={cat}
                    className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono text-xs text-amber-900"
                  >
                    claimed: {cat}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Related findings & redacted evidence */}
          <div>
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Turn Findings &amp; Redacted Evidence ({turnFindings.length})
            </h3>
            {turnFindings.length === 0 ? (
              <p className="mt-1 text-xs text-slate-400">No findings tied to this turn.</p>
            ) : (
              <ul className="mt-1.5 space-y-2">
                {turnFindings.map((finding) => (
                  <li
                    key={finding.id}
                    className="rounded border border-slate-200 bg-slate-50/70 p-2.5"
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${severityStyles(finding.severity)}`}
                      >
                        {finding.severity}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        {finding.rule}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-700">{finding.detail}</p>
                    {finding.evidence.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {finding.evidence.map((line, i) => (
                          <li
                            key={i}
                            className="break-all rounded bg-white px-2 py-1 font-mono text-[11px] text-slate-700 border border-slate-200"
                          >
                            {line}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </aside>
    );
  },
);
