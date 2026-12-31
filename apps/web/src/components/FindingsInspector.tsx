import type { AuditEngine, AuditFinding, AuditSeverity } from "@agent-trace-audit/core";
import { useMemo, useState } from "react";
import { severityStyles } from "../lib/format.ts";

interface FindingsInspectorProps {
  findings: AuditFinding[];
  selectedTurnIndex: number | null;
  onSelectTurn: (turnIndex: number) => void;
}

type EngineFilter = "all" | AuditEngine;
type SeverityFilter = "all" | AuditSeverity;
type SortMode = "severity" | "turn";

const SEVERITY_RANK: Record<AuditSeverity, number> = {
  critical: 0,
  warning: 1,
  info: 2,
};

export function FindingsInspector({
  findings,
  selectedTurnIndex,
  onSelectTurn,
}: FindingsInspectorProps) {
  const [engineFilter, setEngineFilter] = useState<EngineFilter>("all");
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>("all");
  const [sortMode, setSortMode] = useState<SortMode>("severity");

  const filtered = useMemo(() => {
    const items = findings.filter((f) => {
      if (engineFilter !== "all" && f.engine !== engineFilter) {
        return false;
      }
      if (severityFilter !== "all" && f.severity !== severityFilter) {
        return false;
      }
      return true;
    });

    return [...items].sort((a, b) => {
      if (sortMode === "severity") {
        const diff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
        if (diff !== 0) {
          return diff;
        }
        return a.turnIndex - b.turnIndex;
      }
      return a.turnIndex - b.turnIndex;
    });
  }, [findings, engineFilter, severityFilter, sortMode]);

  const chipClass = (active: boolean) =>
    `rounded border px-2.5 py-1 text-xs font-medium transition ${
      active
        ? "border-slate-900 bg-slate-900 text-white"
        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
    }`;

  return (
    <section
      data-testid="findings-inspector"
      aria-label="Findings inspector"
      className="flex flex-col rounded border border-slate-200 bg-white"
    >
      <div className="border-b border-slate-200 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Findings Inspector{" "}
            <span className="font-mono text-xs font-normal text-slate-500">
              ({filtered.length}/{findings.length})
            </span>
          </h2>
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-slate-500">Sort:</span>
            <button
              type="button"
              aria-pressed={sortMode === "severity"}
              onClick={() => setSortMode("severity")}
              className={chipClass(sortMode === "severity")}
            >
              Severity
            </button>
            <button
              type="button"
              aria-pressed={sortMode === "turn"}
              onClick={() => setSortMode("turn")}
              className={chipClass(sortMode === "turn")}
            >
              Turn
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={engineFilter === "all" && severityFilter === "all"}
            onClick={() => {
              setEngineFilter("all");
              setSeverityFilter("all");
            }}
            className={chipClass(engineFilter === "all" && severityFilter === "all")}
          >
            All
          </button>
          <button
            type="button"
            aria-pressed={engineFilter === "verification"}
            onClick={() =>
              setEngineFilter(engineFilter === "verification" ? "all" : "verification")
            }
            className={chipClass(engineFilter === "verification")}
          >
            Verification
          </button>
          <button
            type="button"
            aria-pressed={engineFilter === "cache"}
            onClick={() => setEngineFilter(engineFilter === "cache" ? "all" : "cache")}
            className={chipClass(engineFilter === "cache")}
          >
            Cache & Loops
          </button>

          <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden="true" />

          <button
            type="button"
            aria-pressed={severityFilter === "critical"}
            onClick={() => setSeverityFilter(severityFilter === "critical" ? "all" : "critical")}
            className={chipClass(severityFilter === "critical")}
          >
            Critical
          </button>
          <button
            type="button"
            aria-pressed={severityFilter === "warning"}
            onClick={() => setSeverityFilter(severityFilter === "warning" ? "all" : "warning")}
            className={chipClass(severityFilter === "warning")}
          >
            Warning
          </button>
          <button
            type="button"
            aria-pressed={severityFilter === "info"}
            onClick={() => setSeverityFilter(severityFilter === "info" ? "all" : "info")}
            className={chipClass(severityFilter === "info")}
          >
            Info
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div data-testid="findings-empty" className="px-4 py-10 text-center text-xs text-slate-500">
          No findings match the active filter.
        </div>
      ) : (
        <ul data-testid="findings-list" className="divide-y divide-slate-100">
          {filtered.map((finding) => {
            const isSelected = selectedTurnIndex === finding.turnIndex;
            return (
              <li key={finding.id}>
                <button
                  type="button"
                  onClick={() => onSelectTurn(finding.turnIndex)}
                  className={`block w-full px-4 py-3 text-left transition hover:bg-slate-50 ${
                    isSelected ? "bg-slate-50 ring-1 ring-inset ring-slate-300" : ""
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${severityStyles(finding.severity)}`}
                      >
                        {finding.severity}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        {finding.rule}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {finding.engine === "verification" ? "Verification" : "Cache & Loops"}
                      </span>
                    </div>
                    <span className="font-mono text-xs font-medium tabular-nums text-slate-500">
                      Turn #{finding.turnIndex} →
                    </span>
                  </div>

                  <div className="mt-1.5 text-sm font-medium text-slate-900">{finding.title}</div>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{finding.detail}</p>

                  {finding.evidence.length > 0 && (
                    <div className="mt-2 rounded bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700">
                      {finding.evidence[0]}
                    </div>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
