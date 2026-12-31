export type AgentFormat = "claude-code" | "codex-cli" | "gemini-cli";

export type Verdict =
  "VERIFIED" | "FAKE_DONE" | "PARTIALLY_VERIFIED" | "READ_ONLY" | "INCONCLUSIVE";

export type VerificationCategory = "test" | "typecheck" | "lint" | "build" | "custom";

export type ProviderAccounting = "additive" | "inclusive-cached";

export type ToolKind = "edit" | "shell" | "read" | "search" | "other";

export type ToolOutcomeStatus = "pass" | "fail" | "unknown";

export interface NormalizedUsage {
  uncachedInput: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite5m?: number;
  cacheWrite1h?: number;
  output: number;
  thoughts?: number;
  totalInput: number;
  providerAccounting: ProviderAccounting;
}

export interface ToolInvocation {
  id: string;
  name: string;
  kind: ToolKind;
  rawCommand?: string;
  targetPaths: string[];
  timestamp?: string;
  categories: VerificationCategory[];
  isScopedTarget: boolean;
}

export interface ToolOutcome {
  invocationId: string;
  status: ToolOutcomeStatus;
  exitCode?: number;
  isError?: boolean;
  durationMs?: number;
  redactedSnippet?: string;
}

export interface TraceTurn {
  index: number;
  role: "user" | "assistant" | "system" | "compaction";
  timestamp?: string;
  model?: string;
  usage?: NormalizedUsage;
  toolCalls: ToolInvocation[];
  toolOutcomes: ToolOutcome[];
  textSummary?: string;
  isCompaction?: boolean;
}

export interface ParseWarning {
  line?: number;
  reason: string;
}

export interface TraceSession {
  id: string;
  format: AgentFormat;
  sourceLabel: string;
  cwd?: string;
  gitBranch?: string;
  startedAt?: string;
  endedAt?: string;
  turns: TraceTurn[];
  subagentSessionIds: string[];
  parseWarnings: ParseWarning[];
}

export type AuditRuleId =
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

export type AuditSeverity = "critical" | "warning" | "info";

export type AuditEngine = "verification" | "cache";

export interface AuditFinding {
  id: string;
  rule: AuditRuleId;
  engine: AuditEngine;
  severity: AuditSeverity;
  turnIndex: number;
  relatedTurnIndices: number[];
  title: string;
  detail: string;
  evidence: string[];
}

export interface TimelineVerification {
  invocationId: string;
  categories: VerificationCategory[];
  status: ToolOutcomeStatus;
  isScopedTarget: boolean;
  command?: string;
}

export interface TimelineEntry {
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
  verifications: TimelineVerification[];
  claimCategories: VerificationCategory[];
  findingIds: string[];
}

export interface AuditMetrics {
  totalInput: number;
  uncachedInput: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  cacheHitRate: number;
  effectiveInputMultiplier: number | null;
  estimatedApiCostUsd: number | null;
  unpricedModels: string[];
  pricingDate: string;
  codeEditCount: number;
  verificationRunCount: number;
  failedVerificationCount: number;
  cacheBustCount: number;
  retrySpiralCount: number;
}

export interface AuditSessionSummary {
  id: string;
  format: AgentFormat;
  sourceLabel: string;
  startedAt?: string;
  endedAt?: string;
  gitBranch?: string;
  turnCount: number;
  models: string[];
  parseWarningCount: number;
  subagentSessionIds: string[];
  uninspectedSubagentCount: number;
}

export interface AuditReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  session: AuditSessionSummary;
  verdict: Verdict;
  verdictReason: string;
  metrics: AuditMetrics;
  timeline: TimelineEntry[];
  findings: AuditFinding[];
  parseWarnings: ParseWarning[];
  costCaveats: string[];
}

export interface BatchAuditSummary {
  total: number;
  verified: number;
  fakeDone: number;
  partiallyVerified: number;
  readOnly: number;
  inconclusive: number;
  skippedCount: number;
}

export interface BatchAuditReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  summary: BatchAuditSummary;
  reports: AuditReport[];
  skippedFiles: Array<{ path: string; reason: string }>;
}

export interface AuditOptions {
  format?: "auto" | AgentFormat;
  sourceLabel?: string;
  strictDocs?: boolean;
  verifyPatterns?: string[];
  includeSnippets?: boolean;
  subagentSessionIds?: string[];
}
