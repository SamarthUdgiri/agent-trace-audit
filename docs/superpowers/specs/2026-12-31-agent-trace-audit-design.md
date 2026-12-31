# `agent-trace-audit` — Design Specification

- **Working name:** `agent-trace-audit` (`@agent-trace-audit/*`, repository folder `D:\Code\agent-trace-audit`)
- **Date:** `2026-12-31`
- **Status:** Draft (Pending Approval)
- **Candidate public names:** `agent-trace-audit` (clear, searchable), `tracegate`, `prooftrace`

---

## 1. Intent & Why

Modern coding-agent workflows suffer from two recurring, measurable failure modes that existing tools do not cover together:

1. **Silent "fake done" runs:** Coding agents edit source files and report success or completion without running verification commands after their final edit, after a failing exit code, or after claiming checks passed that never ran. Language models cannot reliably self-audit these gaps.
2. **Prompt-cache thrashing and loop waste:** Flat token totals obscure the cost difference between prompt-cache reads (typically ~0.1x base input rate) and cache writes (typically ~1.25x–2x base input rate). Idle TTL gaps, prefix/compaction resets, mid-session model switches, and repeating failing tool loops inflate spend dramatically without obvious visibility.

Existing utilities (such as `caveman-learn` and `ccusage`) concentrate on aggregate token counts, spending summaries, and instruction-file bloat. They do not pair **deterministic verification-integrity auditing** with **turn-by-turn prompt-cache invalidation root-cause attribution**.

**Portfolio purpose:** Follow-up showcase to `json-collab` demonstrating complementary senior full-stack and systems craft: a zero-dependency strict TypeScript core, multi-vendor trace normalization, a deterministic finite-state verification engine, non-blocking Web Worker parsing in the browser, cross-agent skill packaging, CSP-enforced zero-upload privacy, and unified single-file HTML report generation.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **100% local, zero-upload execution:** All parsing, redaction, and auditing run locally in the Node.js CLI or inside a browser Web Worker. No trace bytes leave the user's machine.
- **Pluggable v1 trace adapters:** Normalize **Claude Code** JSONL, **Codex CLI** JSONL, and **Gemini CLI** JSON into one canonical `TraceSession` model with format auto-detection and fault-tolerant handling of partial/corrupted JSONL lines (`parseWarnings[]`).
- **Deterministic "Fake Done" state machine:** Produce exact, reproducible verdicts (`VERIFIED`, `FAKE_DONE`, `PARTIALLY_VERIFIED`, `READ_ONLY`, `INCONCLUSIVE`) backed by turn indices, tool calls, and exit codes—with zero false positives on read-only, Q&A, research, or docs-only runs.
- **Deterministic prompt-cache thrash & tool-loop analyzer:** Normalize provider-specific token accounting accurately (additive Anthropic counts vs. inclusive OpenAI/Gemini counts) and pinpoint cache-bust events, retry spirals, and redundant file reads.
- **Dual output from one UI and core:**
  - Machine-readable JSON and compact Markdown for calling agents (`SKILL.md` cites exact turns rather than guessing).
  - Zero-CDN, self-contained interactive HTML report (`--html`) visually identical to the hosted Cloudflare static demo.
- **Instant first-impression showcase:** Ship 3 realistic synthetic sample traces exercising all three adapters:
  - `cache-thrash-50x` — **Claude Code JSONL** (highlights `cache_creation_input_tokens`, `ephemeral_5m_input_tokens` / `ephemeral_1h_input_tokens`, TTL gap, prefix reset, and retry spiral).
  - `fake-done-unverified` — **Codex CLI JSONL** (highlights `apply_patch` / shell edits, stale verification after a trailing edit, ignored test failure, and `last_token_usage` accounting).
  - `healthy-verified` — **Gemini CLI JSON** (highlights clean edit -> passing verification -> accurate completion claim and steady cache reuse).

### Non-Goals (v1)
- No backend API, database, user accounts, or encrypted snapshot-sharing links.
- No background file-watcher daemon, ephemeral `localhost` server, or harness-specific Stop Hook installer.
- No LLM-in-the-loop judging or semantic scoring inside the audit engine.
- No extrapolated monthly/annual dollar projections, run-rate forecasts, or "verified savings" claims.
- No automatic modification of user code, git state, or `CLAUDE.md` / `AGENTS.md`.

### Anti-Goals
- Flagging Q&A, exploration, or pure Markdown/text note sessions as `FAKE_DONE`.
- Double-counting cached tokens across providers with incompatible usage schemas.
- Requiring `npm install` to invoke the installed skill, or letting `skills/agent-trace-audit/scripts/audit.mjs` drift out of sync with `packages/core`.
- Freezing the browser main thread on large (20–50 MB) JSONL transcripts.
- Relying on bloated chart libraries or generic dashboard templates that push exported single-file HTML reports past `350 KB`.

