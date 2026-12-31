import type { AgentFormat, AuditSeverity, Verdict } from "@agent-trace-audit/core";

export function formatTokens(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2)}M`;
  }
  if (n >= 10_000) {
    return `${(n / 1_000).toFixed(1)}k`;
  }
  return n.toLocaleString("en-US");
}

export function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatUsd(amount: number | null): string {
  if (amount === null) {
    return "N/A - unpriced";
  }
  if (amount < 0.01 && amount > 0) {
    return `$${amount.toFixed(4)}`;
  }
  return `$${amount.toFixed(2)}`;
}

export function formatMultiplier(multiplier: number | null): string {
  if (multiplier === null) {
    return "N/A - unpriced";
  }
  return `${multiplier.toFixed(2)}x`;
}

export function formatDurationMs(ms?: number): string {
  if (ms === undefined || ms < 0) {
    return "—";
  }
  if (ms < 1_000) {
    return `${Math.round(ms)}ms`;
  }
  const totalSec = Math.round(ms / 1_000);
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) {
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

export function formatTimestampShort(iso?: string): string {
  if (!iso) {
    return "—";
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
}

export function formatTimeOnly(iso?: string): string {
  if (!iso) {
    return "—";
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
  return d.toISOString().slice(11, 19);
}

export function formatAgentName(format: AgentFormat): string {
  switch (format) {
    case "claude-code":
      return "Claude Code JSONL";
    case "codex-cli":
      return "Codex CLI JSONL";
    case "gemini-cli":
      return "Gemini CLI JSON";
  }
}

export function verdictStyles(verdict: Verdict): {
  badge: string;
  dot: string;
  border: string;
} {
  switch (verdict) {
    case "VERIFIED":
      return {
        badge: "bg-emerald-50 text-emerald-800 border-emerald-200",
        dot: "bg-emerald-600",
        border: "border-l-emerald-600",
      };
    case "FAKE_DONE":
      return {
        badge: "bg-rose-50 text-rose-800 border-rose-200",
        dot: "bg-rose-600",
        border: "border-l-rose-600",
      };
    case "PARTIALLY_VERIFIED":
      return {
        badge: "bg-amber-50 text-amber-800 border-amber-200",
        dot: "bg-amber-600",
        border: "border-l-amber-600",
      };
    case "READ_ONLY":
      return {
        badge: "bg-slate-100 text-slate-700 border-slate-300",
        dot: "bg-slate-500",
        border: "border-l-slate-500",
      };
    case "INCONCLUSIVE":
      return {
        badge: "bg-sky-50 text-sky-800 border-sky-200",
        dot: "bg-sky-600",
        border: "border-l-sky-600",
      };
  }
}

export function severityStyles(severity: AuditSeverity): string {
  switch (severity) {
    case "critical":
      return "bg-rose-50 text-rose-700 border-rose-200";
    case "warning":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "info":
      return "bg-sky-50 text-sky-700 border-sky-200";
  }
}
