import type { AuditReport, DemoScenarioId } from "@agent-trace-audit/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { FindingsInspector } from "./components/FindingsInspector.tsx";
import { MetricStrip } from "./components/MetricStrip.tsx";
import { SessionTimelineSvg } from "./components/SessionTimelineSvg.tsx";
import { SourcePickerBar } from "./components/SourcePickerBar.tsx";
import { TurnEvidenceDrawer } from "./components/TurnEvidenceDrawer.tsx";
import { VerdictHeader } from "./components/VerdictHeader.tsx";
import { demoRuntime } from "./lib/demo-runtime";

const AUDIT_DATA_SENTINEL = ["__AUDIT_DATA", "PLACEHOLDER__"].join("_");

interface InitialBootState {
  isEmbedded: boolean;
  report: AuditReport | null;
  activeScenarioId: DemoScenarioId | null;
  bootError: string | null;
}

function readEmbeddedReport(): {
  found: boolean;
  report: AuditReport | null;
  error: string | null;
} {
  if (typeof document === "undefined") {
    return { found: false, report: null, error: null };
  }
  const el = document.getElementById("__AUDIT_DATA__");
  if (!el) {
    return { found: false, report: null, error: null };
  }
  const raw = (el.textContent ?? "").trim();
  if (!raw || raw === AUDIT_DATA_SENTINEL) {
    return { found: false, report: null, error: null };
  }
  try {
    const parsed = JSON.parse(raw) as AuditReport;
    if (parsed && typeof parsed === "object" && "verdict" in parsed && "timeline" in parsed) {
      return { found: true, report: parsed, error: null };
    }
    return {
      found: true,
      report: null,
      error: "Embedded audit payload is missing required fields.",
    };
  } catch (err) {
    return {
      found: true,
      report: null,
      error:
        err instanceof Error
          ? `Invalid embedded audit JSON: ${err.message}`
          : "Invalid embedded audit JSON.",
    };
  }
}

function computeInitialState(): InitialBootState {
  const embedded = readEmbeddedReport();
  if (embedded.found) {
    return {
      isEmbedded: true,
      report: embedded.report,
      activeScenarioId: null,
      bootError: embedded.error,
    };
  }

  if (__REPORT_MODE__) {
    return {
      isEmbedded: true,
      report: null,
      activeScenarioId: null,
      bootError: "No embedded audit data found in this standalone report template.",
    };
  }

  const defaultId: DemoScenarioId = demoRuntime.scenarios[0]?.id ?? "cache-thrash-50x";
  return {
    isEmbedded: false,
    report: null,
    activeScenarioId: defaultId,
    bootError: null,
  };
}

function pickInitialTurn(report: AuditReport | null): number | null {
  if (!report) {
    return null;
  }
  if (report.findings.length > 0) {
    return report.findings[0]!.turnIndex;
  }
  return report.timeline[0]?.turnIndex ?? null;
}

