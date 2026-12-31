# agent-trace-audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-first, cross-agent coding-agent audit toolkit (`@agent-trace-audit/core`, Node CLI, standalone `SKILL.md` bundle, and unified React demo/offline HTML report) that deterministically detects "fake done" verification gaps and prompt-cache thrashing across Claude Code, Codex CLI, and Gemini CLI traces.

**Architecture:** Monorepo (`npm` workspaces) built around a zero-dependency, platform-neutral `@agent-trace-audit/core` package. A single React 19 + Tailwind v4 UI (`apps/web`) compiles into both a Cloudflare Workers Static Assets demo (`dist/`) and an inlined single-file report template (`dist-report/report.html` via `vite-plugin-singlefile`). `@agent-trace-audit/cli` bundles itself, `@agent-trace-audit/core`, and the embedded report template via `esbuild` into a zero-dependency `skills/agent-trace-audit/scripts/audit.mjs` executable.

**Tech Stack:** TypeScript 5.7 (strict ESM), Node.js `>=20.11.0` (verified local Node `v24.20.0` / npm `11.4.2`), React 19, Vite 6, Tailwind CSS v4, `vite-plugin-singlefile`, `esbuild`, Vitest 4, Testing Library, Playwright, ESLint 10, Prettier 3, Fallow 3, Husky, Cloudflare Wrangler (Static Assets).

**Spec:** `docs/superpowers/specs/2026-12-31-agent-trace-audit-design.md`

## Global Constraints

- Node.js `>=20.11.0`, strict TypeScript (ESM), `npm` workspaces (`packages/*`, `apps/*`); linting, formatting, and static-analysis `devDependencies` live strictly in root `package.json`.
- `packages/core` (`@agent-trace-audit/core`) has zero runtime `dependencies` and zero Node-only (`fs`, `path`, `os`, `process`) or DOM-only (`window`, `document`) globals.
- Windows, macOS, and Linux path compatibility (`USERPROFILE`/`HOME`, CRLF/LF, UTF-8 BOM, backslash normalization, Claude Code hyphen-encoded project dirs).
- Cloudflare static demo (`apps/web/public/_headers`) enforces `Content-Security-Policy` with `connect-src 'none'` and `default-src 'self'`.
- Embedded JSON inside `<script id="__AUDIT_DATA__" type="application/json">` escapes `<`, `>`, `&`, `\u2028`, and `\u2029`.
- Default export mode omits raw file contents and full stdout/stderr (max 240-char evidence snippets) and runs deterministic secret redaction (`sk-`, `ghp_`/`github_pat_`, `Bearer`, JWTs, PEM blocks, `AKIA`, secret URL query params) on all exported strings.
- Single-file HTML report template (`apps/web/dist-report/report.html`) must stay `<= 350 KB` uncompressed (`358,400` bytes), using custom SVG charts (no heavy chart libraries).
- `skills/agent-trace-audit/scripts/audit.mjs` runs via `node` with zero runtime `node_modules` and passes an automated SHA-256 freshness check against `packages/cli/dist/audit.mjs`.
- Cost reporting covers the scanned window only, computes `estimatedApiCostUsd` and `effectiveInputMultiplier` (`number | null`) strictly over priced turns, lists `unpricedModels[]`, and includes the `$0` marginal-cost subscription disclaimer.
- Prettier settings match `json-collab` (`semi: true`, `singleQuote: false`, `trailingComma: "all"`, `tabWidth: 2`, `printWidth: 100`, `endOfLine: "auto"`).
- Git workflow uses a feature branch (`feat/initial-v1`) with a Husky pre-push hook blocking direct pushes to `main`.

## Review Focus

1. **Windows CRLF (`\r\n`), UTF-8 BOM (`\uFEFF`), and Windows backslash paths (`C:\Users\<name>\...`)** — adapters must parse cleanly without warnings, normalize paths to POSIX style, and scrub user-home prefixes (`Task 1`, `Task 2`).
2. **Multi-tool single assistant turns & chained shell verification (`eslint . && vitest run`)** — state machine preserves intra-turn tool order (`edit` after `verify` in one turn is `STALE_VERIFICATION`), credits all matched categories on pass, and fails all matched categories on non-zero exit (`Task 3`).
3. **Malformed token metrics (`cached_input_tokens > input_tokens`), missing timestamps, and truncated trailing JSONL lines** — `uncachedInput` clamps at `0`, ratios never yield `NaN`/`Infinity`, missing timestamps skip TTL-gap busting cleanly, and truncated trailing lines append to `parseWarnings[]` without aborting (`Task 2`, `Task 4`).
4. **Hostile transcript payloads (`</script><img src=x onerror=...>`, `\u2028`/`\u2029`, raw API keys/JWTs)** — secrets are redacted before export, JSON script embedding prevents breakout, and Playwright confirms zero XSS execution and zero outbound network requests (`Task 1`, `Task 4`, `Task 6`, `Task 8`).
5. **Noisy directories (`node_modules`, non-trace `.md`/binary files, depth `> 5`) and multi-file `--html` misuse** — CLI bounds recursion to depth `5`, logs non-trace/unreadable files in `skippedFiles[]` without failing the batch, aggregates `--fail-on` worst-case exit `2`, and rejects multi-session `--html` with exit `1` (`Task 6`).

---

## File Map

