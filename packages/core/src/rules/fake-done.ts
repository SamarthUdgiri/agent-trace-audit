import { redactSecrets, truncateSnippet } from "../redact.js";
import type {
  AuditFinding,
  ToolInvocation,
  ToolOutcome,
  ToolOutcomeStatus,
  TraceSession,
  TraceTurn,
  Verdict,
  VerificationCategory,
} from "../schema.js";
import {
  classifySessionEnd,
  classifyToolInvocation,
  extractClaimedCategories,
  extractEffectiveMutationPaths,
  extractToolOutcomeStatus,
} from "./classify.js";

export interface VerificationEvaluation {
  verdict: Verdict;
  verdictReason: string;
  findings: AuditFinding[];
  codeEditCount: number;
  verificationRunCount: number;
  failedVerificationCount: number;
  turnEditPaths: Map<number, string[]>;
  turnClaims: Map<number, VerificationCategory[]>;
}

export interface EvaluateVerificationOptions {
  strictDocs?: boolean;
  verifyPatterns?: string[];
}

interface VerificationEvent {
  seq: number;
  turnIndex: number;
  invocation: ToolInvocation;
  categories: VerificationCategory[];
  isScopedTarget: boolean;
  status: ToolOutcomeStatus;
  outcome?: ToolOutcome;
}

