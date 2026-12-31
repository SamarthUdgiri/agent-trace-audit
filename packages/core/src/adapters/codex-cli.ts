import { sanitizePath } from "../redact.js";
import { extractToolOutcomeStatus } from "../rules/classify.js";
import type {
  NormalizedUsage,
  ParseWarning,
  ToolInvocation,
  ToolOutcome,
  ToolOutcomeStatus,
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

const CODEX_RECORD_TYPES = new Set([
  "event_msg",
  "response_item",
  "session_meta",
  "compacted",
  "turn_context",
]);

const CODEX_DETECT_TYPES = new Set(["event_msg", "response_item", "session_meta", "compacted"]);

function parseCodexLastUsage(payload: Record<string, unknown>): NormalizedUsage | undefined {
  const info = isRecord(payload.info) ? payload.info : undefined;
  const last = isRecord(payload.last_token_usage)
    ? payload.last_token_usage
    : isRecord(info?.last_token_usage)
      ? info.last_token_usage
      : undefined;

  if (!last) {
    return undefined;
  }

  const cacheRead = Math.max(0, asNumber(last.cached_input_tokens) ?? 0);
  const rawInput = Math.max(0, asNumber(last.input_tokens) ?? 0);
  const uncachedInput = Math.max(0, rawInput - cacheRead);
  const output = Math.max(0, asNumber(last.output_tokens) ?? 0);
  const thoughts = asOptionalNonNegNumber(last.reasoning_output_tokens);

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

function getCodexTotalUsageFingerprint(payload: Record<string, unknown>): string | undefined {
  const info = isRecord(payload.info) ? payload.info : undefined;
  const total = isRecord(payload.total_token_usage)
    ? payload.total_token_usage
    : isRecord(info?.total_token_usage)
      ? info.total_token_usage
      : undefined;

  if (!total) {
    return undefined;
  }

  return [
    asNumber(total.input_tokens) ?? "",
    asNumber(total.cached_input_tokens) ?? "",
    asNumber(total.output_tokens) ?? "",
    asNumber(total.reasoning_output_tokens) ?? "",
    asNumber(total.total_tokens) ?? "",
  ].join(":");
}

function parseCodexToolArgs(payload: Record<string, unknown>): unknown {
  if (payload.input !== undefined) {
    if (typeof payload.input === "string") {
      try {
        return JSON.parse(payload.input);
      } catch {
        return payload.input;
      }
    }
    return payload.input;
  }
  if (typeof payload.arguments === "string") {
    try {
      return JSON.parse(payload.arguments);
    } catch {
      return payload.arguments;
    }
  }
  return payload.arguments;
}

function parseCodexToolOutput(
  payload: Record<string, unknown>,
  includeSnippets?: boolean,
): {
  status: ToolOutcomeStatus;
  exitCode?: number;
  isError?: boolean;
  durationMs?: number;
  snippet?: string;
} {
  const rawOutput = payload.output;
  let exitCode = asNumber(payload.exit_code) ?? asNumber(payload.exitCode);
  let isError = asBoolean(payload.is_error) ?? asBoolean(payload.isError);
  let durationMs = asNumber(payload.duration_ms) ?? asNumber(payload.durationMs);
  let snippetSource: unknown = rawOutput;

  if (typeof rawOutput === "string") {
    const trimmed = rawOutput.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isRecord(parsed)) {
          const meta = isRecord(parsed.metadata) ? parsed.metadata : undefined;
          exitCode ??=
            asNumber(parsed.exit_code) ??
            asNumber(parsed.exitCode) ??
            asNumber(meta?.exit_code) ??
            asNumber(meta?.exitCode);
          isError ??= asBoolean(parsed.is_error) ?? asBoolean(parsed.isError);
          if (durationMs === undefined) {
            const durSec = asNumber(meta?.duration_seconds);
            durationMs =
              asNumber(parsed.duration_ms) ??
              (durSec !== undefined ? Math.round(durSec * 1000) : undefined);
          }
          snippetSource = parsed.output ?? parsed.stdout ?? parsed.stderr ?? rawOutput;
        }
      } catch {
        // Keep rawOutput string as snippetSource
      }
    }
  } else if (isRecord(rawOutput)) {
    const meta = isRecord(rawOutput.metadata) ? rawOutput.metadata : undefined;
    exitCode ??=
      asNumber(rawOutput.exit_code) ??
      asNumber(rawOutput.exitCode) ??
      asNumber(meta?.exit_code) ??
      asNumber(meta?.exitCode);
    isError ??= asBoolean(rawOutput.is_error) ?? asBoolean(rawOutput.isError);
    snippetSource = rawOutput.output ?? rawOutput.stdout ?? rawOutput.stderr ?? rawOutput;
  }

  const fullOutputText = extractTextFromContent(snippetSource);
  const status = extractToolOutcomeStatus({
    exitCode,
    isError,
    rawOutput: fullOutputText,
  });

  return {
    status,
    exitCode,
    isError,
    durationMs,
    snippet: buildSnippet(snippetSource, includeSnippets),
  };
}