function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [initial] = useState<InitialBootState>(() => computeInitialState());
  const [report, setReport] = useState<AuditReport | null>(initial.report);
  const [activeScenarioId, setActiveScenarioId] = useState<DemoScenarioId | null>(
    initial.activeScenarioId,
  );
  const [selectedTurnIndex, setSelectedTurnIndex] = useState<number | null>(() =>
    pickInitialTurn(initial.report),
  );
  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState<{
    bytesRead: number;
    totalBytes: number;
  } | null>(null);
  const [parseError, setParseError] = useState<string | null>(initial.bootError);
  const [isExportingHtml, setIsExportingHtml] = useState(false);

  const drawerRef = useRef<HTMLElement>(null);
  const scenarioLoadSeqRef = useRef(0);

  useEffect(() => {
    if (initial.isEmbedded || __REPORT_MODE__ || !initial.activeScenarioId) {
      return;
    }
    let cancelled = false;
    void demoRuntime
      .loadScenarioReport(initial.activeScenarioId)
      .then((nextReport) => {
        if (cancelled) {
          return;
        }
        setReport(nextReport);
        setSelectedTurnIndex(pickInitialTurn(nextReport));
      })
      .catch((err) => {
        if (cancelled) {
          return;
        }
        setParseError(err instanceof Error ? err.message : "Failed to load demo scenario.");
      });
    return () => {
      cancelled = true;
    };
  }, [initial.isEmbedded, initial.activeScenarioId]);

  const handleSelectTurn = useCallback((turnIndex: number) => {
    setSelectedTurnIndex(turnIndex);
    if (drawerRef.current && typeof drawerRef.current.scrollIntoView === "function") {
      drawerRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, []);

  const handleSelectScenario = useCallback(async (id: DemoScenarioId) => {
    if (__REPORT_MODE__) {
      return;
    }
    const seq = ++scenarioLoadSeqRef.current;
    setActiveScenarioId(id);
    setParseError(null);
    try {
      const nextReport = await demoRuntime.loadScenarioReport(id);
      if (scenarioLoadSeqRef.current !== seq) {
        return;
      }
      setReport(nextReport);
      setSelectedTurnIndex(pickInitialTurn(nextReport));
    } catch (err) {
      if (scenarioLoadSeqRef.current !== seq) {
        return;
      }
      setParseError(err instanceof Error ? err.message : "Failed to load demo scenario.");
    }
  }, []);

  const handleFileSelected = useCallback(async (file: File) => {
    if (__REPORT_MODE__) {
      return;
    }
    setIsParsing(true);
    setParseError(null);
    setParseProgress({ bytesRead: 0, totalBytes: file.size });
    try {
      const nextReport = await demoRuntime.parseFileInWorker(file, (bytesRead, totalBytes) => {
        setParseProgress({ bytesRead, totalBytes });
      });
      setActiveScenarioId(null);
      setReport(nextReport);
      setSelectedTurnIndex(pickInitialTurn(nextReport));
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Failed to parse trace file.");
    } finally {
      setIsParsing(false);
      setParseProgress(null);
    }
  }, []);

  const handleExportJson = useCallback(() => {
    if (!report) {
      return;
    }
    const safeId = report.session.id.replace(/[^a-zA-Z0-9._-]+/g, "-");
    triggerFileDownload(
      `${safeId}-audit.json`,
      JSON.stringify(report, null, 2),
      "application/json;charset=utf-8",
    );
  }, [report]);

  const handleDownloadHtml = useCallback(async () => {
    if (__REPORT_MODE__ || !report) {
      return;
    }
    setIsExportingHtml(true);
    setParseError(null);
    try {
      const html = await demoRuntime.exportStandaloneHtml(report);
      const safeId = report.session.id.replace(/[^a-zA-Z0-9._-]+/g, "-");
      triggerFileDownload(`${safeId}-audit.html`, html, "text/html;charset=utf-8");
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Failed to generate HTML report.");
    } finally {
      setIsExportingHtml(false);
    }
  }, [report]);

  if (!report) {
    return (
      <main className="mx-auto max-w-2xl px-6 py-16">
        <div className="rounded border border-slate-200 bg-white p-6">
          <h1 className="font-mono text-sm font-semibold text-slate-900">agent-trace-audit</h1>
          <p className="mt-2 text-sm text-slate-600">{parseError ?? "Loading audit report…"}</p>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <VerdictHeader
        report={report}
        isEmbedded={initial.isEmbedded}
        isExportingHtml={isExportingHtml}
        onDownloadHtml={handleDownloadHtml}
        onExportJson={handleExportJson}
      />

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        {!initial.isEmbedded && !__REPORT_MODE__ && (
          <SourcePickerBar
            scenarios={demoRuntime.scenarios}
            activeScenarioId={activeScenarioId}
            onSelectScenario={handleSelectScenario}
            onFileSelected={handleFileSelected}
            isParsing={isParsing}
            parseProgress={parseProgress}
            parseError={parseError}
          />
        )}

        <MetricStrip report={report} />

        <SessionTimelineSvg
          timeline={report.timeline}
          findings={report.findings}
          selectedTurnIndex={selectedTurnIndex}
          onSelectTurn={handleSelectTurn}
        />

        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <FindingsInspector
              findings={report.findings}
              selectedTurnIndex={selectedTurnIndex}
              onSelectTurn={handleSelectTurn}
            />
          </div>
          <div className="lg:col-span-5">
            <TurnEvidenceDrawer
              ref={drawerRef}
              timeline={report.timeline}
              findings={report.findings}
              selectedTurnIndex={selectedTurnIndex}
              onSelectTurn={handleSelectTurn}
            />
          </div>
        </div>

        {report.parseWarnings.length > 0 && (
          <section className="rounded border border-amber-200 bg-amber-50/70 p-4">
            <h2 className="font-mono text-xs font-semibold uppercase tracking-wide text-amber-900">
              Parse Warnings ({report.parseWarnings.length})
            </h2>
            <ul className="mt-2 space-y-1 font-mono text-xs text-amber-900">
              {report.parseWarnings.map((w, idx) => (
                <li key={idx}>
                  {w.line !== undefined ? `Line ${w.line}: ` : ""}
                  {w.reason}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
