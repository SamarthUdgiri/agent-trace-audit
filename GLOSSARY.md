# GLOSSARY.md — `agent-trace-audit`

- **TraceSession**: Canonical, provider-normalized representation of a single coding-agent session (`turns`, `subagentSessionIds`, `parseWarnings`).
- **Additive Accounting (`additive`)**: Provider token schema (Claude Code) where `input_tokens`, `cache_creation_input_tokens`, and `cache_read_input_tokens` are disjoint and sum to `totalInput`.
- **Inclusive-Cached Accounting (`inclusive-cached`)**: Provider token schema (Codex CLI, Gemini CLI) where `input_tokens` already includes cached prompt tokens (`uncachedInput = max(0, rawInput - cacheRead)`).
- **Verdict**: Mutually exclusive deterministic session outcome from Rule Engine A:
  - `VERIFIED`: Code edits followed by passing verification with zero verification findings.
  - `FAKE_DONE`: Completed session with `UNVERIFIED_EDIT`, `STALE_VERIFICATION`, or `IGNORED_FAILURE`.
  - `PARTIALLY_VERIFIED`: Post-edit pass exists, no critical findings, but `UNSUPPORTED_CLAIM` or `PARTIAL_VERIFICATION` fired.
  - `READ_ONLY`: Zero code-mutating edits (including docs-only edits unless `--strict-docs`).
  - `INCONCLUSIVE`: Interrupted session, explicit failure admission without false pass claim, or only `unknown` post-edit verification outcomes.
- **Effective Input Multiplier**: Weighted actual input rate across priced turns (`(uncached * 1.0 + cacheWrite * writeMult + cacheRead * readMult) / totalPricedInput`). `null` when zero turns match `MODEL_PRICING`.
- **API-Equivalent Cost Floor**: `estimatedApiCostUsd` computed strictly over priced turns in the scanned window (`null` when zero turns are priced); marginal spend is `$0` on flat-rate subscriptions.
- **Cache Bust**: Sharp prompt-cache read drop caused by idle TTL expiry (`CACHE_BUST_TTL`), prefix/compaction invalidation (`CACHE_BUST_PREFIX`), or mid-session model change (`MODEL_SWITCH_BUST`).
- **Retry Spiral (`RETRY_SPIRAL`)**: `>= 3` consecutive failing tool outcomes or `>= 3` identical failing commands with no intervening code edit.
