import { auditTraceStream, TraceParseError } from "@agent-trace-audit/core";
import type { WorkerRequest, WorkerResponse } from "./worker-protocol.ts";

async function* streamFileChunks(file: File, requestId: string): AsyncIterable<Uint8Array> {
  const reader = file.stream().getReader();
  const totalBytes = file.size;
  let bytesRead = 0;
  let lastProgressAt = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      bytesRead += value.byteLength;
      const now = Date.now();
      if (now - lastProgressAt >= 60 || bytesRead >= totalBytes) {
        lastProgressAt = now;
        const msg: WorkerResponse = {
          type: "progress",
          requestId,
          bytesRead,
          totalBytes,
        };
        self.postMessage(msg);
      }

      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type !== "parse-file") {
    return;
  }

  try {
    const report = await auditTraceStream(streamFileChunks(request.file, request.requestId), {
      ...request.options,
      sourceLabel: request.options?.sourceLabel ?? request.file.name,
    });
    const response: WorkerResponse = {
      type: "result",
      requestId: request.requestId,
      report,
    };
    self.postMessage(response);
  } catch (err) {
    const isParseError = err instanceof TraceParseError;
    const response: WorkerResponse = {
      type: "error",
      requestId: request.requestId,
      message: err instanceof Error ? err.message : String(err),
      code: isParseError ? "TRACE_PARSE_ERROR" : "UNKNOWN_ERROR",
    };
    self.postMessage(response);
  }
};
