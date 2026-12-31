import { readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AgentFormat } from "@agent-trace-audit/core";

export interface DiscoveredTrace {
  path: string;
  format: AgentFormat;
  modifiedAt: string;
  sizeBytes: number;
  subagentPaths?: string[];
}

export interface DiscoverOptions {
  homeDir?: string;
  format?: AgentFormat;
  limit?: number;
}

interface InternalDiscoveredTrace extends DiscoveredTrace {
  mtimeMs: number;
}

const CODEX_MAX_DEPTH = 5;

export function resolveHomeDir(homeDir?: string): string {
  if (homeDir && homeDir.trim().length > 0) {
    return homeDir;
  }
  const envHome = process.env["USERPROFILE"] || process.env["HOME"];
  if (envHome && envHome.trim().length > 0) {
    return envHome;
  }
  return os.homedir();
}

export async function findClaudeSubagents(sessionFilePath: string): Promise<string[]> {
  const ext = path.extname(sessionFilePath);
  if (ext.toLowerCase() !== ".jsonl") {
    return [];
  }
  const sessionId = path.basename(sessionFilePath, ext);
  const subagentsDir = path.join(path.dirname(sessionFilePath), sessionId, "subagents");

  try {
    const entries = await readdir(subagentsDir, { withFileTypes: true });
    const subagentPaths: string[] = [];
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".jsonl")) {
        subagentPaths.push(path.join(subagentsDir, entry.name));
      }
    }
    subagentPaths.sort();
    return subagentPaths;
  } catch {
    return [];
  }
}

async function discoverClaudeTraces(homeDir: string): Promise<InternalDiscoveredTrace[]> {
  const projectsRoot = path.join(homeDir, ".claude", "projects");
  const results: InternalDiscoveredTrace[] = [];

  let projectDirs;
  try {
    projectDirs = await readdir(projectsRoot, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const projectEntry of projectDirs) {
    if (!projectEntry.isDirectory()) {
      continue;
    }
    const projectDir = path.join(projectsRoot, projectEntry.name);
    let sessionEntries;
    try {
      sessionEntries = await readdir(projectDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of sessionEntries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".jsonl")) {
        continue;
      }
      const filePath = path.join(projectDir, entry.name);
      try {
        const info = await stat(filePath);
        const subagentPaths = await findClaudeSubagents(filePath);
        results.push({
          path: filePath,
          format: "claude-code",
          modifiedAt: info.mtime.toISOString(),
          sizeBytes: info.size,
          mtimeMs: info.mtimeMs,
          ...(subagentPaths.length > 0 ? { subagentPaths } : {}),
        });
      } catch {
        // Ignore files that disappear or cannot be stat'd
      }
    }
  }

  return results;
}

async function walkCodexDir(
  dir: string,
  depth: number,
  results: InternalDiscoveredTrace[],
): Promise<void> {
  if (depth > CODEX_MAX_DEPTH) {
    return;
  }
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (depth < CODEX_MAX_DEPTH) {
        await walkCodexDir(fullPath, depth + 1, results);
      }
      continue;
    }
    if (
      entry.isFile() &&
      entry.name.toLowerCase().startsWith("rollout-") &&
      entry.name.toLowerCase().endsWith(".jsonl")
    ) {
      try {
        const info = await stat(fullPath);
        results.push({
          path: fullPath,
          format: "codex-cli",
          modifiedAt: info.mtime.toISOString(),
          sizeBytes: info.size,
          mtimeMs: info.mtimeMs,
        });
      } catch {
        // Ignore unreadable entries
      }
    }
  }
}

async function discoverCodexTraces(homeDir: string): Promise<InternalDiscoveredTrace[]> {
  const sessionsRoot = path.join(homeDir, ".codex", "sessions");
  const results: InternalDiscoveredTrace[] = [];
  await walkCodexDir(sessionsRoot, 0, results);
  return results;
}

async function discoverGeminiTraces(homeDir: string): Promise<InternalDiscoveredTrace[]> {
  const tmpRoot = path.join(homeDir, ".gemini", "tmp");
  const results: InternalDiscoveredTrace[] = [];

  let hashDirs;
  try {
    hashDirs = await readdir(tmpRoot, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const hashEntry of hashDirs) {
    if (!hashEntry.isDirectory()) {
      continue;
    }
    const chatsDir = path.join(tmpRoot, hashEntry.name, "chats");
    let chatEntries;
    try {
      chatEntries = await readdir(chatsDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of chatEntries) {
      if (
        !entry.isFile() ||
        !entry.name.toLowerCase().startsWith("session-") ||
        !entry.name.toLowerCase().endsWith(".json")
      ) {
        continue;
      }
      const filePath = path.join(chatsDir, entry.name);
      try {
        const info = await stat(filePath);
        results.push({
          path: filePath,
          format: "gemini-cli",
          modifiedAt: info.mtime.toISOString(),
          sizeBytes: info.size,
          mtimeMs: info.mtimeMs,
        });
      } catch {
        // Ignore unreadable entries
      }
    }
  }

  return results;
}

export async function discoverTraces(options?: DiscoverOptions): Promise<DiscoveredTrace[]> {
  const homeDir = resolveHomeDir(options?.homeDir);
  const format = options?.format;

  const buckets: Array<Promise<InternalDiscoveredTrace[]>> = [];
  if (!format || format === "claude-code") {
    buckets.push(discoverClaudeTraces(homeDir));
  }
  if (!format || format === "codex-cli") {
    buckets.push(discoverCodexTraces(homeDir));
  }
  if (!format || format === "gemini-cli") {
    buckets.push(discoverGeminiTraces(homeDir));
  }

  const all = (await Promise.all(buckets)).flat();
  all.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) {
      return b.mtimeMs - a.mtimeMs;
    }
    return a.path.localeCompare(b.path);
  });

  const sliced =
    options?.limit !== undefined && options.limit >= 0 ? all.slice(0, options.limit) : all;

  return sliced.map((entry) => ({
    path: entry.path,
    format: entry.format,
    modifiedAt: entry.modifiedAt,
    sizeBytes: entry.sizeBytes,
    ...(entry.subagentPaths ? { subagentPaths: entry.subagentPaths } : {}),
  }));
}