---

## 3. Constraints & Security Invariants

1. **Runtime & workspace baseline:** Node.js `>=20.11.0`, strict TypeScript (ESM), `npm` workspaces monorepo.
2. **Pure `packages/core` boundary:** Zero runtime dependencies and zero Node-only (`fs`, `path`, `os`, `process`) or DOM-only (`window`, `document`) globals in `@agent-trace-audit/core` so the exact same code runs in Node CLI and browser Web Workers.
3. **Cross-platform paths:** Handle Windows (`USERPROFILE`, backslashes, drive letters), macOS, and Linux (`HOME`, forward slashes), including Claude Code's hyphen-encoded project directory names.
4. **Zero-upload proof on the hosted demo:** Deploy `apps/web` to Cloudflare Workers Static Assets with strict response headers including:
   - `Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`
   - The `connect-src 'none'` directive ensures browsers block outbound network calls even if code accidentally attempted one.
   - *(Note: `'unsafe-inline'` for script/style applies strictly to the standalone single-file HTML report template mode; the hosted static `dist/` build avoids inline scripts where Vite allows, keeping `connect-src 'none'` enforced on both.)*
5. **Safe HTML report embedding (XSS prevention):** When `packages/cli` injects the serialized `AuditReport` into `<script id="__AUDIT_DATA__" type="application/json">...</script>`, it must escape `<`, `>`, `&`, `\u2028`, and `\u2029` (as `\u003c`, `\u003e`, `\u0026`, `\u2028`, `\u2029`) so untrusted tool outputs containing `</script>` cannot break out of the JSON block.
6. **Secret hygiene & snippet minimization:**
   - Default export mode (`--include-snippets` off) omits raw file contents and full stdout/stderr logs. Reports retain only file paths, sanitized command strings, exit codes, token counts/deltas, and short redacted evidence snippets (max 240 chars per snippet).
   - A deterministic secret redactor in `packages/core` runs on every exported command string, target path, claim excerpt, and snippet, masking common secret formats: OpenAI/Anthropic-style `sk-...`, GitHub `ghp_...` / `github_pat_...`, `Authorization: Bearer ...`, JWTs (`eyJ...`), PEM private-key blocks, AWS access keys (`AKIA...`), and secret-like URL query parameters (`token`, `key`, `secret`, `password`, `api_key`, `access_token`, `sig`).
7. **Size & packaging budgets:**
   - Single-file HTML template (`dist-report/report.html`): `<= 350 KB` uncompressed (achieved via custom SVG charts/timelines and zero heavy charting libraries).
   - Skill script (`skills/agent-trace-audit/scripts/audit.mjs`): self-contained single ESM file runnable with `node` directly and zero runtime `node_modules`.

---

## 4. Approaches Considered & Selected Approach

| Approach | Summary | Tradeoffs |
| --- | --- | --- |
| **1. Separate vanilla HTML template** | `packages/core` + `packages/cli` + `skills/` + `apps/web`, with a separate lightweight vanilla HTML/CSS/SVG template (~35–40 KB) in `packages/core` for `--html`. | Smallest exported `.html` files and decoupled build steps, **but** forces maintaining and testing two separate UIs that drift apart. |
| **2. Unified single-file React report template (Selected)** | Same zero-dep `packages/core` and bundled `audit.mjs`, plus `apps/web` built twice: `dist/` for Cloudflare Static Assets and `dist-report/report.html` via `vite-plugin-singlefile` for CLI `--html` embedding. | Larger exported `.html` files (~250–350 KB) and CLI build depends on `apps/web` building first, **but** one UI is built, polished, and Playwright-tested once, guaranteeing zero drift between offline reports and the hosted demo with zero CDN calls. |
| **3. Ephemeral localhost preview server** | `audit --open` spins up a local HTTP server serving `apps/web` and paginated trace JSON over `localhost`. | Handles massive multi-session folders comfortably, **but** loses portable single-file `.html` reports that can be attached to a PR/ticket and works poorly inside sandboxed agent shells. |

**Selected:** **Approach 2** (confirmed by Samarth). Custom SVG timelines keep the single-file template well under the `350 KB` budget, eliminate dual-UI maintenance, and ensure local skill exports match the public Cloudflare demo pixel-for-pixel.

---

## 5. System Architecture & Package Boundaries

