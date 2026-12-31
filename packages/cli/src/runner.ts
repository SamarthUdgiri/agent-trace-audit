import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEMO_SCENARIOS,
  auditTrace,
  auditTraceStream,
  buildBatchReport,
  formatAuditMarkdown,
  formatBatchMarkdown,
  type AgentFormat,
  type AuditOptions,
  type AuditReport,
} from "@agent-trace-audit/core";
import { discoverTraces, findClaudeSubagents, type DiscoveredTrace } from "./discover.js";
import { renderHtmlReport } from "./html-report.js";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  embeddedTemplateHtml?: string;
}

type OutputFormat = "markdown" | "json";
type FailOnLevel = "fake-done" | "warning" | "critical";
type FormatFlag = "auto" | AgentFormat;

interface ParsedArgs {
  command: string | undefined;
  positionals: string[];
  format: FormatFlag;
  output: OutputFormat;
  htmlPath?: string;
  verifyPatterns: string[];
  strictDocs: boolean;
  includeSnippets: boolean;
  failOn?: FailOnLevel;
  limit?: number;
  help: boolean;
}

const MAX_DEPTH = 5;
const SKIPPED_DIR_NAMES = new Set(["node_modules", ".git"]);
const VALID_FORMATS = new Set<FormatFlag>(["auto", "claude-code", "codex-cli", "gemini-cli"]);
const VALID_OUTPUTS = new Set<OutputFormat>(["markdown", "json"]);
const VALID_FAIL_ON = new Set<FailOnLevel>(["fake-done", "warning", "critical"]);

const USAGE_TEXT = `agent-trace-audit — deterministic coding-agent trace auditor

Usage:
  agent-trace-audit audit <file-or-dir...> [flags]
  agent-trace-audit discover [--format claude-code|codex-cli|gemini-cli] [--limit N] [--json]
  agent-trace-audit demo <healthy-verified|cache-thrash-50x|fake-done-unverified> [flags]

Flags:
  --format auto|claude-code|codex-cli|gemini-cli  Trace adapter format (default: auto)
  --output markdown|json                          Output format (default: markdown)
  --json                                          Alias for --output json
  --html <path>                                   Write standalone HTML report (single session only)
  --verify-pattern <regex>                        Extra verification command regex (repeatable)
  --strict-docs                                   Require verification for docs-only edits
  --include-snippets                              Include longer redacted output snippets
  --fail-on fake-done|warning|critical            Exit 2 if threshold is triggered
  --limit <N>                                     Maximum results for discover
  -h, --help                                      Show this help message
`;

