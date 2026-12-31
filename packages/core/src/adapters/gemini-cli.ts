import { sanitizePath } from "../redact.js";
import { extractToolOutcomeStatus } from "../rules/classify.js";
import type {
  NormalizedUsage,
  ParseWarning,
  ToolInvocation,
  ToolOutcome,
  TraceSession,
  TraceTurn,
} from "../schema.js";
import {
  asBoolean,
  asNumber,
  asOptionalNonNegNumber,
  asString,
  buildSnippet,
  buildSubagentWarning,
  extractRawCommand,
  extractTargetPaths,
  extractTextFromContent,
  inferToolKind,
  isRecord,
  TraceParseError,
  updateTimeBounds,
  type ParseTraceOptions,
  type TimeBounds,
  type TraceAdapter,
} from "./types.js";

function parseGeminiUsage(raw: unknown): NormalizedUsage | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const hasTokenField =
    raw.input !== undefined ||
    raw.output !== undefined ||
    raw.cached !== undefined ||
    raw.thoughts !== undefined;
  if (!hasTokenField) {
    return undefined;
  }

  const cacheRead = Math.max(0, asNumber(raw.cached) ?? 0);
  const rawInput = Math.max(0, asNumber(raw.input) ?? 0);
  const uncachedInput = Math.max(0, rawInput - cacheRead);
  const output = Math.max(0, asNumber(raw.output) ?? 0);
  const thoughts = asOptionalNonNegNumber(raw.thoughts);

  const usage: NormalizedUsage = {
    uncachedInput,
    cacheRead,
    cacheWrite: 0,
    output,
    totalInput: uncachedInput + cacheRead,
    providerAccounting: "inclusive-cached",
  };

  if (thoughts !== undefined) {
    usage.thoughts = thoughts;
  }

  return usage;
}

function extractGeminiExitCode(tc: Record<string, unknown>): number | undefined {
  const direct = asNumber(tc.exitCode) ?? asNumber(tc.exit_code);
  if (direct !== undefined) {
    return direct;
  }
  if (isRecord(tc.result)) {
    return asNumber(tc.result.exitCode) ?? asNumber(tc.result.exit_code);
  }
  if (Array.isArray(tc.result)) {
    for (const item of tc.result) {
      if (
        isRecord(item) &&
        isRecord(item.functionResponse) &&
        isRecord(item.functionResponse.response)
      ) {
        const resp = item.functionResponse.response;
        const code = asNumber(resp.exitCode) ?? asNumber(resp.exit_code);
        if (code !== undefined) {
          return code;
        }
      }
    }
  }
  return undefined;
}

function resolveGeminiRole(msg: Record<string, unknown>): TraceTurn["role"] {
  const marker = (asString(msg.type) ?? asString(msg.role) ?? "").toLowerCase();
  if (marker === "user") {
    return "user";
  }
  if (marker === "system" || marker === "info") {
    return "system";
  }
  if (marker === "gemini" || marker === "model" || marker === "assistant") {
    return "assistant";
  }
  return msg.tokens !== undefined || Array.isArray(msg.toolCalls) ? "assistant" : "user";
}

function isGeminiMessageEntry(entry: unknown): boolean {
  if (!isRecord(entry)) {
    return false;
  }
  const hasRoleOrType = typeof entry.type === "string" || typeof entry.role === "string";
  if (!hasRoleOrType) {
    return false;
  }
  return (
    entry.tokens !== undefined || Array.isArray(entry.toolCalls) || entry.content !== undefined
  );
}