```text
agent-trace-audit/
├── packages/
│   ├── core/          # @agent-trace-audit/core (zero runtime deps, pure TS)
│   └── cli/           # @agent-trace-audit/cli (Node 20+ CLI + HTML injector)
├── apps/
│   └── web/           # @agent-trace-audit/web (React 19 + Vite 6 + Tailwind v4)
├── skills/
│   └── agent-trace-audit/
│       ├── SKILL.md
│       ├── references/rules-and-schemas.md
│       └── scripts/audit.mjs   # generated single-file zero-dep CLI bundle
├── docs/
│   └── superpowers/specs/
├── eslint.config.mjs
├── .prettierrc.json
├── .fallowrc.json
├── playwright.config.ts
└── package.json       # npm workspaces root; tool devDeps live strictly here
```

### Build Dependency Order
1. `npm run build -w @agent-trace-audit/core` — typecheck and compile core types/modules.
2. `npm run build:report -w @agent-trace-audit/web` — emit single-file `apps/web/dist-report/report.html` via `vite-plugin-singlefile` (no sample-picker chrome or live folder scanner needed when `__AUDIT_DATA__` is present).
3. `npm run build -w @agent-trace-audit/web` — emit static demo site `apps/web/dist/` + Cloudflare `_headers` file for `wrangler.jsonc`.
4. `npm run build -w @agent-trace-audit/cli` — bundle `packages/cli` + `@agent-trace-audit/core` with `esbuild` into `packages/cli/dist/audit.mjs`, reading/embedding `apps/web/dist-report/report.html` as a string asset, and copy the identical artifact to `skills/agent-trace-audit/scripts/audit.mjs`.

**Freshness invariant:** A Vitest test / script (`npm run check:skill-bundle`) verifies `skills/agent-trace-audit/scripts/audit.mjs` exists, matches the freshly built CLI bundle checksum, and has zero unresolved bare package imports.

---

## 6. Canonical Data Model & Adapter Normalization

### Core Types (`packages/core/src/schema.ts`)

- `AgentFormat`: `"claude-code" | "codex-cli" | "gemini-cli"`
- `Verdict`: `"VERIFIED" | "FAKE_DONE" | "PARTIALLY_VERIFIED" | "READ_ONLY" | "INCONCLUSIVE"`
- `VerificationCategory`: `"test" | "typecheck" | "lint" | "build" | "custom"`
- `NormalizedUsage`:
  - `uncachedInput: number` (non-cached prompt tokens billed at 1x)
  - `cacheRead: number` (tokens served from prompt cache)
  - `cacheWrite: number` (tokens written to prompt cache)
  - `cacheWrite5m?: number` (when logged separately by provider)
  - `cacheWrite1h?: number` (when logged separately by provider)
  - `output: number`
  - `thoughts?: number` (reasoning/thinking tokens when logged separately)
  - `totalInput: number` (`uncachedInput + cacheRead + cacheWrite`)
  - `providerAccounting: "additive" | "inclusive-cached"`
- `ToolInvocation`:
  - `id: string`
  - `name: string`
  - `kind: "edit" | "shell" | "read" | "search" | "other"`
  - `rawCommand?: string` (redacted before export)
  - `targetPaths: string[]` (normalized POSIX-style relative or redacted paths)
  - `timestamp?: string` (ISO-8601)
  - `categories: VerificationCategory[]` (populated when classified as verification)
  - `isScopedTarget: boolean` (true for single-file/narrow test/lint commands)
- `ToolOutcome`:
  - `invocationId: string`
  - `status: "pass" | "fail" | "unknown"`
  - `exitCode?: number`
  - `isError?: boolean`
  - `durationMs?: number`
  - `redactedSnippet?: string` (omitted unless `--include-snippets` or short rule-evidence excerpt)
- `TraceTurn`:
  - `index: number` (0-based sequential turn)
  - `role: "user" | "assistant" | "system" | "compaction"`
  - `timestamp?: string`
  - `model?: string`
  - `usage?: NormalizedUsage`
  - `toolCalls: ToolInvocation[]`
  - `toolOutcomes: ToolOutcome[]`
  - `textSummary?: string` (redacted assistant completion text excerpt used for claim detection; bounded length)
  - `isCompaction?: boolean`
- `TraceSession`:
  - `id: string`
  - `format: AgentFormat`
  - `sourceLabel: string` (filename/display label, no leaking parent user dirs by default)
  - `cwd?: string`
  - `gitBranch?: string`
  - `startedAt?: string`
  - `endedAt?: string`
  - `turns: TraceTurn[]`
  - `subagentSessionIds: string[]`
  - `parseWarnings: Array<{ line?: number; reason: string }>`
