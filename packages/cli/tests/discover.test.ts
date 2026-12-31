import { mkdtemp, mkdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { discoverTraces, findClaudeSubagents } from "../src/discover.js";

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ata-discover-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("discoverTraces", () => {
  test("discovers Claude Code, Codex CLI, and Gemini CLI traces across temp homeDir, sorts newest-first, respects limit, and detects nested Claude subagents", async () => {
    const homeDir = await makeTempHome();

    // 1. Claude Code session + nested subagents
    const claudeProjectDir = path.join(homeDir, ".claude", "projects", "-workspace-demo");
    const claudeSessionFile = path.join(claudeProjectDir, "sess-123.jsonl");
    const claudeSubagentsDir = path.join(claudeProjectDir, "sess-123", "subagents");
    await mkdir(claudeSubagentsDir, { recursive: true });
    await writeFile(claudeSessionFile, '{"type":"user","sessionId":"sess-123"}\n', "utf8");
    const sub1 = path.join(claudeSubagentsDir, "agent-a.jsonl");
    const sub2 = path.join(claudeSubagentsDir, "agent-b.jsonl");
    await writeFile(sub1, '{"type":"user","sessionId":"agent-a"}\n', "utf8");
    await writeFile(sub2, '{"type":"user","sessionId":"agent-b"}\n', "utf8");

    // 2. Codex CLI rollout
    const codexDir = path.join(homeDir, ".codex", "sessions", "2026", "12", "31");
    await mkdir(codexDir, { recursive: true });
    const codexFile = path.join(codexDir, "rollout-2026-12-31.jsonl");
    await writeFile(codexFile, '{"type":"session_meta","payload":{"id":"codex-1"}}\n', "utf8");

    // 3. Gemini CLI chat session
    const geminiDir = path.join(homeDir, ".gemini", "tmp", "abc123hash", "chats");
    await mkdir(geminiDir, { recursive: true });
    const geminiFile = path.join(geminiDir, "session-2026-12-31.json");
    await writeFile(geminiFile, '{"sessionId":"gem-1","messages":[]}', "utf8");

    // Set deterministic mtimes: gemini newest (3000), codex middle (2000), claude oldest (1000)
    await utimes(claudeSessionFile, new Date(1_700_001_000_000), new Date(1_700_001_000_000));
    await utimes(codexFile, new Date(1_700_002_000_000), new Date(1_700_002_000_000));
    await utimes(geminiFile, new Date(1_700_003_000_000), new Date(1_700_003_000_000));

    const all = await discoverTraces({ homeDir });
    expect(all).toHaveLength(3);
    expect(all.map((t) => t.format)).toEqual(["gemini-cli", "codex-cli", "claude-code"]);
    expect(all[0]?.path).toBe(geminiFile);
    expect(all[1]?.path).toBe(codexFile);
    expect(all[2]?.path).toBe(claudeSessionFile);
    expect(all[2]?.subagentPaths?.sort()).toEqual([sub1, sub2].sort());
    expect(all[0]?.sizeBytes).toBeGreaterThan(0);

    // Subagent files must NOT appear as top-level discovered sessions
    expect(all.some((t) => t.path === sub1 || t.path === sub2)).toBe(false);

    // Limit respected
    const top2 = await discoverTraces({ homeDir, limit: 2 });
    expect(top2).toHaveLength(2);
    expect(top2.map((t) => t.format)).toEqual(["gemini-cli", "codex-cli"]);

    // Format filter respected
    const onlyClaude = await discoverTraces({ homeDir, format: "claude-code" });
    expect(onlyClaude).toHaveLength(1);
    expect(onlyClaude[0]?.path).toBe(claudeSessionFile);

    // Direct helper check
    const subagents = await findClaudeSubagents(claudeSessionFile);
    expect(subagents.sort()).toEqual([sub1, sub2].sort());
  });
});