- Root: `package.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.fallowrc.json`, `.gitignore`, `.husky/pre-push`, `AGENTS.md`, `GLOSSARY.md`, `playwright.config.ts`, `README.md`
- `packages/core/`: `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{schema.ts,redact.ts,pricing.ts,audit.ts,index.ts}`, `src/adapters/{types.ts,stream.ts,claude-code.ts,codex-cli.ts,gemini-cli.ts,index.ts}`, `src/rules/{classify.ts,fake-done.ts,cache-thrash.ts}`, `src/fixtures/index.ts`, `src/formatters/{markdown.ts,html-escape.ts}`, `tests/*.test.ts`
- `apps/web/`: `package.json`, `tsconfig.json`, `index.html`, `vite.config.ts`, `vite.config.report.ts`, `vitest.config.ts`, `wrangler.jsonc`, `public/_headers`, `src/{index.css,worker-protocol.ts,parser.worker.ts,App.tsx,main.tsx}`, `src/lib/export-html.ts`, `src/components/{VerdictHeader.tsx,MetricStrip.tsx,SessionTimelineSvg.tsx,FindingsInspector.tsx,TurnEvidenceDrawer.tsx,SourcePickerBar.tsx}`, `tests/{App.test.tsx,report-size.test.ts}`
- `packages/cli/`: `package.json`, `tsconfig.json`, `vitest.config.ts`, `src/{discover.ts,html-report.ts,runner.ts,bin.ts}`, `scripts/{bundle.mjs,sync-skill.mjs}`, `tests/{discover.test.ts,cli.test.ts,skill-bundle.test.ts}`
- `skills/agent-trace-audit/`: `SKILL.md`, `references/rules-and-schemas.md`, `scripts/audit.mjs` (generated copy)
- `tests/e2e/`: `audit-dashboard.spec.ts`

---

### Task 1: Workspace Scaffold, Quality Tooling, Core Schema, Secret Redactor, & Pricing Table

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.fallowrc.json`, `.gitignore`, `.husky/pre-push`, `AGENTS.md`, `GLOSSARY.md`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/vitest.config.ts`
- Create: `packages/core/src/schema.ts`, `packages/core/src/redact.ts`, `packages/core/src/pricing.ts`
- Test: `packages/core/tests/redact.test.ts`, `packages/core/tests/pricing.test.ts`

**Interfaces:**
- Consumes: none.
- Produces:
  - `schema.ts`: `AgentFormat`, `Verdict`, `VerificationCategory`, `ProviderAccounting`, `ToolKind`, `ToolOutcomeStatus`, `NormalizedUsage`, `ToolInvocation`, `ToolOutcome`, `TraceTurn`, `ParseWarning`, `TraceSession`, `AuditRuleId`, `AuditSeverity`, `AuditEngine`, `AuditFinding`, `TimelineEntry`, `AuditMetrics`, `AuditReport`, `BatchAuditReport`, `AuditOptions`.
  - `redact.ts`: `redactSecrets(text: string): string`, `sanitizePath(rawPath: string, cwd?: string): string`, `truncateSnippet(text: string, maxLen?: number): string`.
  - `pricing.ts`: `PRICING_DATE: string`, `ModelPricing` (`inputPerMillionUsd`, `outputPerMillionUsd`, `cacheReadMultiplier`, `cacheWrite5mMultiplier`, `cacheWrite1hMultiplier`), `MODEL_PRICING: Record<string, ModelPricing>`, `lookupModelPricing(modelId: string | undefined): ModelPricing | undefined`, `computePricedMetrics(turns: readonly TraceTurn[]): { estimatedApiCostUsd: number | null; effectiveInputMultiplier: number | null; unpricedModels: string[]; pricingDate: string }`.