export const codexCliAdapter: TraceAdapter = {
  format: "codex-cli",

  detect(sampleLines: string[]): boolean {
    for (const line of sampleLines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) {
        continue;
      }
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (!isRecord(parsed)) {
          continue;
        }
        const type = asString(parsed.type);
        if (
          type &&
          CODEX_DETECT_TYPES.has(type) &&
          parsed.payload !== undefined &&
          parsed.payload !== null
        ) {
          return true;
        }
      } catch {
        continue;
      }
    }
    return false;
  },

  async parseLines(
    lines: AsyncIterable<string> | Iterable<string>,
    options: ParseTraceOptions,
  ): Promise<TraceSession> {
    const turns: TraceTurn[] = [];
    const parseWarnings: ParseWarning[] = [];
    const callTurnMap = new Map<string, TraceTurn>();
    const timeBounds: TimeBounds = {};

    let sessionId: string | undefined;
    let rawCwd: string | undefined;
    let gitBranch: string | undefined;
    let currentModel: string | undefined;
    let openAssistantTurn: TraceTurn | undefined;
    let lastTotalUsageFingerprint: string | undefined;
    let validRecords = 0;
    let lineNumber = 0;

    const ensureAssistantTurn = (timestamp?: string): TraceTurn => {
      if (openAssistantTurn) {
        if (!openAssistantTurn.timestamp && timestamp) {
          openAssistantTurn.timestamp = timestamp;
        }
        if (!openAssistantTurn.model && currentModel) {
          openAssistantTurn.model = currentModel;
        }
        return openAssistantTurn;
      }
      const turn: TraceTurn = {
        index: turns.length,
        role: "assistant",
        timestamp,
        model: currentModel,
        toolCalls: [],
        toolOutcomes: [],
      };
      turns.push(turn);
      openAssistantTurn = turn;
      return turn;
    };

    for await (const line of lines) {
      lineNumber += 1;
      if (line.trim().length === 0) {
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "Invalid JSON";
        parseWarnings.push({
          line: lineNumber,
          reason: `Skipping malformed JSONL line: ${detail}`,
        });
        continue;
      }

      if (!isRecord(parsed)) {
        parseWarnings.push({ line: lineNumber, reason: "Skipping non-object JSONL line" });
        continue;
      }

      const type = asString(parsed.type);
      if (!type || !CODEX_RECORD_TYPES.has(type)) {
        parseWarnings.push({
          line: lineNumber,
          reason: `Skipping unrecognized Codex CLI record type: ${type ?? "missing"}`,
        });
        continue;
      }

      validRecords += 1;
      const timestamp = asString(parsed.timestamp);
      updateTimeBounds(timeBounds, timestamp);

      const payload = isRecord(parsed.payload) ? parsed.payload : undefined;

      if (type === "session_meta" && payload) {
        sessionId ??= asString(payload.id) ?? asString(payload.session_id);
        rawCwd ??= asString(payload.cwd);
        currentModel = asString(payload.model) ?? currentModel;
        if (isRecord(payload.git)) {
          gitBranch ??= asString(payload.git.branch);
        }
        continue;
      }

      if (type === "turn_context" && payload) {
        currentModel = asString(payload.model) ?? currentModel;
        rawCwd ??= asString(payload.cwd);
        continue;
      }

      if (type === "compacted") {
        openAssistantTurn = undefined;
        turns.push({
          index: turns.length,
          role: "compaction",
          timestamp,
          model: currentModel,
          toolCalls: [],
          toolOutcomes: [],
          textSummary: buildSnippet(
            payload?.message ?? "Context compacted",
            options.includeSnippets,
          ),
          isCompaction: true,
        });
        continue;
      }

      if (type === "response_item" && payload) {
        const itemType = asString(payload.type);
        if (itemType === "message") {
          const role = asString(payload.role);
          const snippet = buildSnippet(payload.content, options.includeSnippets);
          if (role === "user") {
            openAssistantTurn = undefined;
            turns.push({
              index: turns.length,
              role: "user",
              timestamp,
              toolCalls: [],
              toolOutcomes: [],
              textSummary: snippet,
            });
          } else if (role === "assistant") {
            const turn = ensureAssistantTurn(timestamp);
            if (snippet) {
              turn.textSummary = turn.textSummary
                ? buildSnippet(`${turn.textSummary}\n${snippet}`, options.includeSnippets)
                : snippet;
            }
          }
          continue;
        }

        if (itemType === "function_call" || itemType === "custom_tool_call") {
          const turn = ensureAssistantTurn(timestamp);
          const callId = asString(payload.call_id) ?? `call-${turn.index}-${turn.toolCalls.length}`;
          const name = asString(payload.name) ?? "unknown";
          const kind = inferToolKind(name);
          const args = parseCodexToolArgs(payload);
          const rawCommand = kind === "shell" ? extractRawCommand(args) : undefined;
          const targetPaths = extractTargetPaths(args, rawCwd);

          const invocation: ToolInvocation = {
            id: callId,
            name,
            kind,
            rawCommand,
            targetPaths,
            timestamp,
            categories: [],
            isScopedTarget: false,
          };
          turn.toolCalls.push(invocation);
          callTurnMap.set(callId, turn);
          continue;
        }

        if (itemType === "function_call_output" || itemType === "custom_tool_call_output") {
          const callId = asString(payload.call_id) ?? "unknown";
          const parsedOutput = parseCodexToolOutput(payload, options.includeSnippets);
          const outcome: ToolOutcome = {
            invocationId: callId,
            status: parsedOutput.status,
            exitCode: parsedOutput.exitCode,
            isError: parsedOutput.isError,
            durationMs: parsedOutput.durationMs,
            redactedSnippet: parsedOutput.snippet,
          };

          const targetTurn = callTurnMap.get(callId) ?? ensureAssistantTurn(timestamp);
          targetTurn.toolOutcomes.push(outcome);
          continue;
        }
        continue;
      }

      if (type === "event_msg" && payload) {
        const eventType = asString(payload.type);
        if (eventType === "token_count") {
          const totalFingerprint = getCodexTotalUsageFingerprint(payload);
          if (totalFingerprint !== undefined && totalFingerprint === lastTotalUsageFingerprint) {
            continue;
          }
          if (totalFingerprint !== undefined) {
            lastTotalUsageFingerprint = totalFingerprint;
          }
          const usage = parseCodexLastUsage(payload);
          if (usage) {
            const turn = ensureAssistantTurn(timestamp);
            turn.usage = usage;
            // Closing this assistant turn after token_count ensures subsequent tool/usage pairs
            // start a fresh turn rather than overwriting usage.
            openAssistantTurn = undefined;
          }
          continue;
        }
        if (eventType === "agent_message") {
          const snippet = buildSnippet(payload.message ?? payload.text, options.includeSnippets);
          if (snippet) {
            const turn = ensureAssistantTurn(timestamp);
            turn.textSummary = turn.textSummary
              ? buildSnippet(`${turn.textSummary}\n${snippet}`, options.includeSnippets)
              : snippet;
          }
          continue;
        }
      }
    }

    if (validRecords === 0) {
      throw new TraceParseError("No valid Codex CLI trace records found", "codex-cli");
    }

    const subagentSessionIds = options.subagentSessionIds ? [...options.subagentSessionIds] : [];
    const subagentWarning = buildSubagentWarning(subagentSessionIds);
    if (subagentWarning) {
      parseWarnings.push(subagentWarning);
    }

    return {
      id: sessionId ?? options.sourceLabel ?? "codex-session",
      format: "codex-cli",
      sourceLabel: options.sourceLabel ?? "rollout.jsonl",
      cwd: rawCwd ? sanitizePath(rawCwd) : undefined,
      gitBranch,
      startedAt: timeBounds.startedAt,
      endedAt: timeBounds.endedAt,
      turns,
      subagentSessionIds,
      parseWarnings,
    };
  },
};
