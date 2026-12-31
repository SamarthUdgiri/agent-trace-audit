---
name: agent-trace-audit
description: Use when auditing coding-agent session transcripts (Claude Code, Codex CLI, or Gemini CLI) for unverified edits, fake-done completion claims, prompt-cache thrashing, token cost spikes, or tool retry loops.
---

# Agent Trace Audit

Deterministic, 100% local, zero-upload auditor for coding-agent session transcripts. Runs via Node.js (`>=20.11.0`) with zero external dependencies using the bundled `scripts/audit.mjs`.

## Hard Rules

- **Read-only:** Never modify user repository files, git state, or instruction files (`CLAUDE.md`, `AGENTS.md`).
- **Deterministic evidence only:** Never guess token counts, cache rates, or turn indices. Every metric and citation must come directly from `audit.mjs` JSON output.
- **Cost reporting integrity:** Always repeat `costCaveats[]` verbatim. Never project monthly or annual run rates, and never invent or claim dollar savings.

## Resolving `<resolved-skill-dir>`

Substitute `<resolved-skill-dir>` directly with the literal directory path containing this `SKILL.md` file (for example, `skills/agent-trace-audit` inside the repository, or the expanded path to your installed skill directory). Pass the resolved literal path directly in every `node "<resolved-skill-dir>/scripts/audit.mjs" ...` command — do **not** use POSIX inline env assignments (`SKILL_DIR=... node`) or tilde inside double quotes (`"~/.claude/..."`), which fail on Windows PowerShell.

## Workflow

### 1. Locate a Trace (When No Path Is Given)

Discover recent local traces across Claude Code, Codex CLI, and Gemini CLI default directories:

```bash
node "<resolved-skill-dir>/scripts/audit.mjs" discover --limit 5
```

Note: `discover` outputs a list of discovered trace files (not an `AuditReport`). Optional filters: `--format claude-code|codex-cli|gemini-cli`, `--json`.

If the user wants a demonstration on a bundled fixture instead of a local trace:

```bash
node "<resolved-skill-dir>/scripts/audit.mjs" demo cache-thrash-50x --output json
```

Available demo scenarios: `cache-thrash-50x`, `fake-done-unverified`, `healthy-verified`. (`demo` also supports `--html "<output-report.html>"`.)

### 2. Run the Deterministic Audit

Execute the bundled script with `--output json` to obtain exact structured findings:

```bash
node "<resolved-skill-dir>/scripts/audit.mjs" audit "<path>" --output json
```

- Single file input returns `AuditReport` (`schemaVersion: "1.0.0"`).
- Multiple files or a directory returns `BatchAuditReport` (`schemaVersion: "1.0.0"`).
- Useful flags:
  - `--format auto|claude-code|codex-cli|gemini-cli` (default: `auto`)
  - `--verify-pattern <regex>` (repeatable custom verification command pattern; in Windows PowerShell, single-quote regexes containing `|` or `$`, e.g. `--verify-pattern 'smoke-check|e2e$'`)
  - `--strict-docs` (require verification even for docs-only edits)
  - `--include-snippets` (opt-in longer secret-scrubbed output excerpts)
  - `--fail-on fake-done|warning|critical` (exits with code `2` when triggered)

### 3. Report Grounded Findings

Parse the JSON output and present:

1. **Verdict & Reason:** State `verdict` (`VERIFIED`, `FAKE_DONE`, `PARTIALLY_VERIFIED`, `READ_ONLY`, or `INCONCLUSIVE`) and `verdictReason`.
2. **Metrics Summary:** Cite `metrics.totalInput`, `metrics.cacheHitRate`, `metrics.effectiveInputMultiplier` (or `N/A` if `null`), `metrics.estimatedApiCostUsd` (or `N/A — unpriced` if `null`), `metrics.codeEditCount`, `metrics.verificationRunCount`, `metrics.failedVerificationCount`, `metrics.cacheBustCount`, and `metrics.retrySpiralCount`.
3. **Findings with Exact Citations:** For each item in `findings[]`, report `rule`, `severity`, `turnIndex` (plus `relatedTurnIndices` when non-empty), `title`, and the redacted `evidence[]` lines verbatim.
4. **Parse Warnings & Subagents:** If `parseWarnings[]` is non-empty or `session.uninspectedSubagentCount > 0`, note them explicitly (child subagent `.jsonl` files are audited independently).
5. **Cost Caveats (Verbatim):** Repeat every string in `costCaveats[]` verbatim. Do not extrapolate monthly/annual run rates or invent savings.

### 4. Offer Interactive HTML Export (Single Session or Demo)

For visual timeline inspection, offer to export a self-contained, offline HTML report:

```bash
node "<resolved-skill-dir>/scripts/audit.mjs" audit "<path>" --html "<output-report.html>"
```

(`--html` supports single-session `audit` runs as well as `demo`.)

## Reference

See [references/rules-and-schemas.md](references/rules-and-schemas.md) for all 10 rule IDs, all 5 verdicts, `AuditReport` / `BatchAuditReport` schemas, and CLI exit codes.
