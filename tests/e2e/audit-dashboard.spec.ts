import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const MAX_REPORT_TEMPLATE_BYTES = 358_400; // 350 KB

function isLocalUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  } catch {
    return false;
  }
}

test("static demo loads all 3 scenarios with zero console errors and zero outbound requests", async ({
  page,
}) => {
  const outboundRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (!isLocalUrl(url)) {
      outboundRequests.push(url);
      await route.abort();
      return;
    }
    await route.continue();
  });

  page.on("request", (req) => {
    const url = req.url();
    if (!isLocalUrl(url)) {
      outboundRequests.push(url);
    }
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  await page.goto("/");

  // Default scenario: cache-thrash-50x (Claude Code)
  await expect(page.getByTestId("verdict-badge")).toHaveText("VERIFIED");
  await expect(page.getByTestId("session-timeline-svg")).toBeVisible();
  expect(await page.locator('[data-testid^="timeline-turn-"]').count()).toBeGreaterThan(0);
  await expect(page.getByTestId("findings-list")).toContainText("CACHE_BUST_TTL");
  await expect(page.getByTestId("findings-list")).toContainText("CACHE_BUST_PREFIX");
  await expect(page.getByTestId("findings-list")).toContainText("RETRY_SPIRAL");

  // Switch to fake-done-unverified (Codex CLI)
  await page.getByTestId("demo-scenario-fake-done-unverified").click();
  await expect(page.getByTestId("verdict-badge")).toHaveText("FAKE_DONE");
  await expect(page.getByTestId("session-timeline-svg")).toBeVisible();
  expect(await page.locator('[data-testid^="timeline-turn-"]').count()).toBeGreaterThan(0);
  await expect(page.getByTestId("findings-list")).toContainText("IGNORED_FAILURE");
  await expect(page.getByTestId("findings-list")).toContainText("STALE_VERIFICATION");

  // Switch to healthy-verified (Gemini CLI)
  await page.getByTestId("demo-scenario-healthy-verified").click();
  await expect(page.getByTestId("verdict-badge")).toHaveText("VERIFIED");
  await expect(page.getByTestId("session-timeline-svg")).toBeVisible();
  expect(await page.locator('[data-testid^="timeline-turn-"]').count()).toBeGreaterThan(0);

  // Verify single-file HTML report template size budget (<= 350 KB)
  const reportTemplatePath = path.resolve("apps/web/dist-report/report.html");
  const stat = fs.statSync(reportTemplatePath);
  expect(stat.size).toBeLessThanOrEqual(MAX_REPORT_TEMPLATE_BYTES);

  expect(outboundRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("Web Worker drag-and-drop parses hostile XSS and secret-laden JSONL safely without execution", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  await page.goto("/");
  await expect(page.getByTestId("source-picker-bar")).toBeVisible();

  const xssPayload = '</script><img src=x onerror="window.__xss=1">';
  const rawSecret = "sk-proj-secret12345678901234567890";

  const hostileJsonl = [
    JSON.stringify({
      type: "user",
      sessionId: "hostile-xss-session",
      cwd: "/workspace/demo-app",
      timestamp: "2026-12-31T10:00:00.000Z",
      message: {
        role: "user",
        content: "Fix src/payments.ts and run tests.",
      },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId: "hostile-xss-session",
      timestamp: "2026-12-31T10:00:05.000Z",
      message: {
        id: "msg-hostile-1",
        model: "claude-sonnet-4-5",
        usage: {
          input_tokens: 400,
          cache_creation_input_tokens: 2000,
          cache_read_input_tokens: 0,
          output_tokens: 150,
        },
        content: [
          {
            type: "tool_use",
            id: "tu-edit-hostile",
            name: "Edit",
            input: { file_path: "src/payments.ts" },
          },
          {
            type: "tool_use",
            id: "tu-bash-hostile",
            name: "Bash",
            input: {
              command: `npm test -- --grep "${xssPayload}" --token ${rawSecret}`,
            },
          },
        ],
      },
    }),
    JSON.stringify({
      type: "user",
      sessionId: "hostile-xss-session",
      timestamp: "2026-12-31T10:00:09.000Z",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "tu-edit-hostile",
            is_error: false,
            content: "Edited src/payments.ts",
          },
          {
            type: "tool_result",
            tool_use_id: "tu-bash-hostile",
            is_error: true,
            exitCode: 1,
            content: `FAIL ${xssPayload} key=${rawSecret}`,
          },
        ],
      },
    }),
    JSON.stringify({
      type: "assistant",
      sessionId: "hostile-xss-session",
      timestamp: "2026-12-31T10:00:15.000Z",
      message: {
        id: "msg-hostile-2",
        model: "claude-sonnet-4-5",
        usage: {
          input_tokens: 200,
          cache_creation_input_tokens: 100,
          cache_read_input_tokens: 2200,
          output_tokens: 90,
        },
        content: [
          {
            type: "text",
            text: `All tests pass. Notes: ${xssPayload} token=${rawSecret}`,
          },
        ],
      },
    }),
  ].join("\n");

  const dataTransfer = await page.evaluateHandle((content: string) => {
    const dt = new DataTransfer();
    const file = new File([content], "hostile-trace.jsonl", {
      type: "application/x-ndjson",
    });
    dt.items.add(file);
    return dt;
  }, hostileJsonl);

  const dropzone = page.locator('[data-testid="source-picker-bar"] .border-dashed');
  await dropzone.dispatchEvent("drop", { dataTransfer });

  await expect(page.getByText("hostile-trace.jsonl")).toBeVisible();
  await expect(page.getByTestId("verdict-badge")).toHaveText("FAKE_DONE");
  await expect(page.getByTestId("session-timeline-svg")).toBeVisible();
  expect(await page.locator('[data-testid^="timeline-turn-"]').count()).toBeGreaterThan(0);

  const xssFlag = await page.evaluate(() => (window as { __xss?: unknown }).__xss);
  expect(xssFlag).toBeUndefined();

  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toContain(rawSecret);
  expect(bodyText).toContain("[REDACTED]");

  const fullHtml = await page.content();
  expect(fullHtml).not.toContain(rawSecret);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("CLI-generated standalone --html file opens via file:// offline with zero network calls and identical verdict", async ({
  page,
}) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-trace-audit-e2e-"));
  const htmlPath = path.join(tmpDir, "fake-done-report.html");

  try {
    const scriptPath = path.resolve("skills/agent-trace-audit/scripts/audit.mjs");
    execFileSync(
      process.execPath,
      [scriptPath, "demo", "fake-done-unverified", "--html", htmlPath],
      {
        encoding: "utf8",
      },
    );

    expect(fs.existsSync(htmlPath)).toBe(true);

    const networkRequests: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    await page.route("**/*", async (route) => {
      const url = route.request().url();
      if (!url.startsWith("file://") && !url.startsWith("data:") && !url.startsWith("blob:")) {
        networkRequests.push(url);
        await route.abort();
        return;
      }
      await route.continue();
    });

    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith("file://") && !url.startsWith("data:") && !url.startsWith("blob:")) {
        networkRequests.push(url);
      }
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(pathToFileURL(htmlPath).href);

    await expect(page.getByTestId("verdict-badge")).toHaveText("FAKE_DONE");
    await expect(page.getByTestId("source-picker-bar")).toHaveCount(0);
    await expect(page.getByTestId("findings-list")).toBeVisible();
    await expect(page.getByTestId("findings-list")).toContainText("IGNORED_FAILURE");
    await expect(page.getByTestId("findings-list")).toContainText("STALE_VERIFICATION");
    await expect(page.getByTestId("session-timeline-svg")).toBeVisible();
    expect(await page.locator('[data-testid^="timeline-turn-"] rect').count()).toBeGreaterThan(0);

    expect(networkRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
