import type { AgentFormat, TraceSession } from "../schema.js";
import { claudeCodeAdapter } from "./claude-code.js";
import { codexCliAdapter } from "./codex-cli.js";
import { geminiCliAdapter } from "./gemini-cli.js";
import { peekStreamLines, splitLinesFromChunks, splitLinesFromString } from "./stream.js";
import { TraceParseError, type ParseTraceOptions, type TraceAdapter } from "./types.js";

export { TraceParseError, type ParseTraceOptions, type TraceAdapter } from "./types.js";
export { claudeCodeAdapter } from "./claude-code.js";
export { codexCliAdapter } from "./codex-cli.js";
export { geminiCliAdapter } from "./gemini-cli.js";

const ADAPTERS: readonly TraceAdapter[] = [claudeCodeAdapter, codexCliAdapter, geminiCliAdapter];

function getAdapterByFormat(format: AgentFormat): TraceAdapter {
  const adapter = ADAPTERS.find((candidate) => candidate.format === format);
  if (!adapter) {
    throw new TraceParseError(`Unsupported trace format: ${format}`, format);
  }
  return adapter;
}

function detectFromSamples(sampleLines: string[], fullTextSample: string): AgentFormat | null {
  for (const adapter of ADAPTERS) {
    if (adapter.detect(sampleLines, fullTextSample)) {
      return adapter.format;
    }
  }
  return null;
}

export function detectFormat(content: string): AgentFormat | null {
  const stripped = content.replace(/^\uFEFF/, "");
  if (stripped.trim().length === 0) {
    return null;
  }

  const sampleLines: string[] = [];
  for (const line of splitLinesFromString(stripped)) {
    if (line.trim().length > 0) {
      sampleLines.push(line);
      if (sampleLines.length >= 20) {
        break;
      }
    }
  }

  return detectFromSamples(sampleLines, stripped);
}

export async function parseTrace(
  content: string,
  options: ParseTraceOptions = {},
): Promise<TraceSession> {
  const requestedFormat = options.format ?? "auto";
  const format = requestedFormat === "auto" ? detectFormat(content) : requestedFormat;

  if (!format) {
    throw new TraceParseError("Unable to detect trace format from input");
  }

  const adapter = getAdapterByFormat(format);
  return adapter.parseLines(splitLinesFromString(content), options);
}

export async function parseTraceStream(
  chunks: AsyncIterable<Uint8Array>,
  options: ParseTraceOptions = {},
): Promise<TraceSession> {
  const lineStream = splitLinesFromChunks(chunks);
  const requestedFormat = options.format ?? "auto";

  if (requestedFormat !== "auto") {
    const adapter = getAdapterByFormat(requestedFormat);
    return adapter.parseLines(lineStream, options);
  }

  const peeked = await peekStreamLines(lineStream);
  const format = detectFromSamples(peeked.sampleLines, peeked.fullTextSample);

  if (!format) {
    throw new TraceParseError("Unable to detect trace format from stream");
  }

  const adapter = getAdapterByFormat(format);
  return adapter.parseLines(peeked.replay, options);
}
