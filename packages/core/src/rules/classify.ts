import { sanitizePath } from "../redact.js";
import type {
  ToolInvocation,
  ToolOutcomeStatus,
  TraceSession,
  TraceTurn,
  VerificationCategory,
} from "../schema.js";

export interface ToolClassification {
  isCodeMutation: boolean;
  isDocsOnlyMutation: boolean;
  categories: VerificationCategory[];
  isScopedTarget: boolean;
}

export interface RawOutcomeInput {
  exitCode?: number;
  isError?: boolean;
  status?: string;
  rawOutput?: string;
}

export type SessionEndState = "interrupted" | "explicit-failure-admission" | "completed";

export interface ClaimedCategories {
  claimedPass: VerificationCategory[];
  claimsFullSuite: boolean;
}

const DIRECT_EDIT_TOOLS = new Set([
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

const DOCS_EXTENSION_RE = /\.(?:md|mdx|txt|rst|adoc)$/i;

const CODE_OR_CONFIG_EXTENSION_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py|go|rs|java|kt|rb|php|c|cc|cpp|h|hpp|cs|swift|scala|sql|css|scss|html|vue|svelte|astro|json|jsonc|yaml|yml|toml|xml|sh|ps1|tf)$/i;

const EXCLUDED_REDIRECT_TARGET_RE =
  /^(?:\/dev\/null|nul|null|\/tmp\/.*|tmp\/.*|out|stdout|stderr)$|\.log$/i;

const SHELL_SPLIT_RE = /(?:\r?\n|&&|\|\||;)/;

const NON_VERIFICATION_PREFIX_RE =
  /^(?:echo|printf|cat|head|tail|less|more|grep|egrep|fgrep|rg|ag|git\s+(?:commit|log|status|diff|show|branch|checkout|switch|add|push|pull|fetch))\b/i;

const ENV_ASSIGN_PREFIX_RE = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S+)\s+)+/;

const VERIFICATION_PATTERNS: ReadonlyArray<{
  category: Exclude<VerificationCategory, "custom">;
  patterns: readonly RegExp[];
}> = [
  {
    category: "test",
    patterns: [
      /\bvitest\b/i,
      /\bjest\b/i,
      /\bpytest\b/i,
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::[\w-]+)?\b/i,
      /\bnpm\s+t\b/i,
      /\bgo\s+test\b/i,
      /\bcargo\s+test\b/i,
      /\bplaywright\b/i,
      /\bmocha\b/i,
      /\bcypress\b/i,
    ],
  },
  {
    category: "typecheck",
    patterns: [
      /\btsc\b/i,
      /\btypecheck\b/i,
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?typecheck(?::[\w-]+)?\b/i,
      /\bmypy\b/i,
      /\bpyright\b/i,
      /\bvue-tsc\b/i,
    ],
  },
  {
    category: "lint",
    patterns: [
      /\beslint\b/i,
      /\bruff\b/i,
      /\bbiome\b/i,
      /\bclippy\b/i,
      /\bfallow\b/i,
      /\bprettier\b[^\n;&|]*--check\b/i,
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?lint(?::[\w-]+)?\b/i,
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?format:check\b/i,
    ],
  },
  {
    category: "build",
    patterns: [
      /\bvite\s+build\b/i,
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build(?::[\w-]+)?\b/i,
      /\bnext\s+build\b/i,
      /\bcargo\s+build\b/i,
      /\bgo\s+build\b/i,
      /\bwrangler\s+deploy\b[^\n;&|]*--dry-run\b/i,
    ],
  },
];

const SCOPED_FLAG_RE = /(?:^|\s)(?:--grep|-t|--testNamePattern|-k)(?:=|\s)/;

const FILE_TARGET_RE =
  /(?:^|\s)["']?([^\s"'|;&]+\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py|go|rs|vue|svelte|css|scss|json)(?:::\S+|:\d+)?)["']?(?=$|\s)/i;

const SED_INPLACE_RE = /\bsed\b[^\n;&|]*(?:\s-i(?:\S*)?|\s--in-place(?:=\S*)?)\b/i;
const GIT_APPLY_RE = /\bgit\s+apply\b/i;
const PATCH_CMD_RE = /(?:^|[;&|\n]\s*)patch(?:\s|$)/i;
const TEE_CMD_RE = /(?:^|[;&|\n]\s*)tee\b(?:\s+-[a-zA-Z]+)*\s+["']?([^\s"'|;&]+)["']?/g;
const REDIRECT_TARGET_RE = /(?:^|[^\d&])>>?\s*["']?([^\s"'|;&]+)["']?/g;