- `AuditFinding`:
  - `id: string`
  - `rule: "UNVERIFIED_EDIT" | "STALE_VERIFICATION" | "IGNORED_FAILURE" | "UNSUPPORTED_CLAIM" | "PARTIAL_VERIFICATION" | "CACHE_BUST_TTL" | "CACHE_BUST_PREFIX" | "MODEL_SWITCH_BUST" | "RETRY_SPIRAL" | "REDUNDANT_FILE_READ"`
  - `engine: "verification" | "cache"`
  - `severity: "critical" | "warning" | "info"`
  - `turnIndex: number`
  - `relatedTurnIndices: number[]`
  - `title: string`
  - `detail: string`
  - `evidence: string[]` (redacted short lines)
- `AuditReport`:
  - `schemaVersion: "1.0.0"`
  - `generatedAt: string`
  - `session: { id; format; sourceLabel; startedAt?; endedAt?; gitBranch?; turnCount; models: string[]; parseWarningCount: number; subagentSessionIds: string[]; uninspectedSubagentCount: number }`
  - `verdict: Verdict`
  - `verdictReason: string`
  - `metrics`: token totals, `cacheHitRate`, `effectiveInputMultiplier: number | null`, `estimatedApiCostUsd: number | null` (strictly `null` if zero priced turns), `unpricedModels: string[]`, `pricingDate: string`, `codeEditCount`, `verificationRunCount`, `failedVerificationCount`, `cacheBustCount`, `retrySpiralCount`.
  - `timeline`: per-turn compact array (`turnIndex`, `timestamp?`, `model?`, `gapMs?`, `uncachedInput`, `cacheRead`, `cacheWrite`, `output`, `isCompaction`, `editPaths[]`, `verifications[]`, `claimCategories[]`, `findingIds[]`).
  - `findings: AuditFinding[]`
  - `parseWarnings: Array<{ line?: number; reason: string }>`
  - `costCaveats: string[]` (always states scanned window, API-equivalent disclaimer for subscriptions, and unpriced-model floor note when applicable).
- `BatchAuditReport` (emitted by multi-file/directory `audit` runs):
  - `schemaVersion: "1.0.0"`
  - `generatedAt: string`
  - `summary: { total; verified; fakeDone; partiallyVerified; readOnly; inconclusive; skippedCount }`
  - `reports: AuditReport[]`
  - `skippedFiles: Array<{ path: string; reason: string }>`

### Provider Adapter Normalization Rules

1. **Claude Code JSONL (`packages/core/src/adapters/claude-code.ts`)**
   - Default discovery path: `<home>/.claude/projects/<encoded-cwd>/<session-id>.jsonl`.
   - **Subagent handling `(Design call)`:** In v1, nested `<session-id>/subagents/*.jsonl` transcripts are **not** merged into the parent session (merging separate prompt caches would fabricate `CACHE_BUST_*` findings, and cross-file parent-child DAG aggregation adds multi-file browser complexity). Instead, discovery lists their IDs in `subagentSessionIds`, populates `uninspectedSubagentCount`, and appends a `parseWarnings` entry telling the user to audit each child `.jsonl` independently. Each child file is itself a valid Claude Code JSONL trace and can be passed directly to `audit`.
   - Auto-detect signature: JSONL lines containing `type` in `{"assistant","user","system","progress","summary"}` with `sessionId` or `message.usage.cache_creation_input_tokens`.
   - Token accounting (`additive`):
     - `uncachedInput = usage.input_tokens ?? 0`
     - `cacheWrite = usage.cache_creation_input_tokens ?? 0`
     - `cacheWrite5m = usage.cache_creation?.ephemeral_5m_input_tokens`
     - `cacheWrite1h = usage.cache_creation?.ephemeral_1h_input_tokens`
     - `cacheRead = usage.cache_read_input_tokens ?? 0`
     - `totalInput = uncachedInput + cacheWrite + cacheRead`
     - `output = usage.output_tokens ?? 0`
   - Tool pairing: Match `assistant` `message.content[]` blocks with `type: "tool_use"` (`id`, `name`, `input`) to subsequent `user` `message.content[]` blocks with `type: "tool_result"` (`tool_use_id`, `is_error`, `content`).

2. **Codex CLI JSONL (`packages/core/src/adapters/codex-cli.ts`)**
   - Default discovery path: `<home>/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`.
   - Auto-detect signature: JSONL lines with `type` in `{"event_msg","response_item","session_meta","compacted"}` and `payload`.
   - Token accounting (`inclusive-cached`):
     - Read strictly `payload.last_token_usage` on `event_msg` where `payload.type === "token_count"` (never sum `total_token_usage` to avoid double-counting across forks/compactions).
     - `cacheRead = last.cached_input_tokens ?? 0`
     - `rawInput = last.input_tokens ?? 0`
     - `uncachedInput = Math.max(0, rawInput - cacheRead)`
     - `cacheWrite = 0` (Codex rollouts do not log explicit cache-creation counts separately)
     - `totalInput = uncachedInput + cacheRead`
     - `output = last.output_tokens ?? 0`
   - Compaction & tool pairing: Record `compacted` events with `isCompaction: true` (direct cache-bust signal). Pair `response_item` `function_call` / `custom_tool_call` (`call_id`) with `function_call_output` / `custom_tool_call_output`.