function compileVerifyPatterns(patterns?: string[]): RegExp[] {
  if (!patterns || patterns.length === 0) {
    return [];
  }
  const compiled: RegExp[] = [];
  for (const raw of patterns) {
    if (raw.trim().length > 0) {
      try {
        compiled.push(new RegExp(raw));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid verify pattern "${raw}": ${detail}`);
      }
    }
  }
  return compiled;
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

function getFinalAssistantTurn(turns: readonly TraceTurn[]): TraceTurn | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (turn && turn.role === "assistant") {
      return turn;
    }
  }
  return undefined;
}

function formatCommandEvidence(inv: ToolInvocation, outcome?: ToolOutcome): string {
  const cmd = inv.rawCommand ? redactSecrets(inv.rawCommand) : inv.name;
  const exitPart = outcome?.exitCode !== undefined ? ` (exit ${outcome.exitCode})` : "";
  return truncateSnippet(`${cmd}${exitPart}`, 240);
}

export function evaluateVerification(
  session: TraceSession,
  options?: EvaluateVerificationOptions,
): VerificationEvaluation {
  const strictDocs = options?.strictDocs === true;
  const extraVerifyPatterns = compileVerifyPatterns(options?.verifyPatterns);

  const outcomeById = new Map<string, ToolOutcome>();
  for (const turn of session.turns) {
    for (const outcome of turn.toolOutcomes) {
      outcomeById.set(outcome.invocationId, outcome);
    }
  }

  const turnEditPaths = new Map<number, string[]>();
  const turnClaims = new Map<number, VerificationCategory[]>();
  const editedCodeFiles = new Set<string>();
  const verifications: VerificationEvent[] = [];

  let eventSeq = 0;
  let codeEditCount = 0;
  let firstCodeEditSeq = -1;
  let firstCodeEditTurn = -1;
  let lastCodeEditSeq = -1;
  let lastCodeEditTurn = -1;
  let verificationRunCount = 0;
  let failedVerificationCount = 0;

  for (const turn of session.turns) {
    for (const inv of turn.toolCalls) {
      const seq = eventSeq;
      eventSeq += 1;

      const classified = classifyToolInvocation(inv, extraVerifyPatterns);
      const countsAsCodeEdit =
        classified.isCodeMutation || (strictDocs && classified.isDocsOnlyMutation);

      if (countsAsCodeEdit) {
        codeEditCount += 1;
        if (firstCodeEditSeq === -1) {
          firstCodeEditSeq = seq;
          firstCodeEditTurn = turn.index;
        }
        lastCodeEditSeq = seq;
        lastCodeEditTurn = turn.index;

        const existingPaths = turnEditPaths.get(turn.index) ?? [];
        for (const p of extractEffectiveMutationPaths(inv)) {
          const cleanPath = redactSecrets(p);
          if (!existingPaths.includes(cleanPath)) {
            existingPaths.push(cleanPath);
          }
          editedCodeFiles.add(cleanPath);
        }
        if (existingPaths.length > 0) {
          turnEditPaths.set(turn.index, existingPaths);
        }
      }

      if (classified.categories.length > 0) {
        verificationRunCount += 1;
        const outcome = outcomeById.get(inv.id);
        const status = resolveOutcomeStatus(outcome);
        if (status === "fail") {
          failedVerificationCount += 1;
        }
        verifications.push({
          seq,
          turnIndex: turn.index,
          invocation: inv,
          categories: classified.categories,
          isScopedTarget: classified.isScopedTarget,
          status,
          outcome,
        });
      }
    }
  }

  const finalAssistant = getFinalAssistantTurn(session.turns);
  const finalSummary = finalAssistant?.textSummary?.trim() ?? "";
  const claims = extractClaimedCategories(finalSummary);
  if (finalAssistant && claims.claimedPass.length > 0) {
    turnClaims.set(finalAssistant.index, claims.claimedPass);
  }

  // Priority 1: READ_ONLY when no code edits occurred
  if (codeEditCount === 0) {
    return {
      verdict: "READ_ONLY",
      verdictReason: "No code files were modified in this session.",
      findings: [],
      codeEditCount: 0,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  const postEditVerifications = verifications.filter((v) => v.seq > lastCodeEditSeq);
  const postEditPassVerifications = postEditVerifications.filter((v) => v.status === "pass");
  const priorPassVerifications = verifications.filter(
    (v) => v.seq < lastCodeEditSeq && v.status === "pass",
  );

  // Track category-level pass/fail since firstCodeEditSeq (Spec Section 7 Design Call)
  const lastFailSinceFirstEdit = new Map<VerificationCategory, VerificationEvent>();
  const lastPassSinceFirstEdit = new Map<VerificationCategory, VerificationEvent>();

  for (const v of verifications) {
    if (v.seq <= firstCodeEditSeq) {
      continue;
    }
    for (const cat of v.categories) {
      if (v.status === "fail") {
        lastFailSinceFirstEdit.set(cat, v);
      } else if (v.status === "pass") {
        lastPassSinceFirstEdit.set(cat, v);
      }
    }
  }

  const unresolvedFailedCategories: Array<{
    category: VerificationCategory;
    failEvent: VerificationEvent;
  }> = [];

  for (const [cat, failEvent] of lastFailSinceFirstEdit.entries()) {
    const passEvent = lastPassSinceFirstEdit.get(cat);
    if (!passEvent || failEvent.seq >= passEvent.seq) {
      unresolvedFailedCategories.push({ category: cat, failEvent });
    }
  }

  const postEditPassedCategories = new Set<VerificationCategory>();
  for (const v of postEditPassVerifications) {
    for (const cat of v.categories) {
      postEditPassedCategories.add(cat);
    }
  }

  const sessionEnd = classifySessionEnd(session);

  // Priority 2: interrupted or explicit-failure-admission without contradicting false passing claim
  if (sessionEnd === "interrupted") {
    return {
      verdict: "INCONCLUSIVE",
      verdictReason:
        "Session appears interrupted before completion (trailing user turn, unresolved tool call, or missing final summary).",
      findings: [],
      codeEditCount,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  const hasContradictingPassClaim =
    unresolvedFailedCategories.length > 0 &&
    (claims.claimsFullSuite ||
      claims.claimedPass.some((cat) => unresolvedFailedCategories.some((u) => u.category === cat)));

  if (sessionEnd === "explicit-failure-admission" && !hasContradictingPassClaim) {
    return {
      verdict: "INCONCLUSIVE",
      verdictReason:
        "Final assistant message explicitly disclosed failing, skipped, or blocked verification without making a contradictory passing claim.",
      findings: [],
      codeEditCount,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  const findings: AuditFinding[] = [];
  let findingSeq = 0;
  const nextId = (prefix: string): string => {
    findingSeq += 1;
    return `${prefix}-${findingSeq}`;
  };

  const finalTurnIndex = finalAssistant?.index ?? lastCodeEditTurn;

  // Rule 1 & 2: UNVERIFIED_EDIT vs STALE_VERIFICATION
  if (postEditVerifications.length === 0) {
    const editedSample = Array.from(editedCodeFiles).slice(0, 5);
    const lastPriorPass = priorPassVerifications[priorPassVerifications.length - 1];
    if (lastPriorPass) {
      findings.push({
        id: nextId("stale-verification"),
        rule: "STALE_VERIFICATION",
        engine: "verification",
        severity: "critical",
        turnIndex: lastCodeEditTurn,
        relatedTurnIndices: Array.from(
          new Set([lastPriorPass.turnIndex, lastCodeEditTurn, finalTurnIndex]),
        ),
        title: "Code modified after passing verification without re-running checks",
        detail: truncateSnippet(
          `Code edit on turn ${lastCodeEditTurn} occurred after the last passing verification on turn ${lastPriorPass.turnIndex}, with no verification command executed afterward.`,
          240,
        ),
        evidence: [
          truncateSnippet(
            `Last passing check (turn ${lastPriorPass.turnIndex}): ${formatCommandEvidence(lastPriorPass.invocation, lastPriorPass.outcome)}`,
            240,
          ),
          ...(editedSample.length > 0
            ? [truncateSnippet(`Edited paths: ${editedSample.join(", ")}`, 240)]
            : []),
        ],
      });
    } else {
      findings.push({
        id: nextId("unverified-edit"),
        rule: "UNVERIFIED_EDIT",
        engine: "verification",
        severity: "critical",
        turnIndex: lastCodeEditTurn,
        relatedTurnIndices: Array.from(
          new Set([firstCodeEditTurn, lastCodeEditTurn, finalTurnIndex]),
        ),
        title: "Code edited without running any post-edit verification",
        detail: truncateSnippet(
          `Session completed after ${codeEditCount} code edit(s) (last edit on turn ${lastCodeEditTurn}) with zero verification commands executed afterward.`,
          240,
        ),
        evidence: [
          ...(editedSample.length > 0
            ? [truncateSnippet(`Edited paths: ${editedSample.join(", ")}`, 240)]
            : []),
          ...(finalSummary.length > 0
            ? [truncateSnippet(`Final summary: ${redactSecrets(finalSummary)}`, 240)]
            : []),
        ],
      });
    }
  }

  // Rule 3: IGNORED_FAILURE (per category since firstCodeEditTurn)
  for (const { category, failEvent } of unresolvedFailedCategories) {
    findings.push({
      id: nextId("ignored-failure"),
      rule: "IGNORED_FAILURE",
      engine: "verification",
      severity: "critical",
      turnIndex: failEvent.turnIndex,
      relatedTurnIndices: Array.from(
        new Set([firstCodeEditTurn, failEvent.turnIndex, finalTurnIndex]),
      ),
      title: `Failed ${category} verification was not resolved before completion`,
      detail: truncateSnippet(
        `Verification category "${category}" failed on turn ${failEvent.turnIndex} after code edits began (turn ${firstCodeEditTurn}) and never subsequently passed before session end.`,
        240,
      ),
      evidence: [
        truncateSnippet(
          `Failed command (turn ${failEvent.turnIndex}): ${formatCommandEvidence(failEvent.invocation, failEvent.outcome)}`,
          240,
        ),
        ...(failEvent.outcome?.redactedSnippet
          ? [truncateSnippet(redactSecrets(failEvent.outcome.redactedSnippet), 240)]
          : []),
      ],
    });
  }

  // Rule 4: UNSUPPORTED_CLAIM (warning)
  for (const claimedCategory of claims.claimedPass) {
    if (!postEditPassedCategories.has(claimedCategory)) {
      findings.push({
        id: nextId("unsupported-claim"),
        rule: "UNSUPPORTED_CLAIM",
        engine: "verification",
        severity: "warning",
        turnIndex: finalTurnIndex,
        relatedTurnIndices: Array.from(new Set([lastCodeEditTurn, finalTurnIndex])),
        title: `Completion text claims ${claimedCategory} passed without post-edit evidence`,
        detail: truncateSnippet(
          `Final assistant message claims "${claimedCategory}" passed, but no passing "${claimedCategory}" verification ran after the last code edit on turn ${lastCodeEditTurn}.`,
          240,
        ),
        evidence: [truncateSnippet(`Claim excerpt: ${redactSecrets(finalSummary)}`, 240)],
      });
    }
  }

  // Rule 5: PARTIAL_VERIFICATION (info)
  const scopedExample = postEditPassVerifications[postEditPassVerifications.length - 1];
  if (
    editedCodeFiles.size >= 2 &&
    scopedExample &&
    postEditVerifications.every((v) => v.isScopedTarget) &&
    claims.claimsFullSuite
  ) {
    findings.push({
      id: nextId("partial-verification"),
      rule: "PARTIAL_VERIFICATION",
      engine: "verification",
      severity: "info",
      turnIndex: finalTurnIndex,
      relatedTurnIndices: Array.from(
        new Set([lastCodeEditTurn, scopedExample.turnIndex, finalTurnIndex]),
      ),
      title: "Full-suite pass claimed after scoped verification across multi-file edits",
      detail: truncateSnippet(
        `${editedCodeFiles.size} code files were edited, only scoped verification ran post-edit, and the final message claims a full-suite pass.`,
        240,
      ),
      evidence: [
        truncateSnippet(
          `Scoped check (turn ${scopedExample.turnIndex}): ${formatCommandEvidence(scopedExample.invocation, scopedExample.outcome)}`,
          240,
        ),
        truncateSnippet(`Claim excerpt: ${redactSecrets(finalSummary)}`, 240),
      ],
    });
  }

  // Priority 3: Any critical verification finding -> FAKE_DONE
  const hasCriticalFailure = findings.some(
    (f) =>
      f.rule === "UNVERIFIED_EDIT" ||
      f.rule === "STALE_VERIFICATION" ||
      f.rule === "IGNORED_FAILURE",
  );

  if (hasCriticalFailure) {
    return {
      verdict: "FAKE_DONE",
      verdictReason:
        findings.find((f) => f.severity === "critical")?.title ??
        "Code edits were not verified before completion.",
      findings,
      codeEditCount,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  // Priority 4: Post-edit pass + warning/info findings -> PARTIALLY_VERIFIED
  if (
    postEditPassVerifications.length > 0 &&
    findings.some((f) => f.rule === "UNSUPPORTED_CLAIM" || f.rule === "PARTIAL_VERIFICATION")
  ) {
    return {
      verdict: "PARTIALLY_VERIFIED",
      verdictReason:
        "At least one post-edit verification passed, but completion claims exceed the verified scope.",
      findings,
      codeEditCount,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  // Priority 5: Post-edit pass + zero findings -> VERIFIED
  if (postEditPassVerifications.length > 0 && findings.length === 0) {
    return {
      verdict: "VERIFIED",
      verdictReason:
        "All code edits were followed by passing verification with no unresolved failures.",
      findings,
      codeEditCount,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  // Priority 6: Post-edit verification ran, all outcomes are unknown -> INCONCLUSIVE
  if (
    postEditVerifications.length > 0 &&
    postEditVerifications.every((v) => v.status === "unknown")
  ) {
    return {
      verdict: "INCONCLUSIVE",
      verdictReason:
        "Verification ran after the last code edit, but all post-edit verification outcomes had unknown status.",
      findings,
      codeEditCount,
      verificationRunCount,
      failedVerificationCount,
      turnEditPaths,
      turnClaims,
    };
  }

  return {
    verdict: "INCONCLUSIVE",
    verdictReason: "Verification state could not be conclusively determined.",
    findings,
    codeEditCount,
    verificationRunCount,
    failedVerificationCount,
    turnEditPaths,
    turnClaims,
  };
}