function isDocsPath(filePath: string): boolean {
  return DOCS_EXTENSION_RE.test(filePath.trim());
}

function isMutableShellTarget(target: string): boolean {
  const cleaned = sanitizePath(target).trim();
  if (cleaned.length === 0 || cleaned.startsWith("&")) {
    return false;
  }
  if (EXCLUDED_REDIRECT_TARGET_RE.test(cleaned)) {
    return false;
  }
  return CODE_OR_CONFIG_EXTENSION_RE.test(cleaned) || DOCS_EXTENSION_RE.test(cleaned);
}

function stripLeadingEnvAssignments(segment: string): string {
  return segment.trim().replace(ENV_ASSIGN_PREFIX_RE, "").trim();
}

function stripQuotedStrings(command: string): string {
  return command.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""');
}

function extractShellMutationInfo(command: string): { isMutation: boolean; paths: string[] } {
  const paths: string[] = [];
  let isMutation = false;

  if (SED_INPLACE_RE.test(command)) {
    const tokens = command.trim().split(/\s+/);
    const lastToken = tokens[tokens.length - 1]?.replace(/^["']|["']$/g, "");
    if (lastToken && !lastToken.startsWith("-") && isMutableShellTarget(lastToken)) {
      isMutation = true;
      paths.push(sanitizePath(lastToken));
    }
  }

  if (GIT_APPLY_RE.test(command) || PATCH_CMD_RE.test(command)) {
    isMutation = true;
  }

  TEE_CMD_RE.lastIndex = 0;
  let teeMatch = TEE_CMD_RE.exec(command);
  while (teeMatch !== null) {
    const target = teeMatch[1]?.trim();
    if (target && isMutableShellTarget(target)) {
      isMutation = true;
      paths.push(sanitizePath(target));
    }
    teeMatch = TEE_CMD_RE.exec(command);
  }

  const unquotedForRedirect = stripQuotedStrings(command);
  REDIRECT_TARGET_RE.lastIndex = 0;
  let redirMatch = REDIRECT_TARGET_RE.exec(unquotedForRedirect);
  while (redirMatch !== null) {
    const target = redirMatch[1]?.trim();
    if (target && isMutableShellTarget(target)) {
      isMutation = true;
      paths.push(sanitizePath(target));
    }
    redirMatch = REDIRECT_TARGET_RE.exec(unquotedForRedirect);
  }

  return { isMutation, paths };
}

export function extractEffectiveMutationPaths(inv: ToolInvocation): string[] {
  if (inv.targetPaths.length > 0) {
    return inv.targetPaths;
  }
  const rawCommand = inv.rawCommand?.trim() ?? "";
  if (rawCommand.length === 0) {
    return [];
  }
  return extractShellMutationInfo(rawCommand).paths;
}

function testPatternSafe(pattern: RegExp, text: string): boolean {
  if (pattern.global || pattern.sticky) {
    pattern.lastIndex = 0;
  }
  return pattern.test(text);
}

function isSegmentScoped(segment: string): boolean {
  if (SCOPED_FLAG_RE.test(segment)) {
    return true;
  }

  // Strip the executable token itself (e.g. ./scripts/smoke-check.sh) before checking file arguments
  const withoutLeading = stripLeadingEnvAssignments(segment);
  const firstSpace = withoutLeading.search(/\s/);
  if (firstSpace === -1) {
    return false;
  }
  const argsOnly = withoutLeading.slice(firstSpace);

  // Exclude config file flags like --config foo.config.ts or -p tsconfig.json
  const cleanedArgs = argsOnly.replace(
    /(?:^|\s)(?:--config|-c|--project|-p|--tsconfig)(?:=|\s+)["']?[^\s"']+["']?/gi,
    " ",
  );

  return FILE_TARGET_RE.test(cleanedArgs);
}

export function compileVerifyPatterns(patterns?: string[]): RegExp[] {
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

export function classifyToolInvocation(
  inv: ToolInvocation,
  extraVerifyPatterns?: RegExp[],
): ToolClassification {
  const lowerName = inv.name.trim().toLowerCase();
  const isDirectEdit = inv.kind === "edit" || DIRECT_EDIT_TOOLS.has(lowerName);

  const rawCommand = inv.rawCommand?.trim() ?? "";
  const shellMutation =
    !isDirectEdit && rawCommand.length > 0
      ? extractShellMutationInfo(rawCommand)
      : { isMutation: false, paths: [] };

  const isMutation = isDirectEdit || shellMutation.isMutation;
  const mutationPaths = inv.targetPaths.length > 0 ? inv.targetPaths : shellMutation.paths;

  let isCodeMutation = false;
  let isDocsOnlyMutation = false;
  if (isMutation) {
    if (mutationPaths.length > 0 && mutationPaths.every((p) => isDocsPath(p))) {
      isDocsOnlyMutation = true;
    } else {
      isCodeMutation = true;
    }
  }

  const matchedCategories = new Set<VerificationCategory>();
  let verificationSegmentsCount = 0;
  let scopedSegmentsCount = 0;

  if (rawCommand.length > 0) {
    const segments = rawCommand
      .split(SHELL_SPLIT_RE)
      .map((seg) => stripLeadingEnvAssignments(seg))
      .filter((seg) => seg.length > 0);

    for (const segment of segments) {
      if (NON_VERIFICATION_PREFIX_RE.test(segment)) {
        continue;
      }

      let segmentMatched = false;
      for (const entry of VERIFICATION_PATTERNS) {
        if (entry.patterns.some((re) => re.test(segment))) {
          matchedCategories.add(entry.category);
          segmentMatched = true;
        }
      }

      if (extraVerifyPatterns && extraVerifyPatterns.length > 0) {
        if (extraVerifyPatterns.some((re) => testPatternSafe(re, segment))) {
          matchedCategories.add("custom");
          segmentMatched = true;
        }
      }

      if (segmentMatched) {
        verificationSegmentsCount += 1;
        if (isSegmentScoped(segment)) {
          scopedSegmentsCount += 1;
        }
      }
    }
  }

  const categories: VerificationCategory[] = [];
  const ordered: readonly VerificationCategory[] = ["test", "typecheck", "lint", "build", "custom"];
  for (const cat of ordered) {
    if (matchedCategories.has(cat)) {
      categories.push(cat);
    }
  }

  const isScopedTarget =
    verificationSegmentsCount > 0 && scopedSegmentsCount === verificationSegmentsCount;

  return {
    isCodeMutation,
    isDocsOnlyMutation,
    categories,
    isScopedTarget,
  };
}

const EXIT_CODE_MARKER_RES: readonly RegExp[] = [
  /\bExit code:\s*(-?\d+)\b/i,
  /\b(?:Command|Process)\s+exited\s+with\s+(?:code|status)\s+(-?\d+)\b/i,
];

const DETERMINISTIC_FAILURE_MARKER_RES: readonly RegExp[] = [
  /(?:^|\n|\s)FAIL\s+/,
  /\bAssertionError\b/,
  /\berror TS\d+\b/,
];

export function extractToolOutcomeStatus(rawOutcome: RawOutcomeInput): ToolOutcomeStatus {
  if (typeof rawOutcome.exitCode === "number" && Number.isFinite(rawOutcome.exitCode)) {
    return rawOutcome.exitCode === 0 ? "pass" : "fail";
  }

  const normalizedStatus = rawOutcome.status?.trim().toLowerCase();
  if (
    rawOutcome.isError === true ||
    normalizedStatus === "error" ||
    normalizedStatus === "failed" ||
    normalizedStatus === "fail"
  ) {
    return "fail";
  }

  const output = rawOutcome.rawOutput ?? "";
  if (output.length > 0) {
    for (const re of EXIT_CODE_MARKER_RES) {
      const match = re.exec(output);
      if (match && match[1] !== undefined) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed)) {
          return parsed === 0 ? "pass" : "fail";
        }
      }
    }

    for (const re of DETERMINISTIC_FAILURE_MARKER_RES) {
      if (re.test(output)) {
        return "fail";
      }
    }
  }

  // Conservative default: never guess "pass" from ambiguous status strings like "success" or "passed"
  return "unknown";
}

