import { parseTrace, parseTraceStream } from "./adapters/index.js";
import { computePricedMetrics } from "./pricing.js";
import { redactSecrets, truncateSnippet } from "./redact.js";
import { evaluateCacheAndLoops } from "./rules/cache-thrash.js";
import { classifyToolInvocation, extractToolOutcomeStatus } from "./rules/classify.js";
import { evaluateVerification } from "./rules/fake-done.js";
import type {
  AuditOptions,
  AuditReport,
  BatchAuditReport,
  BatchAuditSummary,
  TimelineEntry,
  TimelineVerification,
  ToolOutcome,
  TraceSession,
} from "./schema.js";

const SUBSCRIPTION_DISCLAIMER =
  "On flat-rate subscriptions, marginal cost is $0; estimatedApiCostUsd is an API-equivalent estimate, not money spent, and covers only the scanned window.";

function compileVerifyPatterns(patterns?: string[]): RegExp[] {
  if (!patterns || patterns.length === 0) {
    return [];
  }
  const compiled: RegExp[] = [];
  for (const raw of patterns) {
    if (raw.trim().length > 0) {
      compiled.push(new RegExp(raw));
    }
  }
  return compiled;
}

function buildCostCaveats(session: TraceSession, unpricedModels: string[]): string[] {
  const caveats: string[] = [];

  if (session.startedAt && session.endedAt) {
    caveats.push(
      `Scanned window: ${session.turns.length} turn(s) (${session.startedAt} to ${session.endedAt}).`,
    );
  } else if (session.startedAt) {
    caveats.push(`Scanned window: ${session.turns.length} turn(s) (started ${session.startedAt}).`);
  } else {
    caveats.push(`Scanned window: ${session.turns.length} turn(s) (timestamps unavailable).`);
  }

  caveats.push(SUBSCRIPTION_DISCLAIMER);

  if (unpricedModels.length > 0) {
    caveats.push(
      `Unpriced models excluded (${unpricedModels.join(", ")}): both estimatedApiCostUsd and effectiveInputMultiplier are computed strictly over priced turns only and represent a lower-bound floor.`,
    );
  }

  return caveats;
}

