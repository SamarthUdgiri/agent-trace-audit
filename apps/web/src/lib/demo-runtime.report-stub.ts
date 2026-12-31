import type { AuditReport, DemoScenario, DemoScenarioId } from "@agent-trace-audit/core";

export interface DemoRuntime {
  scenarios: readonly DemoScenario[];
  loadScenarioReport(id: DemoScenarioId): Promise<AuditReport>;
  parseFileInWorker(
    file: File,
    onProgress?: (bytesRead: number, totalBytes: number) => void,
  ): Promise<AuditReport>;
  exportStandaloneHtml(report: AuditReport): Promise<string>;
}

export const demoRuntime: DemoRuntime = {
  scenarios: [],
  async loadScenarioReport() {
    throw new Error("Demo scenarios are disabled in standalone report mode.");
  },
  async parseFileInWorker() {
    throw new Error("File parsing is disabled in standalone report mode.");
  },
  async exportStandaloneHtml() {
    throw new Error("HTML re-export is disabled in standalone report mode.");
  },
};
