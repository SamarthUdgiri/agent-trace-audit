import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, test } from "vitest";
import type { AuditReport } from "@agent-trace-audit/core";

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const distBundlePath = path.join(repoRoot, "packages", "cli", "dist", "audit.mjs");
const skillDir = path.join(repoRoot, "skills", "agent-trace-audit");
const skillBundlePath = path.join(skillDir, "scripts", "audit.mjs");
const skillMdPath = path.join(skillDir, "SKILL.md");

const tempDirs: string[] = [];

async function sha256File(filePath: string): Promise<string> {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

function extractStaticImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const staticImportRe =
    /(?:^|[;\n])import(?:\s*\{[^}]*\}|\s*\*\s*as\s+\w+|\s+\w+(?:\s*,\s*\{[^}]*\})?)\s*from\s*["']([^"']+)["']|(?:^|[;\n])import\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(staticImportRe)) {
    const spec = match[1] ?? match[2];
    if (spec) {
      specifiers.push(spec);
    }
  }
  return specifiers;
}

function parseFrontmatter(markdown: string): Record<string, string> {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    throw new Error("Missing YAML frontmatter in SKILL.md");
  }
  const result: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx < 0) {
      continue;
    }
    const key = trimmed.slice(0, colonIdx).trim();
    let value = trimmed.slice(colonIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("skill bundle & freshness gate", () => {
  test("skills/agent-trace-audit/scripts/audit.mjs matches packages/cli/dist/audit.mjs SHA-256 checksum", async () => {
    const [distHash, skillHash] = await Promise.all([
      sha256File(distBundlePath),
      sha256File(skillBundlePath),
    ]);
    expect(skillHash).toBe(distHash);
  });

  test("bundled audit.mjs contains zero bare non-node package imports and executes from an isolated temp dir with no node_modules", async () => {
    const source = await readFile(skillBundlePath, "utf8");
    const specifiers = extractStaticImportSpecifiers(source);
    expect(specifiers.length).toBeGreaterThan(0);

    const nonNodeImports = specifiers.filter((spec) => !spec.startsWith("node:"));
    expect(nonNodeImports).toEqual([]);

    const isolatedDir = await mkdtemp(path.join(os.tmpdir(), "ata-skill-isolated-"));
    tempDirs.push(isolatedDir);
    const copiedBundle = path.join(isolatedDir, "audit.mjs");
    await copyFile(skillBundlePath, copiedBundle);

    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [copiedBundle, "demo", "cache-thrash-50x", "--output", "json"],
      { cwd: isolatedDir },
    );

    expect(stderr).toBe("");
    const report = JSON.parse(stdout) as AuditReport;
    expect(report.schemaVersion).toBe("1.0.0");
    expect(report.session.format).toBe("claude-code");
    expect(report.findings.length).toBeGreaterThan(0);
  });

  test("SKILL.md frontmatter description starts with 'Use when...' and does not summarize workflow steps", async () => {
    const content = await readFile(skillMdPath, "utf8");
    const fm = parseFrontmatter(content);

    expect(fm.name).toBe("agent-trace-audit");
    expect(fm.description).toBeDefined();
    expect(fm.description!.startsWith("Use when")).toBe(true);
    expect(fm.description!).not.toMatch(
      /\b(audit\.mjs|discover|--output|--html|step\s*\d|first\s+run|then\s+parse|workflow)\b/i,
    );
  });
});