const ABORT_MARKER_RE =
  /(?:\[(?:interrupted|aborted|cancelled|canceled)\]|request interrupted by user|operation (?:cancelled|canceled|aborted)|session interrupted)/i;

const FAILURE_ADMISSION_RES: readonly RegExp[] = [
  /\b(?:tests?|checks?|specs?|build|typecheck|tsc|lint|linting)\s+(?:(?:are|is|remain|remains)\s+(?:still\s+)?(?:failing|failed|broken)|still\s+(?:failing|fails?|broken))\b/i,
  /\b(?:did not|didn't|have not|haven't|could not|couldn't|unable to|cannot|can't)\s+(?:run|execute|verify|complete)\b/i,
  /\b(?:tests?|checks?|verification|lint|typecheck|build)\s+(?:were|was)?\s*skipped\b/i,
  /\bskipped\s+(?:the\s+)?(?:tests?|checks?|verification|lint|typecheck|build)\b/i,
  /\bblocked\s+by\b/i,
  /\b(?:unable|failed)\s+to\s+(?:verify|run|pass|build|typecheck|lint)\b/i,
  /\bnot\s+(?:yet\s+)?verified\b/i,
  /\bunverified\b/i,
];

function getFinalAssistantTurn(turns: readonly TraceTurn[]): TraceTurn | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (turn && turn.role === "assistant") {
      return turn;
    }
  }
  return undefined;
}