- [ ] **Step 1: Initialize git repo on branch `feat/initial-v1` and scaffold root + `packages/core` configs**
  - `git init -b main && git checkout -b feat/initial-v1`
  - Root `package.json`: `"type": "module"`, `"workspaces": ["packages/*", "apps/*"]`, `"engines": { "node": ">=20.11.0" }`, scripts `build`, `build:report`, `build:cli`, `build:skill`, `check:skill-bundle`, `typecheck`, `test`, `test:e2e`, `lint`, `lint:fix`, `format`, `format:check`, `fallow`, `prepare`. All lint/format/static/test devDeps live strictly in root `package.json` (`typescript`, `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-config-prettier`, `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, `globals`, `prettier`, `fallow`, `vitest`, `husky`, `esbuild`, `@playwright/test`).
  - `eslint.config.mjs`: isolate globals per workspace — `packages/core/**` uses `globals.es2022` ONLY (no `node`, no `browser`), `packages/cli/**` uses `globals.node`, `apps/web/**` uses `globals.browser` (+ React hooks/refresh) and `globals.worker` for `*.worker.ts`. Ignore `**/dist/**`, `**/dist-report/**`, `skills/*/scripts/audit.mjs`, `playwright-report/**`, `test-results/**`.
  - `.prettierrc.json`: exact values from Global Constraints. `.husky/pre-push`: reject pushes whose target ref is `refs/heads/main`.
  - `packages/core/package.json`: `"name": "@agent-trace-audit/core"`, zero `"dependencies"`, exports pointing to `./src/index.ts` (typecheck/vitest) and compiled output.
  - `AGENTS.md` (workspace boundaries, commands, invariants) and `GLOSSARY.md` (`TraceSession`, `Verdict`, `Verification Category`, `Cache Bust`, `BatchAuditReport`).

- [ ] **Step 2: Write the failing unit tests for `redact.ts` and `pricing.ts`**
  - `packages/core/tests/redact.test.ts`:
    - `test("redacts API keys, GitHub tokens, Bearer headers, JWTs, PEM blocks, AWS keys, and secret query params")` — feed strings containing `sk-proj-abc12345678901234567890`, `ghp_1234567890abcdef1234567890abcdef1234`, `github_pat_1234567890_abcdefghij1234567890`, `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig`, `AKIAIOSFODNN7EXAMPLE`, a `-----BEGIN PRIVATE KEY-----...-----END PRIVATE KEY-----` block, and `https://api.example.com/hook?api_key=xyz&page=2&access_token=tok`; assert none of the secret values survive while `page=2` remains intact.
    - `test("sanitizes Windows backslash paths, strips home prefixes, and handles cwd relativity")` — pass `C:\Users\alice\repo\src\index.ts` with cwd `C:\Users\alice\repo` -> expect `src/index.ts`; pass `/home/bob/secret/app.ts` without cwd -> expect `~/secret/app.ts`; pass `D:\Code\foo\bar.ts` without cwd -> expect `D:/Code/foo/bar.ts` (POSIX slashes, zero raw backslashes).
    - `test("truncates snippets cleanly to 240 chars by default after redacting")` — assert length `<= 240` and no secret leaks across truncation boundary.
  - `packages/core/tests/pricing.test.ts`:
    - `test("computes exact additive cost and effectiveInputMultiplier for Claude models including 5m and 1h writes")` — assert `estimatedApiCostUsd` and `effectiveInputMultiplier` against hand-calculated ratios for `uncached=1.0`, `cacheRead=0.1`, `cacheWrite5m=1.25`, `cacheWrite1h=2.0`.
    - `test("returns null cost and multiplier when zero turns match MODEL_PRICING and lists unpricedModels")` — pass turns with `model: "future-unpriced-9"`; assert `estimatedApiCostUsd === null`, `effectiveInputMultiplier === null`, `unpricedModels` equals `["future-unpriced-9"]`.
    - `test("excludes unpriced turns from both cost and effectiveInputMultiplier in mixed sessions")` — pass 1 priced turn + 1 unpriced turn; assert metrics match priced turn alone and `unpricedModels` lists the excluded model.
    - `test("handles zero-token turns without NaN or Infinity")` — assert `effectiveInputMultiplier === null` and `Number.isFinite` on non-null outputs.

- [ ] **Step 3: Run tests to verify failure**
  - Run: `npm install && npm test -w @agent-trace-audit/core`
  - Expected: FAIL (`Cannot find module '../src/redact.js'` / `'../src/pricing.js'`).

- [ ] **Step 4: Implement `schema.ts`, `redact.ts`, and `pricing.ts`**
  - Define every canonical type from Spec Section 6 in `packages/core/src/schema.ts` (including `subagentSessionIds: string[]`, `uninspectedSubagentCount: number`, `effectiveInputMultiplier: number | null`, `estimatedApiCostUsd: number | null`, `BatchAuditReport`).
  - Implement `redactSecrets`, `sanitizePath`, `truncateSnippet` (default `maxLen = 240`, redact before truncating) in `packages/core/src/redact.ts` using pure string/regex logic.
  - Implement dated `PRICING_DATE` + `MODEL_PRICING` table (Claude Sonnet/Opus/Haiku families, OpenAI GPT/o-series/Codex families, Gemini 2.5 Pro/Flash families, prefix/version-suffix matcher in `lookupModelPricing`) and `computePricedMetrics` in `packages/core/src/pricing.ts`.

- [ ] **Step 5: Verify tests, typecheck, lint, and format**
  - Run: `npm test -w @agent-trace-audit/core && npm run typecheck && npm run lint && npm run format:check`
  - Expected: PASS (0 errors).

- [ ] **Step 6: Commit**
  - `git add -A && git commit -m "chore: scaffold monorepo and add core schema, redactor, and pricing"`

---

### Task 2: Streaming Multi-Vendor Trace Adapters & Auto-Detection (`@agent-trace-audit/core`)

**Files:**
- Create: `packages/core/src/adapters/types.ts`, `packages/core/src/adapters/stream.ts`, `packages/core/src/adapters/claude-code.ts`, `packages/core/src/adapters/codex-cli.ts`, `packages/core/src/adapters/gemini-cli.ts`, `packages/core/src/adapters/index.ts`
- Test: `packages/core/tests/adapters.test.ts`

**Interfaces:**
- Consumes: Task 1 `schema.ts`, `redact.ts`.
- Produces:
  - `TraceParseError` (extends `Error`, carries `format?: AgentFormat`, `reason: string`).
  - `TraceAdapter`: `{ format: AgentFormat; detect(sampleLines: string[], fullTextSample: string): boolean; parseLines(lines: AsyncIterable<string> | Iterable<string>, options: ParseTraceOptions): Promise<TraceSession> }`.
  - `ParseTraceOptions`: `{ format?: "auto" | AgentFormat; sourceLabel?: string; includeSnippets?: boolean; subagentSessionIds?: string[] }`.
  - `detectFormat(content: string): AgentFormat | null`.
  - `parseTrace(content: string, options?: ParseTraceOptions): Promise<TraceSession>`.
  - `parseTraceStream(chunks: AsyncIterable<Uint8Array>, options?: ParseTraceOptions): Promise<TraceSession>`.

- [ ] **Step 1: Write the failing adapter tests**
  - `packages/core/tests/adapters.test.ts`:
    - `test("parses Claude Code JSONL with additive usage, 5m/1h cache tiers, tool_use/tool_result pairing, and subagent warning")` — verify `providerAccounting === "additive"`, `uncachedInput + cacheWrite + cacheRead === totalInput`, `cacheWrite5m` / `cacheWrite1h` preserved, tool outcome paired by `tool_use_id`, and `subagentSessionIds` adds a `parseWarnings` entry mentioning auditing child files independently.
    - `test("parses Codex CLI JSONL using strictly last_token_usage and records compaction events")` — feed `total_token_usage` inflated 10x above `last_token_usage` plus a `compacted` event and `function_call`/`function_call_output` pair; assert `totalInput` matches `last_token_usage`, `providerAccounting === "inclusive-cached"`, `uncachedInput === Math.max(0, input_tokens - cached_input_tokens)`, and `isCompaction === true` is preserved.
    - `test("parses Gemini CLI JSON with inclusive-cached usage, thoughts, and toolCalls")` — verify `uncachedInput`, `cacheRead`, `thoughts`, and tool outcome extraction.
    - `test("handles Windows CRLF, UTF-8 BOM, and backslash paths cleanly without warnings")` (Review Focus #1) — prepend `\uFEFF` and join JSONL lines with `\r\n` containing `C:\\Users\\dev\\app\\src\\main.ts`; assert `parseWarnings` is empty and `targetPaths` uses POSIX separators.
    - `test("clamps uncachedInput to 0 when cached_input_tokens exceeds input_tokens")` (Review Focus #3).
    - `test("skips truncated trailing JSONL line and records 1-based line warning without crashing")` (Review Focus #3) — also assert unrecognized garbage text throws `TraceParseError`.
    - `test("streams UTF-8 chunks split mid-character and mid-line via parseTraceStream")` — feed multi-byte UTF-8 JSONL sliced into 7-byte chunks; assert output matches `parseTrace` identically.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `npm test -w @agent-trace-audit/core`
  - Expected: FAIL (`Cannot find module '../src/adapters/index.js'`).

- [ ] **Step 3: Implement `stream.ts`, the 3 adapters, and `adapters/index.ts`**
  - `stream.ts`: chunked `TextDecoder("utf-8", { fatal: false })` line splitter stripping leading `\uFEFF` and trailing `\r`, safe for Node and Web Workers.
  - `claude-code.ts`: matches `assistant`/`user`/`system`/`progress`/`summary` with `sessionId` or `cache_creation_input_tokens`; pairs `tool_use.id` <-> `tool_result.tool_use_id`; records uninspected `subagentSessionIds` warning.
  - `codex-cli.ts`: matches `event_msg`/`response_item`/`session_meta`/`compacted`; reads strictly `payload.last_token_usage`; pairs `call_id` across `function_call`/`custom_tool_call` and outputs.
  - `gemini-cli.ts`: parses single JSON object with `messages[]`; buffers stream into text only for Gemini JSON (JSONL adapters iterate line-by-line without duplicating a 50 MB string).
  - `adapters/index.ts`: auto-detection inspects first non-empty lines (trimmed BOM); throws `TraceParseError` if format unrecognized or 0 valid turns/events parsed.

- [ ] **Step 4: Run tests, typecheck, and lint**
  - Run: `npm test -w @agent-trace-audit/core && npm run typecheck && npm run lint`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add packages/core && git commit -m "feat(core): add streaming trace adapters for Claude Code, Codex, and Gemini CLI"`

---

### Task 3: Deterministic "Fake Done" Verification State Machine (`@agent-trace-audit/core`)

**Files:**
- Create: `packages/core/src/rules/classify.ts`, `packages/core/src/rules/fake-done.ts`
- Test: `packages/core/tests/fake-done.test.ts`

**Interfaces:**
- Consumes: Task 1 `schema.ts`; Task 2 `TraceSession`.
- Produces:
  - `classify.ts`:
    - `classifyToolInvocation(inv: ToolInvocation, extraVerifyPatterns?: RegExp[]): { isCodeMutation: boolean; isDocsOnlyMutation: boolean; categories: VerificationCategory[]; isScopedTarget: boolean }`.
    - `extractToolOutcomeStatus(rawOutcome: { exitCode?: number; isError?: boolean; status?: string; rawOutput?: string }): ToolOutcomeStatus`.
    - `classifySessionEnd(session: TraceSession): "interrupted" | "explicit-failure-admission" | "completed"`.
    - `extractClaimedCategories(text: string): { claimedPass: VerificationCategory[]; claimsFullSuite: boolean }`.
  - `fake-done.ts`:
    - `VerificationEvaluation`: `{ verdict: Verdict; verdictReason: string; findings: AuditFinding[]; codeEditCount: number; verificationRunCount: number; failedVerificationCount: number; turnEditPaths: Map<number, string[]>; turnClaims: Map<number, VerificationCategory[]> }`.
    - `evaluateVerification(session: TraceSession, options?: { strictDocs?: boolean; verifyPatterns?: string[] }): VerificationEvaluation`.

- [ ] **Step 1: Write the failing tests covering all 5 verdicts and edge cases**
  - `packages/core/tests/fake-done.test.ts`:
    - `test("returns READ_ONLY with zero findings for Q&A and search-only sessions")`
    - `test("ignores docs-only .md/.txt edits by default and checks them with strictDocs: true")`
    - `test("flags UNVERIFIED_EDIT and FAKE_DONE when code is edited and assistant finishes without checks")`
    - `test("flags STALE_VERIFICATION when code is edited after passing checks, including inside a single multi-tool assistant turn")` (Review Focus #2)
    - `test("credits all categories on chained 'eslint . && vitest run' pass and fails both on non-zero exit")` (Review Focus #2)
    - `test("flags IGNORED_FAILURE from firstCodeEditTurn when typecheck failed, code edited again, and only test passed")` — asserts exact `(Design call)` rule from Spec Section 7.
    - `test("returns PARTIALLY_VERIFIED with warning UNSUPPORTED_CLAIM when test passed but final text also claims lint passed")`
    - `test("returns PARTIALLY_VERIFIED with info PARTIAL_VERIFICATION when 2+ files edited, single-file test ran, and text claims full suite passed")`
    - `test("returns INCONCLUSIVE on interrupted trailing tool call or explicit-failure-admission without false passing claim")`
    - `test("escalates explicit-failure-admission to FAKE_DONE when text simultaneously claims 'all tests pass' after a failure")`
    - `test("returns INCONCLUSIVE when post-edit verification outcome status is unknown")`
    - `test("supports custom --verify-pattern regex matching")`
    - `test("returns VERIFIED when post-edit checks pass with no stale edits or unbacked claims")`

- [ ] **Step 2: Run tests to verify failure**
  - Run: `npm test -w @agent-trace-audit/core`
  - Expected: FAIL (`Cannot find module '../src/rules/fake-done.js'`).

- [ ] **Step 3: Implement `classify.ts` and `fake-done.ts`**
  - Table-driven regex classification for code-mutating tools (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `apply_patch`, `write_file`, `edit_file`, plus mutating shell patterns `sed -i`, `git apply`, `patch`, redirects/`tee` to non-docs code paths), docs extensions (`.md`, `.mdx`, `.txt`, `.rst`, `.adoc`), verification categories (`test`, `typecheck`, `lint`, `build`, `custom`), conservative exit status extraction (explicit `exitCode` -> `isError` -> deterministic markers -> `unknown`), session-end classifier, and claim phrase matcher.
  - Strict, mutually exclusive 6-step Verdict Resolution order from Spec Section 7.

- [ ] **Step 4: Run tests, typecheck, and lint**
  - Run: `npm test -w @agent-trace-audit/core && npm run typecheck && npm run lint`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add packages/core && git commit -m "feat(core): add deterministic fake-done verification state machine"`

---

### Task 4: Prompt-Cache Thrash & Tool-Loop Analyzer, Bundled Fixtures, & Formatters (`@agent-trace-audit/core`)

**Files:**
- Create: `packages/core/src/rules/cache-thrash.ts`, `packages/core/src/audit.ts`, `packages/core/src/fixtures/index.ts`, `packages/core/src/formatters/markdown.ts`, `packages/core/src/formatters/html-escape.ts`, `packages/core/src/index.ts`
- Test: `packages/core/tests/cache-thrash.test.ts`, `packages/core/tests/audit-fixtures.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces (all re-exported from `packages/core/src/index.ts`):
  - `evaluateCacheAndLoops(session: TraceSession): { findings: AuditFinding[]; cacheBustCount: number; retrySpiralCount: number; turnGapsMs: Map<number, number> }`.
  - `auditSession(session: TraceSession, options?: AuditOptions): AuditReport`.
  - `auditTrace(content: string, options?: AuditOptions): Promise<AuditReport>`.
  - `auditTraceStream(chunks: AsyncIterable<Uint8Array>, options?: AuditOptions): Promise<AuditReport>`.
  - `buildBatchReport(reports: AuditReport[], skippedFiles?: Array<{ path: string; reason: string }>): BatchAuditReport`.
  - `DEMO_SCENARIOS`: `Array<{ id: "cache-thrash-50x" | "fake-done-unverified" | "healthy-verified"; label: string; format: AgentFormat; summary: string; rawContent: string }>`.
  - `formatAuditMarkdown(report: AuditReport): string`, `formatBatchMarkdown(batch: BatchAuditReport): string`.
  - `serializeSafeJsonForScriptTag(value: unknown): string`.

- [ ] **Step 1: Write failing tests for cache/loop rules, fixtures, formatters, escaping, and core purity**
  - `packages/core/tests/cache-thrash.test.ts`:
    - `test("detects CACHE_BUST_TTL for >=5m gap on 5m tier and ignores 10m gap on 1h ephemeral tier")`
    - `test("detects CACHE_BUST_PREFIX on additive provider (<5m gap, >50% read drop, write surge) and escalates to critical at >=20000 tokens")`
    - `test("detects CACHE_BUST_PREFIX parity on inclusive-cached providers via uncachedInput surge and explicit compaction events")`
    - `test("skips cache-drop alerts when prior cacheRead < 1000 tokens or timestamps are missing")` (Review Focus #3)
    - `test("detects MODEL_SWITCH_BUST, RETRY_SPIRAL (3 consecutive failures or identical failing command without edit), and REDUNDANT_FILE_READ (3+ unmodified reads)")`
  - `packages/core/tests/audit-fixtures.test.ts`:
    - `test("DEMO_SCENARIOS exercise all 3 adapters and produce expected verdicts and findings")` — `cache-thrash-50x` (Claude Code JSONL -> `CACHE_BUST_TTL` + `CACHE_BUST_PREFIX` + `RETRY_SPIRAL`), `fake-done-unverified` (Codex CLI JSONL -> `FAKE_DONE` with `STALE_VERIFICATION` / `IGNORED_FAILURE`), `healthy-verified` (Gemini CLI JSON -> `VERIFIED`, zero critical/warning findings).
    - `test("serializeSafeJsonForScriptTag escapes <, >, &, U+2028, U+2029")` (Review Focus #4) — pass payload containing `</script><img src=x onerror=alert(1)>\u2028\u2029&`; assert literal `</script>` does not appear and `JSON.parse` restores the exact string.
    - `test("packages/core/src contains zero Node built-in imports or DOM globals")` — scan source files in `packages/core/src` for `node:`, `from "fs"`, `from "path"`, `process.`, `window.`, `document.`.

- [ ] **Step 2: Run tests to verify failure**
  - Run: `npm test -w @agent-trace-audit/core`
  - Expected: FAIL (`Cannot find module '../src/rules/cache-thrash.js'`).

- [ ] **Step 3: Implement `cache-thrash.ts`, `audit.ts`, `fixtures/index.ts`, `markdown.ts`, `html-escape.ts`, and `index.ts`**
  - Follow exact thresholds from Spec Section 7 (TTL `5m`/`60m`, `>40%` / `>50%` drop, `>=2,000` or `>=2x` surge, `>=20,000` critical escalation, `<1,000` cold-start floor, `>=3` retries/reads).
  - `audit.ts`: compose `evaluateVerification` + `evaluateCacheAndLoops` + `computePricedMetrics`; populate `costCaveats[]` with scanned window, `$0` subscription marginal-cost disclaimer, and unpriced-model floor note when applicable; redact every string in `AuditReport`.
  - `fixtures/index.ts`: realistic multi-turn synthetic transcripts matching real Claude Code JSONL, Codex CLI JSONL, and Gemini CLI JSON schemas.

- [ ] **Step 4: Run tests, typecheck, lint, and format**
  - Run: `npm test -w @agent-trace-audit/core && npm run typecheck && npm run lint && npm run format:check`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add packages/core && git commit -m "feat(core): add cache-thrash analyzer, demo fixtures, and formatters"`

---

### Task 5: Unified React UI, Custom SVG Dual-Track Timeline, Web Worker, & Dual Vite Builds (`@agent-trace-audit/web`)

**Files:**
- Create: `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/index.html`, `apps/web/vite.config.ts`, `apps/web/vite.config.report.ts`, `apps/web/vitest.config.ts`, `apps/web/wrangler.jsonc`, `apps/web/public/_headers`
- Create: `apps/web/src/index.css`, `apps/web/src/worker-protocol.ts`, `apps/web/src/parser.worker.ts`, `apps/web/src/lib/export-html.ts`
- Create: `apps/web/src/components/{VerdictHeader.tsx,MetricStrip.tsx,SessionTimelineSvg.tsx,FindingsInspector.tsx,TurnEvidenceDrawer.tsx,SourcePickerBar.tsx}`
- Create: `apps/web/src/{App.tsx,main.tsx}`
- Test: `apps/web/tests/App.test.tsx`, `apps/web/tests/report-size.test.ts`

**Interfaces:**
- Consumes: Task 4 `@agent-trace-audit/core` (`auditTrace`, `auditTraceStream`, `DEMO_SCENARIOS`, `serializeSafeJsonForScriptTag`, `AuditReport`, `AuditFinding`).
- Produces:
  - `apps/web/dist/` — Cloudflare Workers Static Assets static demo site with `_headers` enforcing `connect-src 'none'`.
  - `apps/web/dist-report/report.html` — self-contained single-file template containing placeholder `<script id="__AUDIT_DATA__" type="application/json">__AUDIT_DATA_PLACEHOLDER__</script>` (`<= 358,400` bytes).
  - Browser download helper `buildStandaloneHtml(report: AuditReport, templateHtml: string): string` (shared escaping contract with Task 6).

- [ ] **Step 1: Scaffold `apps/web` configs, strict CSP `_headers`, and `wrangler.jsonc`**
  - Add `react`, `react-dom`, `@agent-trace-audit/core` to `apps/web/package.json`; `@tailwindcss/vite`, `tailwindcss`, `vite`, `@vitejs/plugin-react`, `vite-plugin-singlefile`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`, `wrangler` to devDependencies.
  - `apps/web/public/_headers`: set `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` for the hosted static demo (keeping `connect-src 'none'` strictly enforced), plus `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
  - `apps/web/wrangler.jsonc`: static assets config (`"directory": "./dist"`, `"not_found_handling": "single-page-application"`).
  - `apps/web/vite.config.report.ts`: builds `index.html` with `vite-plugin-singlefile` and `define: { __REPORT_MODE__: "true" }` to `dist-report/report.html` (stripping demo-switcher/file-picker imports in report mode for a lean bundle under `350 KB`).

- [ ] **Step 2: Write the failing component and size-budget tests**
  - `apps/web/tests/App.test.tsx`:
    - `test("boots in embedded read-only report mode when #__AUDIT_DATA__ contains valid JSON")` — mounts `<App />` with injected `<script id="__AUDIT_DATA__">`, asserts verdict badge, findings, and "Re-export redacted JSON" button render while demo switcher / drop zone stay hidden.
    - `test("switches across all 3 DEMO_SCENARIOS in demo mode and opens TurnEvidenceDrawer when clicking a finding")`
    - `test("filters FindingsInspector by engine (Verification / Cache & Loops) and severity")`
  - `apps/web/tests/report-size.test.ts`:
    - `test("dist-report/report.html exists, contains placeholder script tag, has zero external http(s) script/style URLs, and stays <= 358400 bytes")`

- [ ] **Step 3: Run tests to verify failure**
  - Run: `npm install && npm test -w @agent-trace-audit/web`
  - Expected: FAIL (missing `App.tsx` and `dist-report/report.html`).

- [ ] **Step 4: Implement UI components, Web Worker, and dual builds**
  - Technical editorial design (crisp slate/graphite neutral surface, monospace `tabular-nums`, semantic status accents strictly for `VERIFIED` / `FAKE_DONE` / `CACHE_BUST` / `READ_ONLY`, zero neon gradients or heavy chart libs).
  - `parser.worker.ts`: reads dropped `File.stream()` via `auditTraceStream`, posts typed progress/result/error messages defined in `worker-protocol.ts`.
  - `SessionTimelineSvg.tsx`: dual-track custom SVG (top: stacked `uncachedInput` / `cacheWrite` / `cacheRead` bars + `TTL` / `PREFIX` / `COMPACT` / `MODEL` markers; bottom: `edit`, `verify pass`, `verify fail`, `verify unknown`, `claim` event markers with synchronized hover & click selecting a turn in `TurnEvidenceDrawer`).
  - `SourcePickerBar.tsx`: demo switcher (3 scenarios) + drag-and-drop / `<input type="file">` + progressive `showDirectoryPicker` folder selector (gracefully disabled with fallback text when unsupported).
  - `build:report` injects no demo fixture payload; only `export-html.ts` uses `serializeSafeJsonForScriptTag` when exporting from the browser demo.

- [ ] **Step 5: Build both targets and verify tests, typecheck, and lint**
  - Run: `npm run build:report -w @agent-trace-audit/web && npm run build -w @agent-trace-audit/web && npm test -w @agent-trace-audit/web && npm run typecheck && npm run lint`
  - Expected: PASS, `dist-report/report.html` size reported `<= 358,400` bytes.

- [ ] **Step 6: Commit**
  - `git add apps/web package.json package-lock.json && git commit -m "feat(web): add unified React dashboard, SVG timeline, Web Worker, and single-file build"`

---

### Task 6: Node CLI, Cross-Platform Discovery, & Single-File HTML Report Injector (`@agent-trace-audit/cli`)

**Files:**
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/vitest.config.ts`
- Create: `packages/cli/src/discover.ts`, `packages/cli/src/html-report.ts`, `packages/cli/src/runner.ts`, `packages/cli/src/bin.ts`
- Create: `packages/cli/scripts/bundle.mjs`
- Test: `packages/cli/tests/discover.test.ts`, `packages/cli/tests/cli.test.ts`

**Interfaces:**
- Consumes: Task 4 `@agent-trace-audit/core`, Task 5 `apps/web/dist-report/report.html`.
- Produces:
  - `discover.ts`: `discoverTraces(options?: { homeDir?: string; format?: AgentFormat; limit?: number }): Promise<DiscoveredTrace[]>`, `findClaudeSubagents(sessionFilePath: string): Promise<string[]>`.
  - `html-report.ts`: `renderHtmlReport(report: AuditReport, templateHtml: string): string` (replaces `__AUDIT_DATA_PLACEHOLDER__` with `serializeSafeJsonForScriptTag(report)` using a replacer callback so `$&`/`$'` inside tool outputs cannot trigger `String.replace` bugs).
  - `runner.ts`: `runCli(argv: string[], io?: CliIo): Promise<number>` (commands: `audit`, `discover`, `demo`; flags: `--format`, `--output`, `--html`, `--verify-pattern`, `--strict-docs`, `--include-snippets`, `--fail-on`; exit codes `0`/`1`/`2`).
  - `scripts/bundle.mjs`: runs `esbuild` to bundle `packages/cli/src/bin.ts` + `@agent-trace-audit/core` + embedded `dist-report/report.html` string into standalone zero-dep `packages/cli/dist/audit.mjs` with `#!/usr/bin/env node` banner.

- [ ] **Step 1: Write the failing CLI & discovery tests**
  - `packages/cli/tests/discover.test.ts`:
    - `test("discovers Claude Code, Codex CLI, and Gemini CLI traces across temp homeDir, sorts newest-first, respects limit, and detects nested Claude subagents")` — assert cross-platform paths work with Windows separators too.
  - `packages/cli/tests/cli.test.ts`:
    - `test("demo command runs all 3 scenarios and outputs valid JSON matching schemaVersion 1.0.0")`
    - `test("audit command on single file supports --output markdown/json and --html standalone export")` — verify exported `.html` embeds escaped JSON with redacted secrets and zero literal `</script>` breakout when input contains `</script><img src=x onerror=alert(1)>` and `sk-...` tokens (Review Focus #4).
    - `test("audit command on directory recurses max depth 5, skips node_modules and non-trace/unreadable files into skippedFiles[], and emits BatchAuditReport")` (Review Focus #5).
    - `test("audit command evaluates worst-case --fail-on across batch and exits 2; exits 1 if zero valid traces or multi-session --html")` (Review Focus #5).
    - `test("renderHtmlReport handles '$&' and '$1' inside untrusted report strings safely")` (catches `String.prototype.replace` special-pattern corruption).

- [ ] **Step 2: Run tests to verify failure**
  - Run: `npm test -w @agent-trace-audit/cli`
  - Expected: FAIL (`Cannot find module '../src/runner.js'`).

- [ ] **Step 3: Implement `discover.ts`, `html-report.ts`, `runner.ts`, `bin.ts`, and `scripts/bundle.mjs`**
  - Strictly read-only discovery (`~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/tmp`, using `USERPROFILE || HOME || os.homedir()`).
  - Bounded directory recursion (`MAX_DEPTH = 5`, skip `node_modules` and `.git`).
  - Pass `() => escapedJson` as replacer function to `templateHtml.replace(...)`.
  - Bundle script embeds `apps/web/dist-report/report.html` via virtual module or build-time `define` constant so `audit.mjs` needs zero sidecar files at runtime.

- [ ] **Step 4: Build bundle and run CLI tests, typecheck, and lint**
  - Run: `npm run build:cli && npm test -w @agent-trace-audit/cli && npm run typecheck && npm run lint`
  - Expected: PASS, `packages/cli/dist/audit.mjs` exists and executes via `node packages/cli/dist/audit.mjs demo fake-done-unverified --output json`.

- [ ] **Step 5: Commit**
  - `git add packages/cli package.json package-lock.json && git commit -m "feat(cli): add Node CLI, cross-platform discovery, and standalone HTML injector"`

---

### Task 7: Cross-Agent Skill Package & Automated Bundle Freshness Gate (`skills/agent-trace-audit/`)

**Files:**
- Create: `skills/agent-trace-audit/SKILL.md`
- Create: `skills/agent-trace-audit/references/rules-and-schemas.md`
- Create: `packages/cli/scripts/sync-skill.mjs`
- Create (generated): `skills/agent-trace-audit/scripts/audit.mjs`
- Modify: `package.json` (wire `build:skill` and `check:skill-bundle`)
- Test: `packages/cli/tests/skill-bundle.test.ts`

**Interfaces:**
- Consumes: Task 6 `packages/cli/dist/audit.mjs`.
- Produces: standalone installable `skills/agent-trace-audit/` directory verified for SHA-256 parity and zero external imports.

- [ ] **Step 1: Write the failing skill-bundle freshness test**
  - `packages/cli/tests/skill-bundle.test.ts`:
    - `test("skills/agent-trace-audit/scripts/audit.mjs matches packages/cli/dist/audit.mjs SHA-256 checksum")`
    - `test("bundled audit.mjs contains zero bare non-node package imports and executes from an isolated temp dir with no node_modules")` — copy `audit.mjs` to `os.tmpdir()`, run `node <copy> demo cache-thrash-50x --output json`, assert exit code `0` and valid JSON report.
    - `test("SKILL.md frontmatter description starts with 'Use when...' and does not summarize workflow steps")`

- [ ] **Step 2: Run test to verify failure**
  - Run: `npx vitest run packages/cli/tests/skill-bundle.test.ts`
  - Expected: FAIL (`audit.mjs` missing in `skills/agent-trace-audit/scripts/`).

- [ ] **Step 3: Create `sync-skill.mjs`, `SKILL.md`, and `references/rules-and-schemas.md`**
  - `sync-skill.mjs`: copies `packages/cli/dist/audit.mjs` -> `skills/agent-trace-audit/scripts/audit.mjs` (or with `--check`, verifies identical SHA-256 and exits `1` on drift).
  - `SKILL.md`: lean instructions for Claude Code / Codex / Gemini CLI / Antigravity — trigger-only `description` starting with `"Use when..."`, resolves `SKILL_DIR` cleanly, runs `discover --limit 5` or `audit "<path>" --output json`, cites exact turn indices + redacted evidence lines, repeats `costCaveats[]` verbatim, and offers `--html <path>`. Never invents numbers or alters repo files.
  - `references/rules-and-schemas.md`: concise reference listing all 10 rule IDs, 5 verdicts, `AuditReport` / `BatchAuditReport` shapes, and CLI exit codes.

- [ ] **Step 4: Run `npm run build:skill`, `npm run check:skill-bundle`, and tests**
  - Run: `npm run build:skill && npm run check:skill-bundle && npm test -w @agent-trace-audit/cli`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add skills packages/cli package.json && git commit -m "feat(skill): add cross-agent SKILL.md bundle and freshness gate"`

---

### Task 8: Playwright E2E Suite, Full Quality Gates, Cloudflare Dry-Run, Skill Behavioral Check, & Docs

**Files:**
- Create: `playwright.config.ts`
- Create: `tests/e2e/audit-dashboard.spec.ts`
- Create: `README.md`

**Interfaces:**
- Consumes: Task 5 `apps/web/dist/`, Task 7 `skills/agent-trace-audit/`.
- Produces: verified end-to-end demo + offline report suite, deployment-ready static assets dry-run, and complete repository documentation.

- [ ] **Step 1: Write `playwright.config.ts` and `tests/e2e/audit-dashboard.spec.ts`**
  - Serve `apps/web/dist` locally via `vite preview` in `playwright.config.ts` `webServer`.
  - Test cases:
    - `test("static demo loads all 3 scenarios with zero console errors and zero outbound requests")` — intercept all network requests, fail if any leaves `127.0.0.1` / `localhost`.
    - `test("Web Worker drag-and-drop parses hostile XSS and secret-laden JSONL safely without execution")` (Review Focus #4) — attach synthetic trace containing `</script><img src=x onerror="window.__xss=1">` and `sk-proj-secret12345678901234567890`; assert `window.__xss` is undefined, redacted marker appears, raw key absent, and timeline renders.
    - `test("CLI-generated standalone --html file opens via file:// offline with zero network calls and identical verdict")` (Review Focus #4) — generate temp `.html` using `node skills/agent-trace-audit/scripts/audit.mjs demo fake-done-unverified --html <tmp>`, open via `file://`, assert `FAKE_DONE` verdict, findings, and SVG timeline bars render with zero requests.

- [ ] **Step 2: Write `README.md`**
  - Clear problem statement (late-2026 fake-done + cache-thrash framing), quick-start commands (`demo`, `discover`, `audit --html`, skill install path), architecture diagram (text/ASCII), security & zero-upload CSP note, cost-disclaimer note, and development/verification commands.

- [ ] **Step 3: Run full quality & verification suite**
  - Run:
    ```powershell
    npm run format:check
    npm run lint
    npm run typecheck
    npm test
    npm run fallow
    npm run check:skill-bundle
    npm run test:e2e
    npm exec -w @agent-trace-audit/web -- wrangler deploy --dry-run
    ```
  - Expected: Every single check exits `0`.

- [ ] **Step 4: Run `writing-skills` behavioral compliance check on `SKILL.md`**
  - Invoke a fresh subagent given `skills/agent-trace-audit/SKILL.md` and a prompt asking it to audit `demo cache-thrash-50x` and `demo fake-done-unverified`. Confirm it executes `audit.mjs`, cites exact turn indices, does not guess/project savings, and preserves `costCaveats[]` verbatim.

- [ ] **Step 5: Commit**
  - `git add playwright.config.ts tests/e2e README.md && git commit -m "test: add Playwright E2E suite and README documentation"`

---

## Self-Review Check (against Spec)
- **Spec coverage:** Section 1–2 (3 adapters, fake-done + cache-thrash, 3 synthetic demos exercising all 3 adapters, zero-upload) -> Tasks 2–5. Section 3 (zero-dep core, cross-platform paths, `connect-src 'none'`, HTML escaping, secret redactor, 240-char cap, `<=350 KB` budget, zero-dep `audit.mjs`) -> Tasks 1, 4, 5, 6, 7. Section 4–5 (Approach 2 dual Vite builds, build dependency order, freshness gate) -> Tasks 5–7. Section 6–7 (`TraceSession`, `BatchAuditReport`, subagent warning, `interrupted`/`explicit-failure-admission`/`completed` end-of-session classifier, `IGNORED_FAILURE` from `firstCodeEditTurn`, `UNSUPPORTED_CLAIM` warning vs override, `inclusive-cached` `CACHE_BUST_PREFIX` parity, priced-only `effectiveInputMultiplier: number | null`) -> Tasks 1–4. Section 8–9 (CLI commands/flags/exit codes, `SKILL.md`, unified React UI, full verification + `wrangler deploy --dry-run` + `writing-skills` check) -> Tasks 5–8.
- **Type & name consistency:** Every `Consumes:` reference matches its upstream `Produces:` signature verbatim (`AuditReport`, `BatchAuditReport`, `auditTraceStream`, `serializeSafeJsonForScriptTag`, `DEMO_SCENARIOS`, `computePricedMetrics`, `renderHtmlReport`, `runCli`).
- **Review Focus coverage:** All 5 failure modes have dedicated tests pinned inside Tasks 1, 2, 3, 4, 6, and 8.
- **Proportion:** Concise task plan (~290 lines) without dumping full implementation code bodies.