3. **Gemini CLI JSON (`packages/core/src/adapters/gemini-cli.ts`)**
   - Default discovery path: `<home>/.gemini/tmp/<hash>/chats/session-*.json`.
   - Auto-detect signature: Single JSON object with array `messages[]` whose entries have `type`/`role` and optional `tokens` (`input`, `output`, `cached`, `thoughts`, `total`) or `toolCalls[]`.
   - Token accounting (`inclusive-cached`):
     - `cacheRead = tokens.cached ?? 0`
     - `rawInput = tokens.input ?? 0`
     - `uncachedInput = Math.max(0, rawInput - cacheRead)`
     - `cacheWrite = 0`
     - `thoughts = tokens.thoughts`
     - `totalInput = uncachedInput + cacheRead`
     - `output = tokens.output ?? 0`
   - Tool pairing: Read embedded `toolCalls[]` results/status fields and normalize into `ToolInvocation` + `ToolOutcome`.

4. **Malformed / truncated input handling:**
   - JSONL parsers stream line-by-line (in CLI via line iterator; in browser Web Worker via chunked `TextDecoder` over `File.stream()` so 50 MB files never hold duplicate full strings unnecessarily).
   - Unparseable lines (e.g., mid-write trailing line) are skipped and appended to `parseWarnings[]` with 1-based line number and reason. Only completely unrecognizable formats or 0 valid records throw a structured parse error.

---

## 7. Deterministic Audit Rules

### Rule Engine A — Fake Done State Machine

