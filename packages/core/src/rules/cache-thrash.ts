import { redactSecrets, sanitizePath, truncateSnippet } from "../redact.js";
import type {
  AuditFinding,
  NormalizedUsage,
  ToolOutcome,
  ToolOutcomeStatus,
  TraceSession,
  TraceTurn,
} from "../schema.js";
import {
  classifyToolInvocation,
  extractEffectiveMutationPaths,
  extractToolOutcomeStatus,
} from "./classify.js";

export interface CacheAndLoopEvaluation {
  findings: AuditFinding[];
  cacheBustCount: number;
  retrySpiralCount: number;
  turnGapsMs: Map<number, number>;
}

const FIVE_MINUTES_MS = 5 * 60 * 1000;
const SIXTY_MINUTES_MS = 60 * 60 * 1000;
const MIN_PRIOR_CACHE_READ = 1_000;
const SURGE_MIN_TOKENS = 2_000;
const CRITICAL_SURGE_TOKENS = 20_000;

function parseTimestampMs(timestamp?: string): number | undefined {
  if (!timestamp) {
    return undefined;
  }
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : undefined;
}

function resolveOutcomeStatus(outcome: ToolOutcome | undefined): ToolOutcomeStatus {
  if (!outcome) {
    return "unknown";
  }

  const extracted = extractToolOutcomeStatus({
    exitCode: outcome.exitCode,
    isError: outcome.isError,
    rawOutput: outcome.redactedSnippet,
  });

  if (extracted !== "unknown") {
    return extracted;
  }

  if (outcome.status === "pass" || outcome.status === "fail") {
    return outcome.status;
  }

  return "unknown";
}

