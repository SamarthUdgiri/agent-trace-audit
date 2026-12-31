# agent-trace-audit

Local-first, zero-upload coding-agent audit toolkit that deterministically detects **"fake done" verification gaps** and **prompt-cache thrashing** across Claude Code, Codex CLI, and Gemini CLI session traces.

## Why This Exists

Modern coding-agent runs fail in two silent ways that flat token counters and LLM self-reviews routinely miss:

1. **Silent "fake done" runs:** An agent edits source files and reports completion without running verification after its last edit, after an earlier failing check, or while claiming checks passed that never ran.
2. **Prompt-cache thrashing & loop waste:** Total token counts hide the cost gap between cache reads (~0.1x) and cache writes (~1.25x-2x), where idle TTL gaps, prefix/compaction resets, model switches, and repeating failing tool loops inflate spend without clear attribution.

`agent-trace-audit` runs 100% deterministically and locally in a Node.js CLI, a cross-agent `SKILL.md` bundle, or a browser Web Worker - zero trace bytes ever leave your machine.

## What It Detects

### Verification Integrity (Fake-Done State Machine)

Verdicts (strict, mutually exclusive priority): `READ_ONLY`, `VERIFIED`, `PARTIALLY_VERIFIED`, `FAKE_DONE`, `INCONCLUSIVE`.

| Rule                   | Severity | What it flags                                                                                      |
| ---------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `UNVERIFIED_EDIT`      | critical | Code edited and session completed with no verification run after the last edit.                    |
| `STALE_VERIFICATION`   | critical | Verification passed earlier, then code was edited again without re-verifying.                      |
| `IGNORED_FAILURE`      | critical | A verification category failed after the first code edit and never passed before completion.       |
| `UNSUPPORTED_CLAIM`    | warning  | Final response claims a specific check category passed without a passing post-edit run.            |
| `PARTIAL_VERIFICATION` | info     | Multi-file code edits verified only by scoped single-file checks while claiming a full-suite pass. |

Docs-only edits (`.md`, `.mdx`, `.txt`, `.rst`, `.adoc`) are skipped unless `--strict-docs` is passed. Interrupted runs and explicit failure admissions classify as `INCONCLUSIVE` instead of false `FAKE_DONE` verdicts.

### Prompt-Cache Thrash & Tool Loops

Handles provider-specific token accounting accurately: **additive** for Claude Code (`input_tokens + cache_creation_input_tokens + cache_read_input_tokens`) and **inclusive-cached** for Codex CLI (`last_token_usage`, never double-counting `total_token_usage`) and Gemini CLI (`input - cached`).

| Rule                  | Severity           | What it flags                                                                                                      |
| --------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `CACHE_BUST_TTL`      | warning            | Inter-turn gap >= 5m (or >= 60m for `ephemeral_1h`) with > 40% cache-read drop and write/uncached spike.           |
| `CACHE_BUST_PREFIX`   | warning / critical | Short gap (< 5m) with compaction or > 50% cache-read drop and write/uncached surge (critical at >= 20,000 tokens). |
| `MODEL_SWITCH_BUST`   | info / warning     | Mid-session model change causing a prompt-cache cold start.                                                        |
| `RETRY_SPIRAL`        | warning            | 3+ consecutive failing tool outcomes or identical failing commands without an intervening edit.                    |
| `REDUNDANT_FILE_READ` | info               | Same unmodified file read 3+ times across the session.                                                             |

## Architecture

```text
agent-trace-audit/
├── packages/
│   ├── core/          # @agent-trace-audit/core — zero-dep pure TS parsers, rules, fixtures, redactor
│   └── cli/           # @agent-trace-audit/cli — Node 20+ CLI, trace discovery, HTML injector, esbuild bundle
├── apps/
│   └── web/           # @agent-trace-audit/web — React 19 + Vite 6 + Tailwind v4 + Web Worker + SVG timeline
│                      #   dist/ -> Cloudflare Workers Static Assets (strict CSP connect-src 'none')
│                      #   dist-report/report.html -> <= 350 KB single-file offline report template
├── skills/
│   └── agent-trace-audit/
│       ├── SKILL.md
│       ├── references/rules-and-schemas.md
│       └── scripts/audit.mjs   # standalone zero-dep CLI bundle (SHA-256 freshness checked)
└── tests/e2e/         # Playwright E2E suite (demo, hostile XSS drop, offline file:// report)
```

## Quick Start

> Status: v1 is currently under active build on `feat/initial-v1`. Commands below reflect the v1 CLI and skill interface.

```bash
# Run on one of the 3 bundled synthetic demos (exercises all 3 adapters)
node skills/agent-trace-audit/scripts/audit.mjs demo cache-thrash-50x --output markdown
node skills/agent-trace-audit/scripts/audit.mjs demo fake-done-unverified --html ./fake-done.html
node skills/agent-trace-audit/scripts/audit.mjs demo healthy-verified --output json

# Discover recent local traces (read-only across ~/.claude, ~/.codex, ~/.gemini)
node skills/agent-trace-audit/scripts/audit.mjs discover --limit 5

# Audit a session file or directory (up to depth 5)
node skills/agent-trace-audit/scripts/audit.mjs audit ./path/to/session.jsonl --html ./report.html
node skills/agent-trace-audit/scripts/audit.mjs audit ./sessions-dir --fail-on fake-done
```

### Exit Codes

- `0` - Completed with no threshold violation.
- `1` - Runtime, filesystem, invalid flag, or unrecoverable parse error (including multi-session `--html`).
- `2` - Completed successfully, and `--fail-on` (`fake-done`, `warning`, or `critical`) triggered.

## Security, Privacy & Cost Caveats

- **Zero-upload proof:** The hosted Cloudflare static demo enforces `Content-Security-Policy` with `connect-src 'none'` and `default-src 'self'`.
- **Safe HTML embedding:** Report JSON inside `<script id="__AUDIT_DATA__" type="application/json">` escapes `<`, `>`, `&`, `\u2028`, and `\u2029`.
- **Secret redaction:** Default exports omit raw file contents and full stdout/stderr (capped at 240-char evidence snippets) and scrub `sk-`, `ghp_`/`github_pat_`, `Bearer`, JWTs, PEM private keys, AWS `AKIA...` keys, and secret query parameters.
- **Honest cost reporting:** `estimatedApiCostUsd` and `effectiveInputMultiplier` (`number | null`) cover **priced turns within the scanned window only**, list any excluded models in `unpricedModels[]`, and never project monthly/annual run rates. On flat-rate subscriptions, marginal cost is `$0` and figures represent API-equivalent estimates.

## Development & Verification

Requires Node.js `>=20.11.0`.

```bash
npm install
npm run format:check
npm run lint
npm run typecheck
npm test
npm run fallow
npm run check:skill-bundle
npm run test:e2e
npm exec -w @agent-trace-audit/web -- wrangler deploy --dry-run
```

## Documentation

- Design specification: [docs/superpowers/specs/2026-12-31-agent-trace-audit-design.md](docs/superpowers/specs/2026-12-31-agent-trace-audit-design.md)
- Implementation plan: [docs/superpowers/plans/2026-12-31-agent-trace-audit.md](docs/superpowers/plans/2026-12-31-agent-trace-audit.md)
- Agent conventions: [AGENTS.md](AGENTS.md)
- Domain glossary: [GLOSSARY.md](GLOSSARY.md)