function defaultIo(): CliIo {
  return {
    stdout(text: string) {
      process.stdout.write(text);
    },
    stderr(text: string) {
      process.stderr.write(text);
    },
  };
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    command: undefined,
    positionals: [],
    format: "auto",
    output: "markdown",
    verifyPatterns: [],
    strictDocs: false,
    includeSnippets: false,
    help: false,
  };

  let i = 0;
  while (i < argv.length) {
    const raw = argv[i]!;
    if (raw === "-h" || raw === "--help") {
      parsed.help = true;
      i += 1;
      continue;
    }

    if (raw.startsWith("--")) {
      const eqIdx = raw.indexOf("=");
      const flag = eqIdx >= 0 ? raw.slice(0, eqIdx) : raw;
      const inlineValue = eqIdx >= 0 ? raw.slice(eqIdx + 1) : undefined;

      const consumeValue = (): string => {
        if (inlineValue !== undefined) {
          return inlineValue;
        }
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          throw new Error(`Missing value for flag ${flag}`);
        }
        i += 1;
        return next;
      };

      switch (flag) {
        case "--format": {
          const val = consumeValue() as FormatFlag;
          if (!VALID_FORMATS.has(val)) {
            throw new Error(
              `Invalid --format value "${val}". Expected auto, claude-code, codex-cli, or gemini-cli.`,
            );
          }
          parsed.format = val;
          break;
        }
        case "--output": {
          const val = consumeValue() as OutputFormat;
          if (!VALID_OUTPUTS.has(val)) {
            throw new Error(`Invalid --output value "${val}". Expected markdown or json.`);
          }
          parsed.output = val;
          break;
        }
        case "--json": {
          parsed.output = "json";
          break;
        }
        case "--html": {
          parsed.htmlPath = consumeValue();
          break;
        }
        case "--verify-pattern": {
          parsed.verifyPatterns.push(consumeValue());
          break;
        }
        case "--strict-docs": {
          parsed.strictDocs = true;
          break;
        }
        case "--include-snippets": {
          parsed.includeSnippets = true;
          break;
        }
        case "--fail-on": {
          const val = consumeValue() as FailOnLevel;
          if (!VALID_FAIL_ON.has(val)) {
            throw new Error(
              `Invalid --fail-on value "${val}". Expected fake-done, warning, or critical.`,
            );
          }
          parsed.failOn = val;
          break;
        }
        case "--limit": {
          const rawLimit = consumeValue();
          const num = Number(rawLimit);
          if (!Number.isInteger(num) || num < 0) {
            throw new Error(
              `Invalid --limit value "${rawLimit}". Expected a non-negative integer.`,
            );
          }
          parsed.limit = num;
          break;
        }
        default:
          throw new Error(`Unknown flag: ${flag}`);
      }
      i += 1;
      continue;
    }

    if (parsed.command === undefined) {
      parsed.command = raw;
    } else {
      parsed.positionals.push(raw);
    }
    i += 1;
  }

  return parsed;
}

