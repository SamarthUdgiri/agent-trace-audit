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

const CLAUDE_RECORD_TYPES = new Set(["assistant", "user", "system", "progress", "summary"]);
const CLAUDE_BENIGN_TYPES = new Set([
  "file-history-snapshot",
  "queue-operation",
  "attachment",
  "last-prompt",
]);

function parseClaudeUsage(raw: unknown): NormalizedUsage | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const hasUsageField =
    raw.input_tokens !== undefined ||
    raw.output_tokens !== undefined ||
    raw.cache_creation_input_tokens !== undefined ||
    raw.cache_read_input_tokens !== undefined;
  if (!hasUsageField) {
    return undefined;
  }

  const uncachedInput = Math.max(0, asNumber(raw.input_tokens) ?? 0);
  const cacheWrite = Math.max(0, asNumber(raw.cache_creation_input_tokens) ?? 0);
  const cacheRead = Math.max(0, asNumber(raw.cache_read_input_tokens) ?? 0);
  const output = Math.max(0, asNumber(raw.output_tokens) ?? 0);

  const cacheCreation = isRecord(raw.cache_creation) ? raw.cache_creation : undefined;
  const cacheWrite5m = asOptionalNonNegNumber(cacheCreation?.ephemeral_5m_input_tokens);
  const cacheWrite1h = asOptionalNonNegNumber(cacheCreation?.ephemeral_1h_input_tokens);

  const usage: NormalizedUsage = {
    uncachedInput,
    cacheRead,
    cacheWrite,
    output,
    totalInput: uncachedInput + cacheWrite + cacheRead,
    providerAccounting: "additive",
  };

  if (cacheWrite5m !== undefined) {
    usage.cacheWrite5m = cacheWrite5m;
  }
  if (cacheWrite1h !== undefined) {
    usage.cacheWrite1h = cacheWrite1h;
  }

  return usage;
}

