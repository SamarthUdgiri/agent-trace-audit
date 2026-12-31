# AGENTS.md — `agent-trace-audit`

Local-first deterministic auditor for coding-agent session traces (Claude Code JSONL, Codex CLI JSONL, Gemini CLI JSON).

## Workspace Layout

- `packages/core` (`@agent-trace-audit/core`): Pure TypeScript (zero runtime deps, zero Node/DOM globals). Schema, secret redactor, pricing table, adapters, and deterministic audit engines.
- `packages/cli` (`@agent-trace-audit/cli`): Node `>=20.11.0` CLI, trace discovery, and standalone single-file HTML report injector.
- `apps/web` (`@agent-trace-audit/web`): React 19 + Vite 6 + Tailwind v4 UI powering both Cloudflare Static Assets demo and single-file `--html` reports.
- `skills/agent-trace-audit`: Cross-agent skill bundle (`SKILL.md` + zero-dep `scripts/audit.mjs`).

## Canonical Commands

- `npm test` — Run Vitest unit tests across workspaces.
- `npm run typecheck` — Run strict `tsc --noEmit` across workspaces.
- `npm run lint` — Run ESLint with per-workspace global isolation.
- `npm run format:check` — Verify Prettier formatting (`semi: true`, `singleQuote: false`, `trailingComma: "all"`, `printWidth: 100`).
- `npm run build` — Build workspaces in dependency order.

## Non-Negotiable Invariants

- Keep `packages/core` strictly platform-neutral (`globals.es2022` only; no `fs`, `path`, `os`, `process`, `window`, or `document`).
- Keep linting, formatting, and test tooling in root `package.json` `devDependencies`.
- Run secret redaction (`redactSecrets`) and path sanitization (`sanitizePath`) before exporting or truncating any trace evidence.
- Never double-count cached tokens across additive (Claude) vs. inclusive-cached (Codex, Gemini) providers.
- Never push directly to `main`; use feature branches (enforced by `.husky/pre-push`).