function normalizeCommand(rawCommand: string): string {
  return rawCommand.trim().replace(/\s+/g, " ");
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatEvidence(text: string): string {
  return truncateSnippet(redactSecrets(text), 240);
}

function getRelevantSurge(
  usage: NormalizedUsage,
  prevUsage?: NormalizedUsage,
): { fieldName: string; tokens: number; prevTokens: number } {
  if (usage.providerAccounting === "inclusive-cached") {
    return {
      fieldName: "uncachedInput",
      tokens: usage.uncachedInput,
      prevTokens: prevUsage?.uncachedInput ?? 0,
    };
  }
  return {
    fieldName: "cacheWrite",
    tokens: usage.cacheWrite,
    prevTokens: prevUsage?.cacheWrite ?? 0,
  };
}

export function evaluateCacheAndLoops(session: TraceSession): CacheAndLoopEvaluation {
  const findings: AuditFinding[] = [];
  const turnGapsMs = new Map<number, number>();

  let findingSeq = 0;
  const nextId = (prefix: string): string => {
    findingSeq += 1;
    return `${prefix}-${findingSeq}`;
  };

  const cacheBustTurns = new Set<number>();
  let retrySpiralCount = 0;

  // --- Pass 1: Inter-turn gaps, cache busts (TTL / prefix / compaction), and model switches ---
  let prevUsageTurn: TraceTurn | undefined;
  let prevUsageTimestampMs: number | undefined;
  let prevAnyTimestampMs: number | undefined;
  let prevAssistantModel: string | undefined;
  let prevAssistantTurnIndex: number | undefined;
  let prevAssistantCacheRead: number | undefined;
  let pendingCompactionTurn: TraceTurn | undefined;

  for (const turn of session.turns) {
    const currMs = parseTimestampMs(turn.timestamp);

    if (turn.usage) {
      let gapMs: number | undefined;
      if (
        currMs !== undefined &&
        prevUsageTimestampMs !== undefined &&
        currMs >= prevUsageTimestampMs
      ) {
        gapMs = currMs - prevUsageTimestampMs;
        turnGapsMs.set(turn.index, gapMs);
      }

      const usage = turn.usage;
      const prevUsage = prevUsageTurn?.usage;
      const isExplicitCompaction =
        turn.isCompaction === true || pendingCompactionTurn !== undefined;
      const compactionTurn = turn.isCompaction === true ? turn : pendingCompactionTurn;

      let emittedCacheBust = false;

      // Rule: CACHE_BUST_TTL
      if (
        !isExplicitCompaction &&
        prevUsage &&
        prevUsageTurn &&
        prevUsage.cacheRead >= MIN_PRIOR_CACHE_READ &&
        gapMs !== undefined
      ) {
        const uses1hTier = prevUsage.cacheWrite1h !== undefined && prevUsage.cacheWrite1h > 0;
        const ttlThresholdMs = uses1hTier ? SIXTY_MINUTES_MS : FIVE_MINUTES_MS;
        const readDropRatio = (prevUsage.cacheRead - usage.cacheRead) / prevUsage.cacheRead;
        const surge = getRelevantSurge(usage, prevUsage);
        const hasSpike =
          surge.tokens > 0 && (surge.tokens >= SURGE_MIN_TOKENS || surge.tokens > surge.prevTokens);

        if (gapMs >= ttlThresholdMs && readDropRatio > 0.4 && hasSpike) {
          emittedCacheBust = true;
          cacheBustTurns.add(turn.index);
          const tierLabel = uses1hTier ? "1h" : "5m";
          const dropPct = Math.round(readDropRatio * 100);
          findings.push({
            id: nextId("cache-bust-ttl"),
            rule: "CACHE_BUST_TTL",
            engine: "cache",
            severity: "warning",
            turnIndex: turn.index,
            relatedTurnIndices: [prevUsageTurn.index, turn.index],
            title: formatEvidence(
              `Prompt cache expired after ${formatDuration(gapMs)} idle gap (${tierLabel} TTL)`,
            ),
            detail: formatEvidence(
              `Turn ${turn.index} followed a ${formatDuration(gapMs)} gap (exceeding ${tierLabel} TTL), dropping cacheRead by ${dropPct}% (${prevUsage.cacheRead} -> ${usage.cacheRead}) while ${surge.fieldName} spiked to ${surge.tokens}.`,
            ),
            evidence: [
              formatEvidence(
                `Gap: ${formatDuration(gapMs)} (${tierLabel} TTL); cacheRead ${prevUsage.cacheRead} -> ${usage.cacheRead} (-${dropPct}%)`,
              ),
              formatEvidence(`${surge.fieldName}: ${surge.prevTokens} -> ${surge.tokens} tokens`),
            ],
          });
        }
      }

      // Rule: CACHE_BUST_PREFIX (explicit compaction OR short-gap >50% drop + surge)
      if (!emittedCacheBust) {
        const surge = getRelevantSurge(usage, prevUsage);
        const meetsSurge =
          surge.tokens >= SURGE_MIN_TOKENS ||
          (surge.prevTokens > 0 && surge.tokens >= surge.prevTokens * 2);

        const shortGapDrop =
          prevUsage !== undefined &&
          prevUsageTurn !== undefined &&
          prevUsage.cacheRead >= MIN_PRIOR_CACHE_READ &&
          gapMs !== undefined &&
          gapMs < FIVE_MINUTES_MS &&
          (prevUsage.cacheRead - usage.cacheRead) / prevUsage.cacheRead > 0.5 &&
          meetsSurge;

        if (isExplicitCompaction || shortGapDrop) {
          cacheBustTurns.add(turn.index);
          const severity = surge.tokens >= CRITICAL_SURGE_TOKENS ? "critical" : "warning";
          const related = new Set<number>([turn.index]);
          if (prevUsageTurn) {
            related.add(prevUsageTurn.index);
          }
          if (compactionTurn) {
            related.add(compactionTurn.index);
          }

          const dropPct =
            prevUsage && prevUsage.cacheRead > 0
              ? Math.round(((prevUsage.cacheRead - usage.cacheRead) / prevUsage.cacheRead) * 100)
              : undefined;

          const reasonLabel = isExplicitCompaction
            ? "Context compaction invalidated the prompt cache"
            : `Prompt cache prefix invalidated within ${formatDuration(gapMs ?? 0)}`;

          const evidence: string[] = [];
          if (isExplicitCompaction && compactionTurn) {
            evidence.push(
              formatEvidence(
                `Compaction event on turn ${compactionTurn.index}${compactionTurn.textSummary ? `: ${compactionTurn.textSummary}` : ""}`,
              ),
            );
          } else if (prevUsage && dropPct !== undefined) {
            evidence.push(
              formatEvidence(
                `Short gap (${formatDuration(gapMs ?? 0)}): cacheRead ${prevUsage.cacheRead} -> ${usage.cacheRead} (-${dropPct}%)`,
              ),
            );
          }
          evidence.push(
            formatEvidence(
              `${surge.fieldName} surge: ${surge.prevTokens} -> ${surge.tokens} tokens`,
            ),
          );

          findings.push({
            id: nextId("cache-bust-prefix"),
            rule: "CACHE_BUST_PREFIX",
            engine: "cache",
            severity,
            turnIndex: turn.index,
            relatedTurnIndices: Array.from(related),
            title: formatEvidence(reasonLabel),
            detail: formatEvidence(
              `${reasonLabel} on turn ${turn.index} with ${surge.fieldName} at ${surge.tokens} tokens (${severity === "critical" ? ">= 20,000 critical threshold" : "prefix rebuild"}).`,
            ),
            evidence,
          });
        }
      }

      pendingCompactionTurn = undefined;
      prevUsageTurn = turn;
      prevUsageTimestampMs = currMs;
    } else {
      if (
        currMs !== undefined &&
        prevAnyTimestampMs !== undefined &&
        currMs >= prevAnyTimestampMs
      ) {
        turnGapsMs.set(turn.index, currMs - prevAnyTimestampMs);
      }
      if (turn.isCompaction === true) {
        pendingCompactionTurn = turn;
      }
    }

    if (currMs !== undefined) {
      prevAnyTimestampMs = currMs;
    }

    // Rule: MODEL_SWITCH_BUST
    if (turn.role === "assistant" && turn.model && turn.model.trim().length > 0) {
      const currModel = turn.model.trim();
      if (prevAssistantModel && currModel !== prevAssistantModel) {
        const droppedCache =
          prevAssistantCacheRead !== undefined &&
          prevAssistantCacheRead >= MIN_PRIOR_CACHE_READ &&
          turn.usage !== undefined &&
          (prevAssistantCacheRead - turn.usage.cacheRead) / prevAssistantCacheRead > 0.4;

        const severity = droppedCache ? "warning" : "info";
        if (droppedCache) {
          cacheBustTurns.add(turn.index);
        }

        const evidence = [formatEvidence(`Model changed: ${prevAssistantModel} -> ${currModel}`)];
        if (droppedCache && prevAssistantCacheRead !== undefined && turn.usage) {
          const dropPct = Math.round(
            ((prevAssistantCacheRead - turn.usage.cacheRead) / prevAssistantCacheRead) * 100,
          );
          evidence.push(
            formatEvidence(
              `cacheRead dropped ${dropPct}% (${prevAssistantCacheRead} -> ${turn.usage.cacheRead})`,
            ),
          );
        }

        findings.push({
          id: nextId("model-switch-bust"),
          rule: "MODEL_SWITCH_BUST",
          engine: "cache",
          severity,
          turnIndex: turn.index,
          relatedTurnIndices:
            prevAssistantTurnIndex !== undefined
              ? [prevAssistantTurnIndex, turn.index]
              : [turn.index],
          title: formatEvidence(
            `Assistant model switched from ${prevAssistantModel} to ${currModel}`,
          ),
          detail: formatEvidence(
            `Model changed from "${prevAssistantModel}" to "${currModel}" on turn ${turn.index}${droppedCache ? ", accompanied by a >40% cacheRead drop" : ""}.`,
          ),
          evidence,
        });
      }

      prevAssistantModel = currModel;
      prevAssistantTurnIndex = turn.index;
      if (turn.usage) {
        prevAssistantCacheRead = turn.usage.cacheRead;
      }
    }
  }

  // Handle trailing compaction event with no subsequent usage turn
  if (pendingCompactionTurn) {
    cacheBustTurns.add(pendingCompactionTurn.index);
    findings.push({
      id: nextId("cache-bust-prefix"),
      rule: "CACHE_BUST_PREFIX",
      engine: "cache",
      severity: "warning",
      turnIndex: pendingCompactionTurn.index,
      relatedTurnIndices: [pendingCompactionTurn.index],
      title: formatEvidence("Context compaction invalidated the prompt cache"),
      detail: formatEvidence(
        `Explicit compaction event recorded on turn ${pendingCompactionTurn.index}.`,
      ),
      evidence: [
        formatEvidence(
          pendingCompactionTurn.textSummary
            ? `Compaction: ${pendingCompactionTurn.textSummary}`
            : `Compaction event on turn ${pendingCompactionTurn.index}`,
        ),
      ],
    });
  }

  // --- Pass 2: Tool loops (RETRY_SPIRAL) and redundant reads (REDUNDANT_FILE_READ) ---
  const outcomeById = new Map<string, ToolOutcome>();
  for (const turn of session.turns) {
    for (const outcome of turn.toolOutcomes) {
      outcomeById.set(outcome.invocationId, outcome);
    }
  }

  interface FailRecord {
    turnIndex: number;
    invocationId: string;
    label: string;
    snippet?: string;
  }

  let consecutiveFails: FailRecord[] = [];
  const reportedSpiralInvocationIds = new Set<string>();
  const identicalCmdFails = new Map<string, FailRecord[]>();
  const readsByPath = new Map<string, number[]>();

  const flushConsecutiveFails = (): void => {
    if (consecutiveFails.length >= 3) {
      retrySpiralCount += 1;
      const lastFail = consecutiveFails[consecutiveFails.length - 1]!;
      const relatedTurns = Array.from(new Set(consecutiveFails.map((f) => f.turnIndex)));
      for (const rec of consecutiveFails) {
        reportedSpiralInvocationIds.add(rec.invocationId);
      }
      const evidence: string[] = [
        formatEvidence(
          `${consecutiveFails.length} consecutive failing tool outcomes across turn(s) ${relatedTurns.join(", ")}`,
        ),
        formatEvidence(`Last failed call: ${lastFail.label}`),
      ];
      if (lastFail.snippet) {
        evidence.push(formatEvidence(`Output: ${lastFail.snippet}`));
      }
      findings.push({
        id: nextId("retry-spiral"),
        rule: "RETRY_SPIRAL",
        engine: "cache",
        severity: "warning",
        turnIndex: lastFail.turnIndex,
        relatedTurnIndices: relatedTurns,
        title: formatEvidence(
          `Retry spiral: ${consecutiveFails.length} consecutive failing tool calls`,
        ),
        detail: formatEvidence(
          `${consecutiveFails.length} consecutive tool calls failed without a passing recovery (ending on turn ${lastFail.turnIndex}).`,
        ),
        evidence,
      });
    }
    consecutiveFails = [];
  };

  const flushIdenticalCmdEntry = (cmd: string, records: FailRecord[]): void => {
    if (records.length >= 3) {
      const allAlreadyReported = records.every((r) =>
        reportedSpiralInvocationIds.has(r.invocationId),
      );
      if (!allAlreadyReported) {
        retrySpiralCount += 1;
        const lastFail = records[records.length - 1]!;
        const relatedTurns = Array.from(new Set(records.map((r) => r.turnIndex)));
        for (const rec of records) {
          reportedSpiralInvocationIds.add(rec.invocationId);
        }
        const evidence: string[] = [
          formatEvidence(`Repeated failing command (${records.length}x): ${cmd}`),
        ];
        if (lastFail.snippet) {
          evidence.push(formatEvidence(`Output: ${lastFail.snippet}`));
        }
        findings.push({
          id: nextId("retry-spiral"),
          rule: "RETRY_SPIRAL",
          engine: "cache",
          severity: "warning",
          turnIndex: lastFail.turnIndex,
          relatedTurnIndices: relatedTurns,
          title: formatEvidence(
            `Retry spiral: identical command failed ${records.length} times without an edit`,
          ),
          detail: formatEvidence(
            `Command ran and failed ${records.length} times without an intervening code edit (turns ${relatedTurns.join(", ")}).`,
          ),
          evidence,
        });
      }
    }
  };

  const flushIdenticalCmdFails = (): void => {
    for (const [cmd, records] of identicalCmdFails.entries()) {
      flushIdenticalCmdEntry(cmd, records);
    }
    identicalCmdFails.clear();
  };

  const flushRedundantReadsForPath = (filePath: string): void => {
    const turnIndices = readsByPath.get(filePath);
    if (turnIndices && turnIndices.length >= 3) {
      const lastTurn = turnIndices[turnIndices.length - 1]!;
      const uniqueTurns = Array.from(new Set(turnIndices));
      findings.push({
        id: nextId("redundant-file-read"),
        rule: "REDUNDANT_FILE_READ",
        engine: "cache",
        severity: "info",
        turnIndex: lastTurn,
        relatedTurnIndices: uniqueTurns,
        title: formatEvidence(
          `Redundant file read: ${filePath} read ${turnIndices.length} times without edits`,
        ),
        detail: formatEvidence(
          `File "${filePath}" was read ${turnIndices.length} times (turns ${uniqueTurns.join(", ")}) with no intervening edit to that file.`,
        ),
        evidence: [formatEvidence(`Path: ${filePath} (${turnIndices.length} unmodified reads)`)],
      });
    }
    readsByPath.delete(filePath);
  };

  for (const turn of session.turns) {
    const seenOutcomeIdsInTurn = new Set<string>();

    for (const inv of turn.toolCalls) {
      const classified = classifyToolInvocation(inv);
      const outcome = outcomeById.get(inv.id);
      if (outcome) {
        seenOutcomeIdsInTurn.add(inv.id);
      }
      const status = resolveOutcomeStatus(outcome);

      if (status !== "fail") {
        flushConsecutiveFails();
      }

      if (status !== "fail" && (classified.isCodeMutation || inv.kind === "edit")) {
        flushIdenticalCmdFails();
        for (const p of extractEffectiveMutationPaths(inv)) {
          const norm = sanitizePath(p);
          if (norm.length > 0) {
            flushRedundantReadsForPath(norm);
          }
        }
      }

      if (inv.kind === "read") {
        for (const p of inv.targetPaths) {
          const norm = sanitizePath(p);
          if (norm.length > 0) {
            const list = readsByPath.get(norm) ?? [];
            list.push(turn.index);
            readsByPath.set(norm, list);
          }
        }
      }

      if (status === "fail") {
        const label = inv.rawCommand ? `${inv.name}: ${inv.rawCommand}` : inv.name;
        const rec: FailRecord = {
          turnIndex: turn.index,
          invocationId: inv.id,
          label,
          snippet: outcome?.redactedSnippet,
        };
        consecutiveFails.push(rec);

        if (inv.kind === "shell" && inv.rawCommand && inv.rawCommand.trim().length > 0) {
          const normCmd = normalizeCommand(inv.rawCommand);
          const list = identicalCmdFails.get(normCmd) ?? [];
          list.push(rec);
          identicalCmdFails.set(normCmd, list);
        }
      } else if (
        status === "pass" &&
        inv.kind === "shell" &&
        inv.rawCommand &&
        inv.rawCommand.trim().length > 0
      ) {
        const normCmd = normalizeCommand(inv.rawCommand);
        const existing = identicalCmdFails.get(normCmd);
        if (existing) {
          if (existing.length >= 3) {
            flushIdenticalCmdEntry(normCmd, existing);
          }
          identicalCmdFails.delete(normCmd);
        }
      }
    }

    // Handle orphaned outcomes in this turn (no matching invocation on this turn)
    for (const outcome of turn.toolOutcomes) {
      if (seenOutcomeIdsInTurn.has(outcome.invocationId)) {
        continue;
      }
      const status = resolveOutcomeStatus(outcome);
      if (status === "fail") {
        consecutiveFails.push({
          turnIndex: turn.index,
          invocationId: outcome.invocationId,
          label: outcome.invocationId,
          snippet: outcome.redactedSnippet,
        });
      } else {
        flushConsecutiveFails();
      }
    }
  }

  flushConsecutiveFails();
  flushIdenticalCmdFails();
  for (const filePath of Array.from(readsByPath.keys())) {
    flushRedundantReadsForPath(filePath);
  }

  return {
    findings,
    cacheBustCount: cacheBustTurns.size,
    retrySpiralCount,
    turnGapsMs,
  };
}