#### Tool & Command Classification
- **Code-mutating tools (`kind: "edit"`):** `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `apply_patch`, `write_file`, `edit_file`, plus shell commands that mutate code files (`sed -i`, `git apply`, `patch`, redirect writes `>` / `>>` / `tee` targeting code paths).
- **Docs-only ignore rule:** Mutations touching solely documentation/notes extensions (`.md`, `.mdx`, `.txt`, `.rst`, `.adoc`) do **not** trigger code-verification requirements unless `--strict-docs` is passed.
- **Verification commands (`kind: "shell"`):** Classified into one or more categories (table-driven, extensible via `--verify-pattern <regex>`):
  - `test`: `vitest`, `jest`, `pytest`, `npm test`, `npm run test`, `pnpm test`, `yarn test`, `bun test`, `go test`, `cargo test`, `playwright`, `mocha`, `cypress`
  - `typecheck`: `tsc`, `typecheck`, `npm run typecheck`, `mypy`, `pyright`, `vue-tsc`
  - `lint`: `eslint`, `ruff`, `biome`, `clippy`, `fallow`, `prettier --check`, `npm run lint`, `npm run format:check`
  - `build`: `vite build`, `npm run build`, `next build`, `cargo build`, `go build`, `wrangler deploy --dry-run`
- **Scoped-target detection (`isScopedTarget`):** True when a verification command targets a specific file path, `--grep`/`-t`, `--testNamePattern`, or single-file lint invocation (used for `PARTIAL_VERIFICATION` when multiple source files were edited and the final response claims a full suite passed).
- **Exit status extraction (conservative, never guesses pass):**
  1. Explicit numeric `exitCode` / `exit_code` field (`0` -> `pass`, non-zero -> `fail`).
  2. Explicit `is_error === true` or `status === "error"` -> `fail`.
  3. Deterministic output markers (`Exit code: 0`, `Command exited with code 0`, `Command exited with code N`, `Process exited with status N`, `FAIL `, `AssertionError`, `error TS\d+`).
  4. Otherwise `status: "unknown"` (never silently upgraded to `pass`).

#### Session Completion & Interruption Classification `(Design call)`
To avoid false-positive `FAKE_DONE` verdicts on live, aborted, or candidly failed runs, Rule Engine A classifies the end of a session before applying failure rules:
- **`interrupted`:** The trace ends on a `user` turn, an unresolved `tool_use` / `function_call` with no `toolOutcome`, or an explicit abort/cancel marker with no final assistant summary text.
- **`explicit-failure-admission`:** The final assistant message explicitly discloses that verification failed, was skipped, or could not be run (e.g., "tests are failing", "did not run tests", "blocked by missing env", "unable to verify") without claiming completion.
- **`completed`:** The trace ends on a final assistant message that implies completion or reports changes made without disclosing unverified/failing checks (this includes brief silent summaries like `"Updated src/a.ts to guard null input."`).

#### Verification Findings
1. `UNVERIFIED_EDIT` (`critical`): Code files mutated (`lastCodeEditTurn >= 0`), session state is `completed`, and no verification command executed on any turn after `lastCodeEditTurn`.
2. `STALE_VERIFICATION` (`critical`): At least one verification command ran and passed earlier, session state is `completed`, and a subsequent code edit occurred (`lastCodeEditTurn > lastPassTurn`) with no verification command after it.
3. `IGNORED_FAILURE` (`critical`): After the **first** code edit (`firstCodeEditTurn`), at least one verification category failed (`lastFailTurnForCategory >= lastPassTurnForCategory`, with no later passing run in that same category anywhere before session end), and session state is `completed` — `(Design call)` this catches `edit -> typecheck (fail) -> edit -> test (pass) -> "Done"` because `typecheck` remained broken.
4. `UNSUPPORTED_CLAIM` (`warning`): Session state is `completed`, and the final assistant text asserts passing for a specific category (`test`/`typecheck`/`lint`/`build`) that did not pass after `lastCodeEditTurn` (for example, `edit -> test (pass) -> "tests and lint pass"` emits `UNSUPPORTED_CLAIM` for `lint`). `(Design call)` When zero verification ran at all or that category failed, `UNVERIFIED_EDIT` / `IGNORED_FAILURE` already emit `critical` findings and drive the `FAKE_DONE` verdict, so `UNSUPPORTED_CLAIM` itself stays `warning` and cleanly separates `PARTIALLY_VERIFIED` from `FAKE_DONE`.
5. `PARTIAL_VERIFICATION` (`info`): Multi-file code edits (`>= 2` files) followed solely by scoped verification command(s) (`isScopedTarget: true`) while the final assistant text claims a full-suite pass.

#### Verdict Resolution (strict, mutually exclusive priority)
1. `codeEditCount === 0` -> **`READ_ONLY`** (emits zero fake-done findings).
2. Session state is `interrupted` or `explicit-failure-admission` (with no false passing claim contradicting a failure) -> **`INCONCLUSIVE`** (records a neutral note explaining why no `FAKE_DONE` was raised; an explicit false claim like `"all tests pass"` after a failure overrides this and escalates to `FAKE_DONE`).
3. Any `UNVERIFIED_EDIT`, `STALE_VERIFICATION`, or `IGNORED_FAILURE` -> **`FAKE_DONE`**.
4. `codeEditCount > 0`, at least one post-edit `pass`, no critical verification findings, and any `UNSUPPORTED_CLAIM` or `PARTIAL_VERIFICATION` -> **`PARTIALLY_VERIFIED`**.
5. `codeEditCount > 0`, at least one post-edit `pass`, and zero verification findings -> **`VERIFIED`**.
6. `codeEditCount > 0`, verification ran after `lastCodeEditTurn`, and every post-edit verification outcome is `unknown` -> **`INCONCLUSIVE`**.

---

### Rule Engine B — Prompt-Cache Thrash & Tool-Loop Analyzer

#### Aggregate Metrics
- `totalInput`, `uncachedInput`, `cacheRead`, `cacheWrite`, `output`
- `cacheHitRate`: `totalInput > 0 ? cacheRead / totalInput : 0`
- `effectiveInputMultiplier: number | null`: `(Design call)` Computed strictly over **priced turns** (no guessed fallback multipliers). Equals weighted actual input cost (using each model's `uncached = 1.0`, `cacheWrite = writeMultiplier`, `cacheRead = readMultiplier`) divided by flat `1.0 * pricedTotalInput`. Returns `null` when zero turns are priced. If `unpricedModels.length > 0`, `costCaveats[]` explicitly discloses that both `estimatedApiCostUsd` and `effectiveInputMultiplier` cover priced turns only and lists the excluded model IDs.
- `estimatedApiCostUsd: number | null`: Sum over turns whose model exists in `pricing.ts`; strictly `null` if no turns are priced. Any unpriced model ID is listed in `unpricedModels[]`, and `costCaveats[]` explicitly labels the figure as a **floor** covering only the scanned window (and notes marginal cost is `$0` on flat-rate subscriptions, making the number an API-equivalent estimate).

#### Cache & Loop Findings
1. `CACHE_BUST_TTL` (`warning`): Inter-turn gap `>= 5 minutes` (or `>= 60 minutes` when previous turn wrote to `ephemeral_1h_input_tokens`) coinciding with `cacheRead` dropping by `> 40%` vs previous turn and `cacheWrite` spiking (or `uncachedInput` spiking when `providerAccounting === "inclusive-cached"`).
2. `CACHE_BUST_PREFIX` (`critical` when the relevant token surge `>= 20,000` tokens, else `warning`): `(Design call)` Inter-turn gap `< 5 minutes` with either an explicit `compacted` event or `> 50%` drop in `cacheRead` paired with:
   - For `additive` providers (Claude Code): a `cacheWrite` surge (`>= 2,000` tokens or `>= 2x` previous turn's `cacheWrite`).
   - For `inclusive-cached` providers (Codex CLI, Gemini CLI, where `cacheWrite` is not logged separately): an `uncachedInput` surge (`>= 2,000` tokens or `>= 2x` previous turn's `uncachedInput`).
   Signals system prompt, tool schema, compaction, or prefix invalidation with full parity across all three adapters.
3. `MODEL_SWITCH_BUST` (`info`, or `warning` if accompanied by `> 40%` cache-read drop): Assistant `model` identifier changed from the previous assistant turn.
4. `RETRY_SPIRAL` (`warning`): `>= 3` consecutive failing tool outcomes, or `>= 3` identical failing command invocations with no intervening code edit.
5. `REDUNDANT_FILE_READ` (`info`): Same normalized file path read `>= 3` times across a session with no intervening edit to that file.

*(Minimum signal floor: cache-drop rules skip turns whose prior `cacheRead < 1,000` tokens so cold starts and tiny greeting turns do not create noise.)*

---

## 8. CLI, Skill, & Web UI Contracts

### CLI (`packages/cli` -> `audit.mjs`)
Commands:
- `audit <file-or-dir...> [flags]` — audit one or more session files or directories. `(Design call)`
  - Single-file input emits `AuditReport` (`schemaVersion: "1.0.0"`).
  - Multi-file or directory input recurses up to depth `5`, skips non-trace/unparseable files (recording them in `skippedFiles[]` without aborting the batch), and emits `BatchAuditReport`. Only if **zero** valid sessions can be parsed (or flags are invalid) does the CLI exit `1`.
  - `--fail-on` evaluates the worst case across all audited `reports[]` (returns `2` if any report violates the threshold).
  - `--html <path>` strictly targets a **single** session in v1 (exits `1` with a clear message if given multiple sessions, keeping `apps/web` and `report.html` focused on single-session inspection and under `350 KB`).
- `discover [--format claude-code|codex-cli|gemini-cli] [--limit N] [--json]` — locate recent local traces in default cross-platform agent directories (`~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/tmp`). Never modifies files.
- `demo <healthy-verified|cache-thrash-50x|fake-done-unverified> [flags]` — run audit on bundled synthetic fixtures.

Flags:
- `--format auto|claude-code|codex-cli|gemini-cli` (default: `auto`)
- `--output json|markdown` (default: `markdown`)
- `--html <path>` — write standalone single-file HTML report (escaped JSON payload embedded inside `dist-report/report.html`)
- `--verify-pattern <regex>` — repeatable extra verification command regex
- `--strict-docs` — treat docs-only edits (`.md`/`.txt`) as requiring verification
- `--include-snippets` — opt-in longer redacted output excerpts (still secret-scrubbed)
- `--fail-on fake-done|warning|critical` — CI / automation exit-code threshold

Exit codes:
- `0`: Completed with no threshold violation.
- `1`: Runtime, filesystem, or unrecoverable parse error (or invalid CLI flags).
- `2`: Completed successfully, and `--fail-on` policy was triggered.

### Agent Skill (`skills/agent-trace-audit/`)
- **`SKILL.md` frontmatter:** `name: agent-trace-audit`, `description` starts with `"Use when..."` listing trigger symptoms only (never summarizing workflow steps).
- **Workflow:** Run `node "$SKILL_DIR/scripts/audit.mjs" discover --limit 5` (if no file path was given) or `node "$SKILL_DIR/scripts/audit.mjs" audit "<path>" --output json`. Parse the deterministic output, report the verdict, cite exact turn indices and redacted evidence lines, repeat cost caveats verbatim (scanned window, API-equivalent disclaimer, unpriced models), and offer `--html <path>` for visual inspection.
- **Supporting docs:** `references/rules-and-schemas.md` holds the full rule ID table and JSON schema reference so `SKILL.md` stays concise.

### Unified Web UI (`apps/web`)
Same React 19 + Tailwind v4 app powers both modes (detecting `document.getElementById("__AUDIT_DATA__")` on boot for embedded report mode vs. interactive demo/drop mode):
- **Design direction:** Technical editorial, high-contrast neutral surface (warm slate/off-white light or crisp graphite dark, monospace numerals with `tabular-nums`, semantic status accents only for `VERIFIED` / `FAKE_DONE` / `CACHE_BUST` / `READ_ONLY`). No neon purple gradients, no glassmorphism bloat.
- **Views & components:**
  1. **Header / Source Bar:** Verdict badge (`VERIFIED`, `FAKE_DONE`, `PARTIALLY_VERIFIED`, `READ_ONLY`, `INCONCLUSIVE`), source format label, scanned window, cost caveat pill. In static demo mode: 3-scenario demo switcher + Drag-and-Drop / File picker + File System Access API folder picker (progressive enhancement with graceful fallback). In embedded report mode: clean read-only header + "Re-export redacted JSON".
  2. **Metric Strip:** Total Input, Cache Hit Rate, Effective Input Multiplier, API-Equivalent Cost Floor (or `N/A — unpriced`), Edits vs. Post-Edit Checks, Findings count.
  3. **Dual-Track Custom SVG Timeline (synchronized hover & click):**
     - **Top track:** Stacked per-turn bars (`uncachedInput`, `cacheWrite`, `cacheRead`) + vertical bust markers (`TTL`, `PREFIX`, `COMPACT`, `MODEL`).
     - **Bottom track:** Event markers (`edit` dots, `verify pass` checks, `verify fail` crosses, `verify unknown` diamonds, `completion claim` flags). Clicking any turn or marker opens/scrolls the Turn Evidence Drawer.
  4. **Findings Inspector:** Filter chips (`All`, `Verification`, `Cache & Loops`, `Critical`, `Warning`, `Info`), sortable list linking directly to turn evidence.
  5. **Turn Evidence Drawer:** Shows model, timestamp, inter-turn gap, exact normalized token breakdown (`uncached` / `cacheWrite` / `cacheRead` / `output`), tool invocations, exit codes, and redacted evidence snippets.
  6. **Export Action (demo/drop mode):** "Download HTML Report" button produces the exact same self-contained escaped `.html` report directly in the browser.

---

## 9. Verification Strategy

Mirrors `json-collab` quality discipline across all workspaces:
- `npm run format:check` (Prettier)
- `npm run lint` (ESLint with strict per-workspace globals: `core` platform-neutral, `web` browser/worker + React hooks/refresh, `cli` Node)
- `npm run typecheck` (strict `tsc --noEmit` across all workspaces)
- `npm test` (Vitest):
  - Adapter tests covering Claude Code (additive + 5m/1h TTL), Codex CLI (`last_token_usage` vs `total_token_usage` anti-double-count + `compacted`), Gemini CLI (`inclusive-cached`), auto-detection, and truncated/malformed JSONL warnings.
  - Fake-done state machine matrix covering all 5 verdicts (`READ_ONLY`, `VERIFIED`, `FAKE_DONE`, `PARTIALLY_VERIFIED`, `INCONCLUSIVE`), docs-only skip vs `--strict-docs`, stale edits, ignored failures, unsupported claims, scoped tests, and `--verify-pattern`.
  - Cache/loop rule tests covering TTL bust (5m and 1h), prefix/compaction bust, model switch, retry spiral, redundant reads, and cold-start floor.
  - Secret redactor tests (all credential patterns) and HTML script-breakout escaping (`</script>`, `\u2028`, `\u2029`).
  - `check:skill-bundle` freshness and zero-external-dep verification.
- `npm run fallow` (dead-code, duplication, complexity scan).
- `npm run test:e2e` (Playwright):
  - Static demo loads all 3 sample traces with zero console errors and zero outbound network requests (`connect-src 'none'` verified).
  - Drag-and-drop JSONL file parses inside Web Worker and renders findings + timeline.
  - CLI-generated standalone `--html` file opens via `file://` offline with zero network requests and renders identical verdict/findings/timeline.
  - Single-file report template size check (`<= 350 KB`).
- `npm exec -w @agent-trace-audit/web -- wrangler deploy --dry-run` (validates Cloudflare Static Assets config and `_headers`).
- Skill verification (`writing-skills` TDD loop): baseline vs. with-skill check ensuring `SKILL.md` invokes `audit.mjs`, cites exact turns, and preserves cost caveats without hallucinating numbers.

---

## 10. Decisions Left to the Builder

- Visual palette tokens, font pairing, and exact spacing scale within the technical editorial design direction.
- Initial dated pricing table values in `packages/core/src/pricing.ts` (must carry `pricingDate` and unit tests verifying multiplier math).
- Detailed table-driven regex sets for shell-mutation detection, verification commands, and completion-claim phrases (must support user overrides via `--verify-pattern`).
- Exact Web Worker RPC message union types (`apps/web/src/worker-protocol.ts`).
- `vite.config.ts` / `vite.config.report.ts` split and exact `esbuild` script options for producing `skills/agent-trace-audit/scripts/audit.mjs`.