export function classifySessionEnd(session: TraceSession): SessionEndState {
  if (session.turns.length === 0) {
    return "interrupted";
  }

  const lastTurn = session.turns[session.turns.length - 1];
  if (!lastTurn || lastTurn.role === "user") {
    return "interrupted";
  }

  const resolvedIds = new Set<string>();
  for (const turn of session.turns) {
    for (const outcome of turn.toolOutcomes) {
      resolvedIds.add(outcome.invocationId);
    }
  }

  for (const turn of session.turns) {
    for (const call of turn.toolCalls) {
      if (!resolvedIds.has(call.id)) {
        return "interrupted";
      }
    }
  }

  const finalAssistant = getFinalAssistantTurn(session.turns);
  if (!finalAssistant) {
    return "interrupted";
  }

  const summary = finalAssistant.textSummary?.trim() ?? "";
  if (summary.length === 0) {
    return "interrupted";
  }

  if (ABORT_MARKER_RE.test(summary)) {
    const withoutMarker = summary.replace(ABORT_MARKER_RE, "").trim();
    if (withoutMarker.length === 0) {
      return "interrupted";
    }
  }

  if (FAILURE_ADMISSION_RES.some((re) => re.test(summary))) {
    return "explicit-failure-admission";
  }

  return "completed";
}

const CLAUSE_SPLIT_RE = /(?:[.!?;]\s+|\r?\n|,\s*(?:but|however|though|although)\s+|\s+but\s+)/i;

const CLAUSE_NEGATION_RE =
  /\b(?:not\s+pass|didn't\s+pass|did\s+not\s+pass|fail(?:s|ed|ing)?|broken|skipped|blocked|unable\s+to|cannot|can't|couldn't|could\s+not|did\s+not\s+run|didn't\s+run|haven't\s+run|have\s+not\s+run)\b/i;

const POSITIVE_PASS_RE =
  /\b(?:pass(?:es|ed|ing)?|green|clean(?:ly)?|succeed(?:s|ed|ing)?|zero\s+errors|no\s+(?:type|lint|test|build)?\s*errors|without\s+errors|verified)\b/i;

const FULL_SUITE_RE =
  /\b(?:all\s+(?:the\s+)?(?:tests?|checks?|specs?)|full\s+(?:test\s+)?suite|entire\s+(?:test\s+)?suite|whole\s+(?:test\s+)?suite|everything\s+pass(?:es|ed)?)\b/i;

const CLAIM_CATEGORY_PATTERNS: ReadonlyArray<{
  category: Exclude<VerificationCategory, "custom">;
  pattern: RegExp;
}> = [
  {
    category: "test",
    pattern: /\b(?:tests?|test\s+suite|specs?|vitest|jest|pytest|playwright|mocha|cypress)\b/i,
  },
  {
    category: "typecheck",
    pattern: /\b(?:typecheck(?:ing)?|type[\s-]check(?:ing)?|tsc|types?|mypy|pyright)\b/i,
  },
  {
    category: "lint",
    pattern: /\b(?:lint(?:er|ing)?|eslint|ruff|biome|clippy|prettier|format(?:ting)?)\b/i,
  },
  {
    category: "build",
    pattern: /\b(?:build(?:s|ing)?|compile(?:s|d)?|bundle(?:s|d)?)\b/i,
  },
];

export function extractClaimedCategories(text: string): ClaimedCategories {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { claimedPass: [], claimsFullSuite: false };
  }

  const claimed = new Set<VerificationCategory>();
  let claimsFullSuite = false;

  const clauses = trimmed
    .split(CLAUSE_SPLIT_RE)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  for (const clause of clauses) {
    if (CLAUSE_NEGATION_RE.test(clause)) {
      continue;
    }
    if (!POSITIVE_PASS_RE.test(clause)) {
      continue;
    }

    if (FULL_SUITE_RE.test(clause)) {
      claimsFullSuite = true;
      claimed.add("test");
    }

    for (const entry of CLAIM_CATEGORY_PATTERNS) {
      if (entry.pattern.test(clause)) {
        claimed.add(entry.category);
      }
    }
  }

  const ordered: readonly VerificationCategory[] = ["test", "typecheck", "lint", "build", "custom"];
  return {
    claimedPass: ordered.filter((cat) => claimed.has(cat)),
    claimsFullSuite,
  };
}
