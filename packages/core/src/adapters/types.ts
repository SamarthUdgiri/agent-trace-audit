import { redactSecrets, sanitizePath, truncateSnippet } from "../redact.js";
import type {
  AgentFormat,
  ParseWarning,
  ToolKind,
  ToolOutcomeStatus,
  TraceSession,
} from "../schema.js";

export class TraceParseError extends Error {
  readonly format?: AgentFormat;
  readonly reason: string;

  constructor(reason: string, format?: AgentFormat) {
    super(format ? `[${format}] ${reason}` : reason);
    this.name = "TraceParseError";
    this.reason = reason;
    this.format = format;
  }
}

export interface ParseTraceOptions {
  format?: "auto" | AgentFormat;
  sourceLabel?: string;
  includeSnippets?: boolean;
  subagentSessionIds?: string[];
}

export interface TraceAdapter {
  format: AgentFormat;
  detect(sampleLines: string[], fullTextSample: string): boolean;
  parseLines(
    lines: AsyncIterable<string> | Iterable<string>,
    options: ParseTraceOptions,
  ): Promise<TraceSession>;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function asOptionalNonNegNumber(value: unknown): number | undefined {
  const num = asNumber(value);
  return num !== undefined ? Math.max(0, num) : undefined;
}

export function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

const EDIT_TOOLS = new Set([
  "edit",
  "write",
  "multiedit",
  "notebookedit",
  "apply_patch",
  "write_file",
  "edit_file",
  "replace",
  "create_file",
  "patch_file",
  "str_replace_editor",
]);

const SHELL_TOOLS = new Set([
  "bash",
  "shell",
  "shell_command",
  "exec_command",
  "run_shell_command",
  "run_command",
  "terminal",
  "execute_command",
  "local_shell_call",
]);

const READ_TOOLS = new Set(["read", "read_file", "view_file", "cat", "get_file"]);

const SEARCH_TOOLS = new Set([
  "grep",
  "glob",
  "find",
  "search_files",
  "grep_search",
  "find_by_name",
  "list_dir",
  "list_directory",
  "ls",
  "websearch",
  "webfetch",
]);

export function inferToolKind(name: string): ToolKind {
  const lower = name.trim().toLowerCase();
  if (EDIT_TOOLS.has(lower)) {
    return "edit";
  }
  if (SHELL_TOOLS.has(lower)) {
    return "shell";
  }
  if (READ_TOOLS.has(lower)) {
    return "read";
  }
  if (SEARCH_TOOLS.has(lower)) {
    return "search";
  }
  return "other";
}

export function extractRawCommand(input: unknown): string | undefined {
  if (!isRecord(input)) {
    return undefined;
  }
  const direct = asString(input.command) ?? asString(input.cmd);
  if (direct !== undefined) {
    return redactSecrets(direct);
  }
  if (Array.isArray(input.cmd) && input.cmd.every((item) => typeof item === "string")) {
    return redactSecrets(input.cmd.join(" "));
  }
  if (Array.isArray(input.command) && input.command.every((item) => typeof item === "string")) {
    return redactSecrets(input.command.join(" "));
  }
  return undefined;
}

const PATCH_FILE_RE = /^\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+(.+)$/gm;

function extractPathsFromPatchText(patchText: string): string[] {
  const results: string[] = [];
  PATCH_FILE_RE.lastIndex = 0;
  let match = PATCH_FILE_RE.exec(patchText);
  while (match !== null) {
    const candidate = match[1]?.trim();
    if (candidate) {
      results.push(candidate);
    }
    match = PATCH_FILE_RE.exec(patchText);
  }
  return results;
}

const SINGLE_PATH_KEYS = [
  "file_path",
  "path",
  "filePath",
  "target_file",
  "targetFile",
  "notebook_path",
  "filename",
  "file",
];

const MULTI_PATH_KEYS = ["paths", "files", "file_paths", "targetPaths"];

export function extractTargetPaths(input: unknown, rawCwd?: string): string[] {
  const rawPaths: string[] = [];

  if (typeof input === "string") {
    rawPaths.push(...extractPathsFromPatchText(input));
  } else if (isRecord(input)) {
    for (const key of SINGLE_PATH_KEYS) {
      const value = asString(input[key]);
      if (value) {
        rawPaths.push(value);
      }
    }
    for (const key of MULTI_PATH_KEYS) {
      const value = input[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && item.length > 0) {
            rawPaths.push(item);
          }
        }
      }
    }
    const patchCandidate = asString(input.patch) ?? asString(input.input);
    if (patchCandidate) {
      rawPaths.push(...extractPathsFromPatchText(patchCandidate));
    }
  }

  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of rawPaths) {
    const sanitized = sanitizePath(raw, rawCwd);
    if (sanitized.length > 0 && !seen.has(sanitized)) {
      seen.add(sanitized);
      normalized.push(sanitized);
    }
  }
  return normalized;
}

export function inferOutcomeStatus(exitCode?: number, isError?: boolean): ToolOutcomeStatus {
  if (isError === true) {
    return "fail";
  }
  if (exitCode !== undefined) {
    return exitCode === 0 ? "pass" : "fail";
  }
  return "unknown";
}

export function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (typeof item === "string") {
        parts.push(item);
      } else if (isRecord(item)) {
        const text =
          asString(item.text) ??
          asString(item.output) ??
          asString(item.content) ??
          (isRecord(item.functionResponse) && isRecord(item.functionResponse.response)
            ? asString(item.functionResponse.response.output)
            : undefined);
        if (text) {
          parts.push(text);
        }
      }
    }
    return parts.join("\n");
  }
  if (isRecord(content)) {
    const text = asString(content.output) ?? asString(content.text) ?? asString(content.message);
    if (text !== undefined) {
      return text;
    }
    try {
      return JSON.stringify(content);
    } catch {
      return "";
    }
  }
  return "";
}

export function buildSnippet(raw: unknown, includeSnippets?: boolean): string | undefined {
  const text = extractTextFromContent(raw).trim();
  if (text.length === 0) {
    return undefined;
  }
  return truncateSnippet(text, includeSnippets ? 1200 : 240);
}

export function buildSubagentWarning(subagentSessionIds: string[]): ParseWarning | undefined {
  if (subagentSessionIds.length === 0) {
    return undefined;
  }
  return {
    reason: `Session has ${subagentSessionIds.length} uninspected subagent session(s) (${subagentSessionIds.join(", ")}); audit each child .jsonl file independently.`,
  };
}

export interface TimeBounds {
  startedAt?: string;
  endedAt?: string;
}

export function updateTimeBounds(bounds: TimeBounds, timestamp?: string): void {
  if (!timestamp) {
    return;
  }
  if (!bounds.startedAt) {
    bounds.startedAt = timestamp;
  }
  bounds.endedAt = timestamp;
}
