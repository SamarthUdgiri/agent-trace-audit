// @vitest-environment node
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const REPORT_HTML_PATH = fileURLToPath(new URL("../dist-report/report.html", import.meta.url));
const MAX_REPORT_BYTES = 358_400; // 350 KB uncompressed

describe("single-file report bundle budget", () => {
  test("dist-report/report.html exists, contains placeholder script tag, has zero external http(s) script/style URLs, and stays <= 358400 bytes", () => {
    expect(existsSync(REPORT_HTML_PATH)).toBe(true);

    const stats = statSync(REPORT_HTML_PATH);
    expect(stats.size).toBeGreaterThan(0);
    expect(stats.size).toBeLessThanOrEqual(MAX_REPORT_BYTES);

    const html = readFileSync(REPORT_HTML_PATH, "utf8");
    expect(html).toContain(
      '<script id="__AUDIT_DATA__" type="application/json">__AUDIT_DATA_PLACEHOLDER__</script>',
    );

    // Zero external script/style CDN references
    expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:\/\//i);
  });
});