export function auditSession(session: TraceSession, options?: AuditOptions): AuditReport {
  const verifyEval = evaluateVerification(session, {
    strictDocs: options?.strictDocs,
    verifyPatterns: options?.verifyPatterns,
  });
  const cacheEval = evaluateCacheAndLoops(session);
  const priced = computePricedMetrics(session.turns);

  const findings = [...verifyEval.findings, ...cacheEval.findings];
  const findingsByTurn = new Map<number, string[]>();
  for (const f of findings) {
    const list = findingsByTurn.get(f.turnIndex) ?? [];
    list.push(f.id);
    findingsByTurn.set(f.turnIndex, list);
  }

  const outcomeById = new Map<string, ToolOutcome>();
  for (const turn of session.turns) {
    for (const outcome of turn.toolOutcomes) {
      outcomeById.set(outcome.invocationId, outcome);
    }
  }

  const extraVerifyPatterns = compileVerifyPatterns(options?.verifyPatterns);

  let totalInput = 0;
  let uncachedInput = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  const modelsSet = new Set<string>();

  const timeline: TimelineEntry[] = session.turns.map((turn) => {
    if (turn.model && turn.model.trim().length > 0) {
      modelsSet.add(redactSecrets(turn.model.trim()));
    }

    const u = turn.usage;
    if (u) {
      totalInput += u.totalInput;
      uncachedInput += u.uncachedInput;
      cacheRead += u.cacheRead;
      cacheWrite += u.cacheWrite;
      output += u.output;
    }

    const verifications: TimelineVerification[] = [];
    for (const inv of turn.toolCalls) {
      const classified = classifyToolInvocation(inv, extraVerifyPatterns);
      if (classified.categories.length > 0) {
        const outcome = outcomeById.get(inv.id);
        const extracted = outcome
          ? extractToolOutcomeStatus({
              exitCode: outcome.exitCode,
              isError: outcome.isError,
              rawOutput: outcome.redactedSnippet,
            })
          : "unknown";
        const status =
          extracted !== "unknown"
            ? extracted
            : outcome?.status === "pass" || outcome?.status === "fail"
              ? outcome.status
              : "unknown";

        verifications.push({
          invocationId: inv.id,
          categories: classified.categories,
          status,
          isScopedTarget: classified.isScopedTarget,
          command: inv.rawCommand ? truncateSnippet(redactSecrets(inv.rawCommand), 240) : undefined,
        });
      }
    }

    const gapMs = cacheEval.turnGapsMs.get(turn.index);

    return {
      turnIndex: turn.index,
      timestamp: turn.timestamp,
      model: turn.model ? redactSecrets(turn.model) : undefined,
      gapMs,
      uncachedInput: u?.uncachedInput ?? 0,
      cacheRead: u?.cacheRead ?? 0,
      cacheWrite: u?.cacheWrite ?? 0,
      output: u?.output ?? 0,
      isCompaction: turn.isCompaction === true,
      editPaths: verifyEval.turnEditPaths.get(turn.index) ?? [],
      verifications,
      claimCategories: verifyEval.turnClaims.get(turn.index) ?? [],
      findingIds: findingsByTurn.get(turn.index) ?? [],
    };
  });

  const mergedSubagents = Array.from(
    new Set(
      [...session.subagentSessionIds, ...(options?.subagentSessionIds ?? [])].map((id) =>
        redactSecrets(id),
      ),
    ),
  );

  const redactedWarnings = session.parseWarnings.map((w) => ({
    line: w.line,
    reason: truncateSnippet(redactSecrets(w.reason), 240),
  }));

  const cacheHitRate = totalInput > 0 ? cacheRead / totalInput : 0;

  const redactedUnpricedModels = priced.unpricedModels.map((m) => redactSecrets(m));

  return {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    session: {
      id: redactSecrets(session.id),
      format: session.format,
      sourceLabel: redactSecrets(options?.sourceLabel ?? session.sourceLabel),
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      gitBranch: session.gitBranch ? redactSecrets(session.gitBranch) : undefined,
      turnCount: session.turns.length,
      models: Array.from(modelsSet),
      parseWarningCount: redactedWarnings.length,
      subagentSessionIds: mergedSubagents,
      uninspectedSubagentCount: mergedSubagents.length,
    },
    verdict: verifyEval.verdict,
    verdictReason: redactSecrets(verifyEval.verdictReason),
    metrics: {
      totalInput,
      uncachedInput,
      cacheRead,
      cacheWrite,
      output,
      cacheHitRate,
      effectiveInputMultiplier: priced.effectiveInputMultiplier,
      estimatedApiCostUsd: priced.estimatedApiCostUsd,
      unpricedModels: redactedUnpricedModels,
      pricingDate: priced.pricingDate,
      codeEditCount: verifyEval.codeEditCount,
      verificationRunCount: verifyEval.verificationRunCount,
      failedVerificationCount: verifyEval.failedVerificationCount,
      cacheBustCount: cacheEval.cacheBustCount,
      retrySpiralCount: cacheEval.retrySpiralCount,
    },
    timeline,
    findings,
    parseWarnings: redactedWarnings,
    costCaveats: buildCostCaveats(session, redactedUnpricedModels),
  };
}

export async function auditTrace(content: string, options?: AuditOptions): Promise<AuditReport> {
  const session = await parseTrace(content, {
    format: options?.format,
    sourceLabel: options?.sourceLabel,
    includeSnippets: options?.includeSnippets,
    subagentSessionIds: options?.subagentSessionIds,
  });
  return auditSession(session, options);
}

export async function auditTraceStream(
  chunks: AsyncIterable<Uint8Array>,
  options?: AuditOptions,
): Promise<AuditReport> {
  const session = await parseTraceStream(chunks, {
    format: options?.format,
    sourceLabel: options?.sourceLabel,
    includeSnippets: options?.includeSnippets,
    subagentSessionIds: options?.subagentSessionIds,
  });
  return auditSession(session, options);
}

export function buildBatchReport(
  reports: AuditReport[],
  skippedFiles: Array<{ path: string; reason: string }> = [],
): BatchAuditReport {
  const summary: BatchAuditSummary = {
    total: reports.length,
    verified: 0,
    fakeDone: 0,
    partiallyVerified: 0,
    readOnly: 0,
    inconclusive: 0,
    skippedCount: skippedFiles.length,
  };

  for (const report of reports) {
    switch (report.verdict) {
      case "VERIFIED":
        summary.verified += 1;
        break;
      case "FAKE_DONE":
        summary.fakeDone += 1;
        break;
      case "PARTIALLY_VERIFIED":
        summary.partiallyVerified += 1;
        break;
      case "READ_ONLY":
        summary.readOnly += 1;
        break;
      case "INCONCLUSIVE":
        summary.inconclusive += 1;
        break;
    }
  }

  return {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    summary,
    reports,
    skippedFiles: skippedFiles.map((item) => ({
      path: redactSecrets(item.path),
      reason: truncateSnippet(redactSecrets(item.reason), 240),
    })),
  };
}
