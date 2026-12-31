import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(cliDir, "../..");
const templatePath = path.join(repoRoot, "apps", "web", "dist-report", "report.html");
const outFile = path.join(cliDir, "dist", "audit.mjs");

const PLACEHOLDER_TAG =
  '<script id="__AUDIT_DATA__" type="application/json">__AUDIT_DATA_PLACEHOLDER__</script>';

let templateHtml;
try {
  templateHtml = await readFile(templatePath, "utf8");
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  throw new Error(
    `Missing single-file report template at ${templatePath}. Run "npm run build:report" first. (${msg})`,
  );
}

const tagCount = templateHtml.split(PLACEHOLDER_TAG).length - 1;
if (tagCount !== 1) {
  throw new Error(`Expected exactly 1 placeholder tag in ${templatePath}, found ${tagCount}.`);
}

await mkdir(path.dirname(outFile), { recursive: true });

await build({
  entryPoints: [path.join(cliDir, "src", "bin.ts")],
  outfile: outFile,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  minify: true,
  banner: {
    js: "#!/usr/bin/env node",
  },
  define: {
    __EMBEDDED_REPORT_TEMPLATE__: JSON.stringify(templateHtml),
  },
});

const info = await stat(outFile);
console.log(`Built ${path.relative(repoRoot, outFile)} (${info.size} bytes)`);