export const claudeCodeAdapter: TraceAdapter = {
  format: "claude-code",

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
        if (!type || !CLAUDE_RECORD_TYPES.has(type)) {
          continue;
        }
        if (typeof parsed.sessionId === "string") {
          return true;
        }
        if (
          isRecord(parsed.message) &&
          isRecord(parsed.message.usage) &&
          parsed.message.usage.cache_creation_input_tokens !== undefined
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
    const invocationTurnMap = new Map<string, TraceTurn>();
    const assistantTurnByMessageId = new Map<string, TraceTurn>();
    const assistantTextPartsByTurn = new Map<TraceTurn, string[]>();
    const timeBounds: TimeBounds = {};

    let sessionId: string | undefined;
    let rawCwd: string | undefined;
    let gitBranch: string | undefined;
    let validRecords = 0;
    let lineNumber = 0;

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
      if (type && CLAUDE_BENIGN_TYPES.has(type)) {
        continue;
      }
      if (!type || !CLAUDE_RECORD_TYPES.has(type)) {
        parseWarnings.push({
          line: lineNumber,
          reason: `Skipping unrecognized Claude Code record type: ${type ?? "missing"}`,
        });
        continue;
      }

      validRecords += 1;
      sessionId ??= asString(parsed.sessionId);
      rawCwd ??= asString(parsed.cwd);
      gitBranch ??= asString(parsed.gitBranch);

      const timestamp = asString(parsed.timestamp);
      updateTimeBounds(timeBounds, timestamp);

      if (type === "progress") {
        continue;
      }

      if (type === "system" || type === "summary") {
        const subtype = asString(parsed.subtype);
        const isCompaction =
          type === "summary" ||
          subtype === "compact_boundary" ||
          subtype === "microcompact_boundary";
        const summaryText =
          asString(parsed.summary) ??
          asString(parsed.content) ??
          (isRecord(parsed.message) ? asString(parsed.message.content) : undefined);

        turns.push({
          index: turns.length,
          role: isCompaction ? "compaction" : "system",
          timestamp,
          toolCalls: [],
          toolOutcomes: [],
          textSummary: buildSnippet(summaryText, options.includeSnippets),
          isCompaction: isCompaction ? true : undefined,
        });
        continue;
      }

      const message = isRecord(parsed.message) ? parsed.message : undefined;
      const content = message?.content;

      if (type === "assistant") {
        const toolCalls: ToolInvocation[] = [];
        const textParts: string[] = [];

        if (typeof content === "string") {
          textParts.push(content);
        } else if (Array.isArray(content)) {
          for (const block of content) {
            if (!isRecord(block)) {
              continue;
            }
            const blockType = asString(block.type);
            if (blockType === "text") {
              const text = asString(block.text);
              if (text) {
                textParts.push(text);
              }
            } else if (blockType === "tool_use") {
              const id = asString(block.id) ?? `tu-${turns.length}-${toolCalls.length}`;
              const name = asString(block.name) ?? "unknown";
              const kind = inferToolKind(name);
              const rawCommand = kind === "shell" ? extractRawCommand(block.input) : undefined;
              const targetPaths = extractTargetPaths(block.input, rawCwd);

              toolCalls.push({
                id,
                name,
                kind,
                rawCommand,
                targetPaths,
                timestamp,
                categories: [],
                isScopedTarget: false,
              });
            }
          }
        }

        const messageId = asString(message?.id);
        const parsedUsage = parseClaudeUsage(message?.usage);
        const existingTurn = messageId ? assistantTurnByMessageId.get(messageId) : undefined;

        if (existingTurn) {
          if (!existingTurn.model) {
            existingTurn.model = asString(message?.model);
          }
          if (parsedUsage) {
            existingTurn.usage = parsedUsage;
          }
          if (toolCalls.length > 0) {
            existingTurn.toolCalls.push(...toolCalls);
            for (const call of toolCalls) {
              invocationTurnMap.set(call.id, existingTurn);
            }
          }
          if (textParts.length > 0) {
            const parts = assistantTextPartsByTurn.get(existingTurn) ?? [];
            parts.push(...textParts);
            assistantTextPartsByTurn.set(existingTurn, parts);
            existingTurn.textSummary = buildSnippet(parts.join("\n"), options.includeSnippets);
          }
          continue;
        }

        const turn: TraceTurn = {
          index: turns.length,
          role: "assistant",
          timestamp,
          model: asString(message?.model),
          usage: parsedUsage,
          toolCalls,
          toolOutcomes: [],
          textSummary: buildSnippet(textParts.join("\n"), options.includeSnippets),
        };

        if (messageId) {
          assistantTurnByMessageId.set(messageId, turn);
        }
        if (textParts.length > 0) {
          assistantTextPartsByTurn.set(turn, [...textParts]);
        }

        for (const call of toolCalls) {
          invocationTurnMap.set(call.id, turn);
        }

        turns.push(turn);
        continue;
      }

      // type === "user"
      const userTextParts: string[] = [];
      const orphanedOutcomes: ToolOutcome[] = [];

      if (typeof content === "string") {
        userTextParts.push(content);
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (!isRecord(block)) {
            continue;
          }
          const blockType = asString(block.type);
          if (blockType === "text") {
            const text = asString(block.text);
            if (text) {
              userTextParts.push(text);
            }
          } else if (blockType === "tool_result") {
            const toolUseId = asString(block.tool_use_id) ?? "unknown";
            const isError = asBoolean(block.is_error);
            const exitCode = asNumber(block.exitCode) ?? asNumber(block.exit_code);
            const durationMs = asNumber(block.durationMs) ?? asNumber(block.duration_ms);
            const rawOutput = extractTextFromContent(block.content);
            const outcome: ToolOutcome = {
              invocationId: toolUseId,
              status: extractToolOutcomeStatus({ exitCode, isError, rawOutput }),
              exitCode,
              isError,
              durationMs,
              redactedSnippet: buildSnippet(block.content, options.includeSnippets),
            };

            const invokingTurn = invocationTurnMap.get(toolUseId);
            if (invokingTurn) {
              invokingTurn.toolOutcomes.push(outcome);
            } else {
              orphanedOutcomes.push(outcome);
            }
          }
        }
      }

      const textSummary = buildSnippet(userTextParts.join("\n"), options.includeSnippets);
      if (textSummary !== undefined || orphanedOutcomes.length > 0) {
        turns.push({
          index: turns.length,
          role: "user",
          timestamp,
          toolCalls: [],
          toolOutcomes: orphanedOutcomes,
          textSummary,
        });
      }
    }

    if (validRecords === 0) {
      throw new TraceParseError("No valid Claude Code trace records found", "claude-code");
    }

    const subagentSessionIds = options.subagentSessionIds ? [...options.subagentSessionIds] : [];
    const subagentWarning = buildSubagentWarning(subagentSessionIds);
    if (subagentWarning) {
      parseWarnings.push(subagentWarning);
    }

    return {
      id: sessionId ?? options.sourceLabel ?? "claude-session",
      format: "claude-code",
      sourceLabel: options.sourceLabel ?? "trace.jsonl",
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
