import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const distBundlePath = path.join(repoRoot, "packages", "cli", "dist", "audit.mjs");
const skillBundlePath = path.join(repoRoot, "skills", "agent-trace-audit", "scripts", "audit.mjs");

const isCheckMode = process.argv.includes("--check");

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function findBareNonNodeImports(source) {
  const staticImportRe =
    /(?:^|[;\n])import(?:\s*\{[^}]*\}|\s*\*\s*as\s+\w+|\s+\w+(?:\s*,\s*\{[^}]*\})?)\s*from\s*["']([^"']+)["']|(?:^|[;\n])import\s*["']([^"']+)["']/g;
  const nonNode = [];
  for (const match of source.matchAll(staticImportRe)) {
    const spec = match[1] ?? match[2];
    if (spec && !spec.startsWith("node:")) {
      nonNode.push(spec);
    }
  }
  return nonNode;
}

let distBytes;
try {
  distBytes = await readFile(distBundlePath);
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(
    `Missing CLI bundle at ${path.relative(repoRoot, distBundlePath)}. Run "npm run build:cli" first. (${msg})`,
  );
  process.exit(1);
}

const bareImports = findBareNonNodeImports(distBytes.toString("utf8"));
if (bareImports.length > 0) {
  console.error(
    `CLI bundle contains non-node package imports: ${bareImports.join(", ")}. Skill bundles must be zero-dependency.`,
  );
  process.exit(1);
}

const distHash = sha256Hex(distBytes);

if (isCheckMode) {
  let skillBytes;
  try {
    skillBytes = await readFile(skillBundlePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `Missing skill bundle at ${path.relative(repoRoot, skillBundlePath)}. Run "npm run build:skill" to generate it. (${msg})`,
    );
    process.exit(1);
  }

  const skillHash = sha256Hex(skillBytes);
  if (skillHash !== distHash) {
    console.error(
      [
        `Skill bundle is out of date with ${path.relative(repoRoot, distBundlePath)}!`,
        `  dist  sha256: ${distHash}`,
        `  skill sha256: ${skillHash}`,
        `Run "npm run build:skill" to sync.`,
      ].join("\n"),
    );
    process.exit(1);
  }

  console.log(
    `Skill bundle is fresh: ${path.relative(repoRoot, skillBundlePath)} (sha256: ${skillHash}, ${skillBytes.length} bytes)`,
  );
  process.exit(0);
}

await mkdir(path.dirname(skillBundlePath), { recursive: true });
await copyFile(distBundlePath, skillBundlePath);
console.log(
  `Synced ${path.relative(repoRoot, skillBundlePath)} (sha256: ${distHash}, ${distBytes.length} bytes)`,
);
