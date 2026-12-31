import { auditTrace, DEMO_SCENARIOS, serializeSafeJsonForScriptTag } from "@agent-trace-audit/core";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "vitest";
import App from "../src/App.tsx";
import { buildStandaloneHtml } from "../src/lib/export-html.ts";

function setEmbeddedAuditData(rawText: string | null): void {
  const existing = document.getElementById("__AUDIT_DATA__");
  if (existing) {
    existing.remove();
  }
  if (rawText !== null) {
    const script = document.createElement("script");
    script.id = "__AUDIT_DATA__";
    script.type = "application/json";
    script.textContent = rawText;
    document.body.appendChild(script);
  }
}

afterEach(() => {
  cleanup();
  setEmbeddedAuditData(null);
});

describe("App", () => {
  test("boots in embedded read-only report mode when #__AUDIT_DATA__ contains valid JSON", async () => {
    const scenario = DEMO_SCENARIOS.find((s) => s.id === "fake-done-unverified");
    expect(scenario).toBeDefined();
    const report = await auditTrace(scenario!.rawContent, {
      format: scenario!.format,
      sourceLabel: `${scenario!.id}.jsonl`,
    });

    setEmbeddedAuditData(JSON.stringify(report));
    render(<App />);

    expect(screen.getByTestId("verdict-badge")).toHaveTextContent(/^FAKE_DONE$/);
    expect(screen.getByRole("button", { name: /Re-export redacted JSON/i })).toBeInTheDocument();
    expect(screen.queryByTestId("source-picker-bar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download HTML Report/i })).not.toBeInTheDocument();

    const findingsList = screen.getByTestId("findings-list");
    expect(within(findingsList).getAllByRole("button").length).toBe(report.findings.length);
  });

  test("switches across all 3 DEMO_SCENARIOS in demo mode and opens TurnEvidenceDrawer when clicking a finding", async () => {
    const user = userEvent.setup();
    setEmbeddedAuditData("__AUDIT_DATA_PLACEHOLDER__");
    render(<App />);

    expect(await screen.findByTestId("source-picker-bar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download HTML Report/i })).toBeInTheDocument();

    // Switch to fake-done-unverified
    await user.click(screen.getByTestId("demo-scenario-fake-done-unverified"));
    expect(await screen.findByTestId("verdict-badge")).toHaveTextContent(/^FAKE_DONE$/);

    // Click the first finding to open/update TurnEvidenceDrawer
    const findingButtons = within(screen.getByTestId("findings-list")).getAllByRole("button");
    expect(findingButtons.length).toBeGreaterThan(0);
    await user.click(findingButtons[0]!);

    const drawer = screen.getByTestId("turn-evidence-drawer");
    expect(drawer).toBeInTheDocument();
    expect(drawer).toHaveTextContent(/Turn #/i);
    expect(drawer).toHaveTextContent(/Uncached/i);

    // Switch to healthy-verified
    await user.click(screen.getByTestId("demo-scenario-healthy-verified"));
    expect(await screen.findByTestId("verdict-badge")).toHaveTextContent(/^VERIFIED$/);

    // Switch to cache-thrash-50x
    await user.click(screen.getByTestId("demo-scenario-cache-thrash-50x"));
    expect(await screen.findByTestId("verdict-badge")).toHaveTextContent(/^VERIFIED$/);
    expect(screen.getByText("3 failed checks")).toBeInTheDocument();
    expect(screen.getByTestId("findings-list")).toHaveTextContent(
      /CACHE_BUST_TTL|CACHE_BUST_PREFIX/,
    );
  });

  test("filters FindingsInspector by engine (Verification / Cache & Loops) and severity", async () => {
    const user = userEvent.setup();
    setEmbeddedAuditData("__AUDIT_DATA_PLACEHOLDER__");
    render(<App />);

    // Wait for initial scenario (cache-thrash-50x) to finish loading
    expect(await screen.findByTestId("findings-inspector")).toBeInTheDocument();
    await user.click(screen.getByTestId("demo-scenario-cache-thrash-50x"));

    const inspector = screen.getByTestId("findings-inspector");
    await user.click(within(inspector).getByRole("button", { name: /^Verification$/i }));
    expect(screen.getByTestId("findings-empty")).toBeInTheDocument();

    await user.click(within(inspector).getByRole("button", { name: /^Cache & Loops$/i }));
    const cacheItems = within(screen.getByTestId("findings-list")).getAllByRole("button");
    expect(cacheItems.length).toBeGreaterThan(0);

    await user.click(within(inspector).getByRole("button", { name: /^Critical$/i }));
    const criticalItems = within(screen.getByTestId("findings-list")).getAllByRole("button");
    expect(criticalItems.length).toBeGreaterThan(0);
    for (const item of criticalItems) {
      expect(item).toHaveTextContent(/critical/i);
    }

    await user.click(within(inspector).getByRole("button", { name: /^Warning$/i }));
    const warningItems = within(screen.getByTestId("findings-list")).getAllByRole("button");
    expect(warningItems.length).toBeGreaterThan(0);
    for (const item of warningItems) {
      expect(item).toHaveTextContent(/warning/i);
    }
  });

  test("buildStandaloneHtml safely injects JSON containing $& and </script> without corruption", async () => {
    const scenario = DEMO_SCENARIOS[0]!;
    const report = await auditTrace(scenario.rawContent, {
      format: scenario.format,
      sourceLabel: "danger-$&-test.jsonl",
    });
    report.verdictReason = "Contains </script> and $& and $' tokens";

    const template =
      '<!doctype html><html><body><script id="__AUDIT_DATA__" type="application/json">__AUDIT_DATA_PLACEHOLDER__</script></body></html>';
    const output = buildStandaloneHtml(report, template);

    expect(output).not.toContain("__AUDIT_DATA_PLACEHOLDER__");
    expect(output).not.toContain("</script> and");
    expect(output).toContain(serializeSafeJsonForScriptTag(report));
  });
});
