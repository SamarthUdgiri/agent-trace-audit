import type { AuditOptions, AuditReport } from "@agent-trace-audit/core";

interface ParseFileWorkerRequest {
  type: "parse-file";
  requestId: string;
  file: File;
  options?: AuditOptions;
}

export type WorkerRequest = ParseFileWorkerRequest;

interface WorkerProgressResponse {
  type: "progress";
  requestId: string;
  bytesRead: number;
  totalBytes: number;
}

interface WorkerResultResponse {
  type: "result";
  requestId: string;
  report: AuditReport;
}

interface WorkerErrorResponse {
  type: "error";
  requestId: string;
  message: string;
  code?: string;
}

export type WorkerResponse = WorkerProgressResponse | WorkerResultResponse | WorkerErrorResponse;