export const geminiCliAdapter: TraceAdapter = {
  format: "gemini-cli",

  detect(_sampleLines: string[], fullTextSample: string): boolean {
    const trimmed = fullTextSample.replace(/^\uFEFF/, "").trim();
    if (!trimmed.startsWith("{")) {
      return false;
    }

    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!isRecord(parsed) || !Array.isArray(parsed.messages)) {
        return false;
      }
      if (parsed.messages.length === 0) {
        return typeof parsed.sessionId === "string" || typeof parsed.startTime === "string";
      }
      return parsed.messages.some(isGeminiMessageEntry);
    } catch {
      // Handle large streamed JSON where fullTextSample is a prefix of the root object
      return /"messages"\s*:\s*\[/.test(trimmed);
    }
  },

  async parseLines(
    lines: AsyncIterable<string> | Iterable<string>,
    options: ParseTraceOptions,
  ): Promise<TraceSession> {
    const buffer: string[] = [];
    for await (const line of lines) {
      buffer.push(line);
    }

    const fullText = buffer
      .join("\n")
      .replace(/^\uFEFF/, "")
      .trim();
    if (fullText.length === 0) {
      throw new TraceParseError("Empty Gemini CLI trace input", "gemini-cli");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(fullText);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Invalid JSON";
      throw new TraceParseError(`Invalid Gemini CLI JSON: ${detail}`, "gemini-cli");
    }

    if (!isRecord(parsed) || !Array.isArray(parsed.messages)) {
      throw new TraceParseError(
        "Gemini CLI trace must be a JSON object with a messages[] array",
        "gemini-cli",
      );
    }

    const rawCwd = asString(parsed.cwd);
    const timeBounds: TimeBounds = {};
    updateTimeBounds(timeBounds, asString(parsed.startTime) ?? asString(parsed.startedAt));

    const turns: TraceTurn[] = [];
    const parseWarnings: ParseWarning[] = [];

    for (const entry of parsed.messages) {
      if (!isRecord(entry)) {
        parseWarnings.push({ reason: "Skipping non-object entry in Gemini messages[]" });
        continue;
      }

      const timestamp = asString(entry.timestamp);
      updateTimeBounds(timeBounds, timestamp);

      const toolCalls: ToolInvocation[] = [];
      const toolOutcomes: ToolOutcome[] = [];

      if (Array.isArray(entry.toolCalls)) {
        for (const rawCall of entry.toolCalls) {
          if (!isRecord(rawCall)) {
            continue;
          }
          const id = asString(rawCall.id) ?? `tc-${turns.length}-${toolCalls.length}`;
          const name = asString(rawCall.name) ?? "unknown";
          const kind = inferToolKind(name);
          const args = rawCall.args ?? rawCall.input;
          const rawCommand = kind === "shell" ? extractRawCommand(args) : undefined;
          const targetPaths = extractTargetPaths(args, rawCwd);

          toolCalls.push({
            id,
            name,
            kind,
            rawCommand,
            targetPaths,
            timestamp: asString(rawCall.timestamp) ?? timestamp,
            categories: [],
            isScopedTarget: false,
          });

          const rawStatus = asString(rawCall.status)?.toLowerCase();
          const isError =
            asBoolean(rawCall.isError) ??
            asBoolean(rawCall.is_error) ??
            (rawStatus === "error" || rawStatus === "failed" ? true : undefined);
          const exitCode = extractGeminiExitCode(rawCall);
          const durationMs = asNumber(rawCall.durationMs) ?? asNumber(rawCall.duration_ms);
          const snippetSource = rawCall.resultDisplay ?? rawCall.result ?? rawCall.error;
          const rawParts: string[] = [];
          const primaryText = extractTextFromContent(snippetSource);
          if (primaryText.length > 0) {
            rawParts.push(primaryText);
          }
          if (rawCall.resultDisplay !== undefined && rawCall.result !== undefined) {
            const resultText = extractTextFromContent(rawCall.result);
            if (resultText.length > 0) {
              rawParts.push(resultText);
            }
          }
          const rawOutput = rawParts.join("\n");

          toolOutcomes.push({
            invocationId: id,
            status: extractToolOutcomeStatus({ exitCode, isError, rawOutput }),
            exitCode,
            isError,
            durationMs,
            redactedSnippet: buildSnippet(snippetSource, options.includeSnippets),
          });
        }
      }

      turns.push({
        index: turns.length,
        role: resolveGeminiRole(entry),
        timestamp,
        model: asString(entry.model),
        usage: parseGeminiUsage(entry.tokens),
        toolCalls,
        toolOutcomes,
        textSummary: buildSnippet(entry.content, options.includeSnippets),
      });
    }

    const lastUpdated = asString(parsed.lastUpdated) ?? asString(parsed.endedAt);
    updateTimeBounds(timeBounds, lastUpdated);

    if (turns.length === 0) {
      throw new TraceParseError("Gemini CLI trace contains no valid messages", "gemini-cli");
    }

    const subagentSessionIds = options.subagentSessionIds ? [...options.subagentSessionIds] : [];
    const subagentWarning = buildSubagentWarning(subagentSessionIds);
    if (subagentWarning) {
      parseWarnings.push(subagentWarning);
    }

    return {
      id:
        asString(parsed.sessionId) ??
        asString(parsed.id) ??
        options.sourceLabel ??
        "gemini-session",
      format: "gemini-cli",
      sourceLabel: options.sourceLabel ?? "session.json",
      cwd: rawCwd ? sanitizePath(rawCwd) : undefined,
      gitBranch: asString(parsed.gitBranch),
      startedAt: timeBounds.startedAt,
      endedAt: timeBounds.endedAt,
      turns,
      subagentSessionIds,
      parseWarnings,
    };
  },
};