function validateVerifyPatterns(patterns: string[]): void {
  for (const pattern of patterns) {
    try {
      new RegExp(pattern, "i");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid --verify-pattern "${pattern}": ${msg}`);
    }
  }
}

async function* streamFileChunks(filePath: string): AsyncIterable<Uint8Array> {
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    if (chunk instanceof Uint8Array) {
      yield chunk;
    } else {
      yield Buffer.from(chunk);
    }
  }
}

async function collectDirectoryFiles(
  rootDir: string,
  currentDir: string,
  depth: number,
  collected: Array<{ fullPath: string; displayPath: string }>,
  skipped: Array<{ path: string; reason: string }>,
): Promise<void> {
  if (depth > MAX_DEPTH) {
    return;
  }

  let entries;
  try {
    entries = await readdir(currentDir, { withFileTypes: true });
  } catch (err) {
    const rel = path.relative(rootDir, currentDir) || path.basename(rootDir);
    skipped.push({
      path: rel.replace(/\\/g, "/"),
      reason: err instanceof Error ? err.message : "Failed to read directory",
    });
    return;
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      continue;
    }
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIR_NAMES.has(entry.name)) {
        continue;
      }
      if (depth < MAX_DEPTH) {
        await collectDirectoryFiles(rootDir, fullPath, depth + 1, collected, skipped);
      }
      continue;
    }
    if (entry.isFile()) {
      const rel = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      collected.push({ fullPath, displayPath: rel });
    }
  }
}

function shouldFailOnReport(report: AuditReport, failOn: FailOnLevel): boolean {
  if (failOn === "fake-done") {
    return report.verdict === "FAKE_DONE";
  }
  if (failOn === "critical") {
    return report.verdict === "FAKE_DONE" || report.findings.some((f) => f.severity === "critical");
  }
  return (
    report.verdict === "FAKE_DONE" ||
    report.findings.some((f) => f.severity === "critical" || f.severity === "warning")
  );
}

function evaluateFailOnExitCode(reports: AuditReport[], failOn?: FailOnLevel): number {
  if (!failOn) {
    return 0;
  }
  return reports.some((r) => shouldFailOnReport(r, failOn)) ? 2 : 0;
}

async function resolveReportTemplateHtml(io: CliIo): Promise<string> {
  if (io.embeddedTemplateHtml && io.embeddedTemplateHtml.length > 0) {
    return io.embeddedTemplateHtml;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(here, "../../../apps/web/dist-report/report.html");
  try {
    return await readFile(candidate, "utf8");
  } catch {
    throw new Error(
      `Standalone HTML report template not available. Run "npm run build:report" first.`,
    );
  }
}

async function writeHtmlReportFile(
  report: AuditReport,
  htmlPath: string,
  io: CliIo,
): Promise<void> {
  const templateHtml = await resolveReportTemplateHtml(io);
  const rendered = renderHtmlReport(report, templateHtml);
  const parentDir = path.dirname(path.resolve(htmlPath));
  await mkdir(parentDir, { recursive: true });
  await writeFile(htmlPath, rendered, "utf8");
}

function formatDiscoverMarkdown(traces: DiscoveredTrace[]): string {
  if (traces.length === 0) {
    return "No local agent traces found.\n";
  }
  const lines: string[] = [
    "# Discovered Agent Traces",
    "",
    "| Format | Modified | Size (bytes) | Subagents | Path |",
    "| --- | --- | ---: | ---: | --- |",
  ];
  for (const t of traces) {
    const subCount = t.subagentPaths?.length ?? 0;
    lines.push(
      `| \`${t.format}\` | ${t.modifiedAt} | ${t.sizeBytes} | ${subCount} | \`${t.path}\` |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function auditSingleFilePath(
  filePath: string,
  displayLabel: string,
  options: AuditOptions,
): Promise<AuditReport> {
  const subagentPaths = filePath.toLowerCase().endsWith(".jsonl")
    ? await findClaudeSubagents(filePath)
    : [];
  const subagentSessionIds = subagentPaths.map((p) => path.basename(p, path.extname(p)));

  return auditTraceStream(streamFileChunks(filePath), {
    ...options,
    sourceLabel: displayLabel,
    ...(subagentSessionIds.length > 0 ? { subagentSessionIds } : {}),
  });
}

async function runDemoCommand(parsed: ParsedArgs, io: CliIo): Promise<number> {
  const scenarioId = parsed.positionals[0];
  if (!scenarioId) {
    io.stderr(
      `Missing demo scenario name. Available: ${DEMO_SCENARIOS.map((s) => s.id).join(", ")}\n`,
    );
    return 1;
  }

  const scenario = DEMO_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    io.stderr(
      `Unknown demo scenario "${scenarioId}". Available: ${DEMO_SCENARIOS.map((s) => s.id).join(", ")}\n`,
    );
    return 1;
  }

  const report = await auditTrace(scenario.rawContent, {
    format: parsed.format === "auto" ? scenario.format : parsed.format,
    sourceLabel: `${scenario.id}.${scenario.format === "gemini-cli" ? "json" : "jsonl"}`,
    strictDocs: parsed.strictDocs,
    verifyPatterns: parsed.verifyPatterns,
    includeSnippets: parsed.includeSnippets,
  });

  if (parsed.htmlPath) {
    await writeHtmlReportFile(report, parsed.htmlPath, io);
  }

  if (parsed.output === "json") {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.stdout(`${formatAuditMarkdown(report)}\n`);
  }

  return evaluateFailOnExitCode([report], parsed.failOn);
}

async function runDiscoverCommand(parsed: ParsedArgs, io: CliIo): Promise<number> {
  const traces = await discoverTraces({
    format: parsed.format === "auto" ? undefined : parsed.format,
    limit: parsed.limit,
  });

  if (parsed.output === "json") {
    io.stdout(`${JSON.stringify(traces, null, 2)}\n`);
  } else {
    io.stdout(formatDiscoverMarkdown(traces));
  }
  return 0;
}

async function runAuditCommand(parsed: ParsedArgs, io: CliIo): Promise<number> {
  if (parsed.positionals.length === 0) {
    io.stderr("Missing target file or directory path for audit command.\n");
    return 1;
  }

  const auditOptions: AuditOptions = {
    format: parsed.format,
    strictDocs: parsed.strictDocs,
    verifyPatterns: parsed.verifyPatterns,
    includeSnippets: parsed.includeSnippets,
  };

  // Single target file fast-path
  if (parsed.positionals.length === 1) {
    const target = parsed.positionals[0]!;
    let targetStat;
    try {
      targetStat = await stat(target);
    } catch (err) {
      io.stderr(
        `Unable to access "${target}": ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 1;
    }

    if (targetStat.isFile()) {
      const report = await auditSingleFilePath(target, path.basename(target), auditOptions);
      if (parsed.htmlPath) {
        await writeHtmlReportFile(report, parsed.htmlPath, io);
      }
      if (parsed.output === "json") {
        io.stdout(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        io.stdout(`${formatAuditMarkdown(report)}\n`);
      }
      return evaluateFailOnExitCode([report], parsed.failOn);
    }
  }

  // Multi-file or directory batch mode
  if (parsed.htmlPath) {
    io.stderr(
      "Error: --html standalone report export only supports auditing a single session file in v1.\n",
    );
    return 1;
  }

  const filesToAudit: Array<{ fullPath: string; displayPath: string }> = [];
  const skippedFiles: Array<{ path: string; reason: string }> = [];

  for (const target of parsed.positionals) {
    let targetStat;
    try {
      targetStat = await stat(target);
    } catch (err) {
      skippedFiles.push({
        path: target.replace(/\\/g, "/"),
        reason: err instanceof Error ? err.message : "Unable to access path",
      });
      continue;
    }

    if (targetStat.isDirectory()) {
      await collectDirectoryFiles(target, target, 0, filesToAudit, skippedFiles);
    } else if (targetStat.isFile()) {
      filesToAudit.push({
        fullPath: target,
        displayPath: path.basename(target),
      });
    } else {
      skippedFiles.push({
        path: target.replace(/\\/g, "/"),
        reason: "Not a regular file or directory",
      });
    }
  }

  const reports: AuditReport[] = [];
  for (const item of filesToAudit) {
    try {
      const report = await auditSingleFilePath(item.fullPath, item.displayPath, auditOptions);
      reports.push(report);
    } catch (err) {
      skippedFiles.push({
        path: item.displayPath,
        reason: err instanceof Error ? err.message : "Failed to parse trace",
      });
    }
  }

  if (reports.length === 0) {
    io.stderr(`No valid trace sessions found (${skippedFiles.length} file(s) skipped).\n`);
    return 1;
  }

  const batch = buildBatchReport(reports, skippedFiles);
  if (parsed.output === "json") {
    io.stdout(`${JSON.stringify(batch, null, 2)}\n`);
  } else {
    io.stdout(`${formatBatchMarkdown(batch)}\n`);
  }

  return evaluateFailOnExitCode(reports, parsed.failOn);
}

export async function runCli(argv: string[], io?: CliIo): Promise<number> {
  const effectiveIo = io ?? defaultIo();

  try {
    const parsed = parseCliArgs(argv);

    if (parsed.help || parsed.command === "help") {
      effectiveIo.stdout(USAGE_TEXT);
      return 0;
    }

    validateVerifyPatterns(parsed.verifyPatterns);

    switch (parsed.command) {
      case "audit":
        return await runAuditCommand(parsed, effectiveIo);
      case "discover":
        return await runDiscoverCommand(parsed, effectiveIo);
      case "demo":
        return await runDemoCommand(parsed, effectiveIo);
      case undefined:
        effectiveIo.stderr("Missing command. Use audit, discover, or demo (or --help).\n");
        return 1;
      default:
        effectiveIo.stderr(
          `Unknown command "${parsed.command}". Expected audit, discover, or demo.\n`,
        );
        return 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    effectiveIo.stderr(`Error: ${message}\n`);
    return 1;
  }
}
