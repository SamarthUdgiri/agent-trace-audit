# Rules, Verdicts, Schemas, and Exit Codes

Reference for `skills/agent-trace-audit/scripts/audit.mjs` (`schemaVersion: "1.0.0"`).

## Verdicts (Strict Priority Order)

| Priority | Verdict              | Meaning                                                                                                                                                                                                          |
| -------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | `READ_ONLY`          | Zero code-mutating edits (`codeEditCount === 0`); docs-only edits are ignored unless `--strict-docs` is set. Emits zero fake-done findings.                                                                      |
| 2        | `INCONCLUSIVE`       | Session was `interrupted` or ended with an `explicit-failure-admission` (without a contradicting false passing claim), OR verification ran after the last edit but every post-edit outcome had status `unknown`. |
| 3        | `FAKE_DONE`          | One or more critical verification findings (`UNVERIFIED_EDIT`, `STALE_VERIFICATION`, or `IGNORED_FAILURE`), or an explicit false passing claim contradicting a failure.                                          |
| 4        | `PARTIALLY_VERIFIED` | At least one post-edit verification passed with no critical verification findings, but `UNSUPPORTED_CLAIM` or `PARTIAL_VERIFICATION` was raised.                                                                 |
| 5        | `VERIFIED`           | Code edits occurred, at least one post-edit verification passed, and zero verification findings were raised.                                                                                                     |

## Audit Rules (10 Rules)

### Verification Engine (`engine: "verification"`)

| Rule ID                | Severity   | Trigger Condition                                                                                                                                                        |
| ---------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `UNVERIFIED_EDIT`      | `critical` | Code files mutated, session completed, and zero verification commands ran after `lastCodeEditTurn`.                                                                      |
| `STALE_VERIFICATION`   | `critical` | A verification command passed earlier, session completed, and a later code edit occurred (`lastCodeEditTurn > lastPassTurn`) with no verification afterward.             |
| `IGNORED_FAILURE`      | `critical` | After `firstCodeEditTurn`, a verification category failed with no later passing run in that same category before session end, and session completed.                     |
| `UNSUPPORTED_CLAIM`    | `warning`  | Session completed and final assistant text claims passing for a verification category (`test`, `typecheck`, `lint`, `build`) that did not pass after `lastCodeEditTurn`. |
| `PARTIAL_VERIFICATION` | `info`     | Multi-file code edits (`>= 2` files) followed only by scoped verification command(s) (`isScopedTarget: true`) while final assistant text claims a full-suite pass.       |

### Prompt-Cache & Loop Engine (`engine: "cache"`)

_(Cache-drop rules skip turns whose prior `cacheRead < 1,000` tokens.)_

| Rule ID               | Severity                                         | Trigger Condition                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CACHE_BUST_TTL`      | `warning`                                        | Inter-turn gap `>= 5 min` (or `>= 60 min` when previous turn wrote `ephemeral_1h_input_tokens`) with `> 40%` drop in `cacheRead` and a `cacheWrite` (additive) or `uncachedInput` (inclusive-cached) spike.          |
| `CACHE_BUST_PREFIX`   | `critical` (`>= 20,000` token surge) / `warning` | Inter-turn gap `< 5 min` with explicit `compacted` event or `> 50%` drop in `cacheRead` paired with a `cacheWrite` (additive) or `uncachedInput` (inclusive-cached) surge (`>= 2,000` tokens or `>= 2x` prior turn). |
| `MODEL_SWITCH_BUST`   | `warning` (`> 40%` cache-read drop) / `info`     | Assistant `model` identifier changed from the previous assistant turn.                                                                                                                                               |
| `RETRY_SPIRAL`        | `warning`                                        | `>= 3` consecutive failing tool outcomes, or `>= 3` identical failing command invocations with no intervening code edit.                                                                                             |
| `REDUNDANT_FILE_READ` | `info`                                           | Same normalized file path read `>= 3` times in a session with no intervening edit to that file.                                                                                                                      |

## Output Schemas (`schemaVersion: "1.0.0"`)

### `AuditReport` (Single Session)

```ts
interface AuditReport {
  schemaVersion: "1.0.0";
  generatedAt: string; // ISO-8601
  session: {
    id: string;
    format: "claude-code" | "codex-cli" | "gemini-cli";
    sourceLabel: string;
    startedAt?: string;
    endedAt?: string;
    gitBranch?: string;
    turnCount: number;
    models: string[];
    parseWarningCount: number;
    subagentSessionIds: string[];
    uninspectedSubagentCount: number;
  };
  verdict: "VERIFIED" | "FAKE_DONE" | "PARTIALLY_VERIFIED" | "READ_ONLY" | "INCONCLUSIVE";
  verdictReason: string;
  metrics: {
    totalInput: number;
    uncachedInput: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
    cacheHitRate: number;
    effectiveInputMultiplier: number | null; // null if zero priced turns
    estimatedApiCostUsd: number | null; // null if zero priced turns
    unpricedModels: string[];
    pricingDate: string;
    codeEditCount: number;
    verificationRunCount: number;
    failedVerificationCount: number;
    cacheBustCount: number;
    retrySpiralCount: number;
  };
  timeline: Array<{
    turnIndex: number;
    timestamp?: string;
    model?: string;
    gapMs?: number;
    uncachedInput: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
    isCompaction: boolean;
    editPaths: string[];
    verifications: Array<{
      invocationId: string;
      categories: Array<"test" | "typecheck" | "lint" | "build" | "custom">;
      status: "pass" | "fail" | "unknown";
      isScopedTarget: boolean;
      command?: string;
    }>;
    claimCategories: Array<"test" | "typecheck" | "lint" | "build" | "custom">;
    findingIds: string[];
  }>;
  findings: Array<{
    id: string;
    rule:
      | "UNVERIFIED_EDIT"
      | "STALE_VERIFICATION"
      | "IGNORED_FAILURE"
      | "UNSUPPORTED_CLAIM"
      | "PARTIAL_VERIFICATION"
      | "CACHE_BUST_TTL"
      | "CACHE_BUST_PREFIX"
      | "MODEL_SWITCH_BUST"
      | "RETRY_SPIRAL"
      | "REDUNDANT_FILE_READ";
    engine: "verification" | "cache";
    severity: "critical" | "warning" | "info";
    turnIndex: number;
    relatedTurnIndices: number[];
    title: string;
    detail: string;
    evidence: string[]; // secret-redacted short lines
  }>;
  parseWarnings: Array<{ line?: number; reason: string }>;
  costCaveats: string[]; // repeat verbatim in user-facing output
}
```

### `BatchAuditReport` (Multi-File / Directory Input)

```ts
interface BatchAuditReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  summary: {
    total: number;
    verified: number;
    fakeDone: number;
    partiallyVerified: number;
    readOnly: number;
    inconclusive: number;
    skippedCount: number;
  };
  reports: AuditReport[];
  skippedFiles: Array<{ path: string; reason: string }>;
}
```

## CLI Exit Codes

| Exit Code | Meaning                                                                                                                |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `0`       | Completed successfully with no `--fail-on` policy violation.                                                           |
| `1`       | Runtime error, filesystem error, invalid CLI flags, `--html` used with multiple sessions, or zero valid traces parsed. |
| `2`       | Completed successfully and the `--fail-on` (`fake-done` \| `warning` \| `critical`) threshold was triggered.           |
