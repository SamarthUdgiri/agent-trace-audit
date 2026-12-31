import {
  auditTrace,
  DEMO_SCENARIOS,
  type AuditReport,
  type DemoScenario,
  type DemoScenarioId,
} from "@agent-trace-audit/core";
import type { WorkerRequest, WorkerResponse } from "../worker-protocol.ts";
import { buildStandaloneHtml } from "./export-html.ts";

export interface DemoRuntime {
  scenarios: readonly DemoScenario[];
  loadScenarioReport(id: DemoScenarioId): Promise<AuditReport>;
  parseFileInWorker(
    file: File,
    onProgress?: (bytesRead: number, totalBytes: number) => void,
  ): Promise<AuditReport>;
  exportStandaloneHtml(report: AuditReport): Promise<string>;
}

const scenarioCache = new Map<DemoScenarioId, AuditReport>();

async function loadScenarioReport(id: DemoScenarioId): Promise<AuditReport> {
  const cached = scenarioCache.get(id);
  if (cached) {
    return cached;
  }
  const scenario = DEMO_SCENARIOS.find((s) => s.id === id) ?? DEMO_SCENARIOS[0]!;
  const ext = scenario.format === "gemini-cli" ? "json" : "jsonl";
  const report = await auditTrace(scenario.rawContent, {
    format: scenario.format,
    sourceLabel: `demo/${scenario.id}.${ext}`,
  });
  scenarioCache.set(scenario.id, report);
  return report;
}

function parseFileInWorker(
  file: File,
  onProgress?: (bytesRead: number, totalBytes: number) => void,
): Promise<AuditReport> {
  if (typeof Worker === "undefined") {
    return file.text().then((raw) => auditTrace(raw, { sourceLabel: file.name }));
  }

  return new Promise<AuditReport>((resolve, reject) => {
    const worker = new Worker(new URL("../parser.worker.ts", import.meta.url), {
      type: "module",
    });
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const cleanup = () => {
      worker.terminate();
    };

    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.requestId !== requestId) {
        return;
      }
      if (msg.type === "progress") {
        onProgress?.(msg.bytesRead, msg.totalBytes);
      } else if (msg.type === "result") {
        cleanup();
        resolve(msg.report);
      } else if (msg.type === "error") {
        cleanup();
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || "Web Worker failed while parsing trace."));
    };

    const request: WorkerRequest = {
      type: "parse-file",
      requestId,
      file,
      options: { sourceLabel: file.name },
    };
    worker.postMessage(request);
  });
}

async function exportStandaloneHtml(report: AuditReport): Promise<string> {
  const { default: templateHtml } = await import("../../dist-report/report.html?raw");
  return buildStandaloneHtml(report, templateHtml);
}

export const demoRuntime: DemoRuntime = {
  scenarios: DEMO_SCENARIOS,
  loadScenarioReport,
  parseFileInWorker,
  exportStandaloneHtml,
};
