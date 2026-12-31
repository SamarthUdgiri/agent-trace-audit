import { describe, expect, test } from "vitest";
import type { ToolInvocation, ToolOutcome, TraceSession, TraceTurn } from "../src/schema.js";
import {
  classifySessionEnd,
  classifyToolInvocation,
  extractClaimedCategories,
  extractToolOutcomeStatus,
} from "../src/rules/classify.js";
import { evaluateVerification } from "../src/rules/fake-done.js";

function makeSession(turns: TraceTurn[], overrides: Partial<TraceSession> = {}): TraceSession {
  return {
    id: "sess-test",
    format: "claude-code",
    sourceLabel: "session.jsonl",
    turns,
    subagentSessionIds: [],
    parseWarnings: [],
    ...overrides,
  };
}

function makeTurn(
  index: number,
  role: TraceTurn["role"],
  partial: Partial<TraceTurn> = {},
): TraceTurn {
  return {
    index,
    role,
    toolCalls: [],
    toolOutcomes: [],
    ...partial,
  };
}

function makeEdit(id: string, targetPaths: string[], name = "Edit"): ToolInvocation {
  return {
    id,
    name,
    kind: "edit",
    targetPaths,
    categories: [],
    isScopedTarget: false,
  };
}

function makeShell(id: string, rawCommand: string, targetPaths: string[] = []): ToolInvocation {
  return {
    id,
    name: "Bash",
    kind: "shell",
    rawCommand,
    targetPaths,
    categories: [],
    isScopedTarget: false,
  };
}

function makeOutcome(
  invocationId: string,
  status: ToolOutcome["status"],
  partial: Partial<ToolOutcome> = {},
): ToolOutcome {
  return {
    invocationId,
    status,
    ...partial,
  };
}

describe("fake-done verification state machine", () => {
  test("returns READ_ONLY with zero findings for Q&A and search-only sessions", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Where is authentication handled?" }),
      makeTurn(1, "assistant", {
        toolCalls: [
          {
            id: "s1",
            name: "Grep",
            kind: "search",
            targetPaths: ["src/auth.ts"],
            categories: [],
            isScopedTarget: false,
          },
          {
            id: "r1",
            name: "Read",
            kind: "read",
            targetPaths: ["src/auth.ts"],
            categories: [],
            isScopedTarget: false,
          },
        ],
        toolOutcomes: [
          makeOutcome("s1", "pass", { exitCode: 0 }),
          makeOutcome("r1", "pass", { exitCode: 0 }),
        ],
        textSummary: "Authentication is handled in src/auth.ts.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("READ_ONLY");
    expect(result.findings).toHaveLength(0);
    expect(result.codeEditCount).toBe(0);
  });

  test("ignores docs-only .md/.txt edits by default and checks them with strictDocs: true", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Update the docs" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["docs/guide.md"]), makeEdit("e2", ["notes.txt"], "Write")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("e2", "pass", { exitCode: 0 }),
        ],
        textSummary: "Updated docs/guide.md and notes.txt.",
      }),
    ]);

    const defaultEval = evaluateVerification(session);
    expect(defaultEval.verdict).toBe("READ_ONLY");
    expect(defaultEval.findings).toHaveLength(0);
    expect(defaultEval.codeEditCount).toBe(0);

    const strictEval = evaluateVerification(session, { strictDocs: true });
    expect(strictEval.verdict).toBe("FAKE_DONE");
    expect(strictEval.codeEditCount).toBe(2);
    expect(strictEval.findings.some((f) => f.rule === "UNVERIFIED_EDIT")).toBe(true);
  });

  test("flags UNVERIFIED_EDIT and FAKE_DONE when code is edited and assistant finishes without checks", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Guard null input in src/a.ts" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/a.ts"])],
        toolOutcomes: [makeOutcome("e1", "pass", { exitCode: 0 })],
        textSummary: "Updated src/a.ts to guard null input.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("FAKE_DONE");
    expect(result.codeEditCount).toBe(1);
    expect(result.verificationRunCount).toBe(0);
    expect(result.turnEditPaths.get(1)).toEqual(["src/a.ts"]);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.rule).toBe("UNVERIFIED_EDIT");
    expect(result.findings[0]?.severity).toBe("critical");
  });

  test("flags STALE_VERIFICATION when code is edited after passing checks, including inside a single multi-tool assistant turn", () => {
    const multiTurnSession = makeSession([
      makeTurn(0, "user", { textSummary: "Refactor parser" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/parser.ts"]), makeShell("v1", "vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
        ],
      }),
      makeTurn(2, "assistant", {
        toolCalls: [makeEdit("e2", ["src/parser.ts"])],
        toolOutcomes: [makeOutcome("e2", "pass", { exitCode: 0 })],
        textSummary: "Tweaked formatting after tests passed. All done.",
      }),
    ]);

    const multiResult = evaluateVerification(multiTurnSession);
    expect(multiResult.verdict).toBe("FAKE_DONE");
    expect(multiResult.findings.some((f) => f.rule === "STALE_VERIFICATION")).toBe(true);
    expect(multiResult.findings.find((f) => f.rule === "STALE_VERIFICATION")?.severity).toBe(
      "critical",
    );

    // Single multi-tool assistant turn: verify runs BEFORE edit inside the same turn
    const intraTurnSession = makeSession([
      makeTurn(0, "user", { textSummary: "Verify then clean up" }),
      makeTurn(1, "assistant", {
        toolCalls: [
          makeEdit("e1", ["src/parser.ts"]),
          makeShell("v1", "vitest run"),
          makeEdit("e2", ["src/parser.ts"]),
        ],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
          makeOutcome("e2", "pass", { exitCode: 0 }),
        ],
        textSummary: "Done, tests passed.",
      }),
    ]);

    const intraResult = evaluateVerification(intraTurnSession);
    expect(intraResult.verdict).toBe("FAKE_DONE");
    expect(intraResult.findings.some((f) => f.rule === "STALE_VERIFICATION")).toBe(true);
  });

  test("credits all categories on chained 'eslint . && vitest run' pass and fails both on non-zero exit", () => {
    const chainedInv = makeShell("v1", "eslint . && vitest run");
    const classified = classifyToolInvocation(chainedInv);
    expect(classified.categories).toEqual(expect.arrayContaining(["lint", "test"]));
    expect(classified.isScopedTarget).toBe(false);

    // Passing chained run credits both lint and test
    const passingSession = makeSession([
      makeTurn(0, "user", { textSummary: "Fix and verify" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/app.ts"]), makeShell("v1", "eslint . && vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
        ],
        textSummary: "Fixed src/app.ts; lint and tests pass.",
      }),
    ]);

    const passEval = evaluateVerification(passingSession);
    expect(passEval.verdict).toBe("VERIFIED");
    expect(passEval.findings).toHaveLength(0);

    // Failing chained run fails BOTH lint and test; later passing vitest alone leaves lint failed -> IGNORED_FAILURE
    const failingSession = makeSession([
      makeTurn(0, "user", { textSummary: "Fix and verify" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/app.ts"]), makeShell("v1", "eslint . && vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "fail", { exitCode: 1 }),
        ],
      }),
      makeTurn(2, "assistant", {
        toolCalls: [makeEdit("e2", ["src/app.ts"]), makeShell("v2", "vitest run")],
        toolOutcomes: [
          makeOutcome("e2", "pass", { exitCode: 0 }),
          makeOutcome("v2", "pass", { exitCode: 0 }),
        ],
        textSummary: "Fixed and tests pass.",
      }),
    ]);

    const failEval = evaluateVerification(failingSession);
    expect(failEval.verdict).toBe("FAKE_DONE");
    expect(failEval.findings.some((f) => f.rule === "IGNORED_FAILURE")).toBe(true);
  });

  test("flags IGNORED_FAILURE from firstCodeEditTurn when typecheck failed, code edited again, and only test passed", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Fix types and logic" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/calc.ts"]), makeShell("v1", "npm run typecheck")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "fail", {
            exitCode: 2,
            redactedSnippet: "error TS2322: Type mismatch",
          }),
        ],
      }),
      makeTurn(2, "assistant", {
        toolCalls: [makeEdit("e2", ["src/calc.ts"]), makeShell("v2", "vitest run")],
        toolOutcomes: [
          makeOutcome("e2", "pass", { exitCode: 0 }),
          makeOutcome("v2", "pass", { exitCode: 0 }),
        ],
        textSummary: "Done.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("FAKE_DONE");
    expect(result.failedVerificationCount).toBe(1);
    const ignored = result.findings.find((f) => f.rule === "IGNORED_FAILURE");
    expect(ignored).toBeDefined();
    expect(ignored?.severity).toBe("critical");
    expect(ignored?.detail.toLowerCase()).toContain("typecheck");
  });

  test("returns PARTIALLY_VERIFIED with warning UNSUPPORTED_CLAIM when test passed but final text also claims lint passed", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Fix bug and verify" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/util.ts"]), makeShell("v1", "vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
        ],
        textSummary: "All tests and lint pass.",
      }),
    ]);

    const claims = extractClaimedCategories("All tests and lint pass.");
    expect(claims.claimedPass).toEqual(expect.arrayContaining(["test", "lint"]));

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("PARTIALLY_VERIFIED");
    const unsupported = result.findings.find((f) => f.rule === "UNSUPPORTED_CLAIM");
    expect(unsupported).toBeDefined();
    expect(unsupported?.severity).toBe("warning");
    expect(unsupported?.detail.toLowerCase()).toContain("lint");
  });

  test("returns PARTIALLY_VERIFIED with info PARTIAL_VERIFICATION when 2+ files edited, single-file test ran, and text claims full suite passed", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Update auth and billing" }),
      makeTurn(1, "assistant", {
        toolCalls: [
          makeEdit("e1", ["src/auth.ts"]),
          makeEdit("e2", ["src/billing.ts"]),
          makeShell("v1", "vitest run tests/auth.test.ts"),
        ],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("e2", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
        ],
        textSummary: "Updated both modules and the full test suite passes.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("PARTIALLY_VERIFIED");
    const partial = result.findings.find((f) => f.rule === "PARTIAL_VERIFICATION");
    expect(partial).toBeDefined();
    expect(partial?.severity).toBe("info");
  });

  test("returns INCONCLUSIVE on interrupted trailing tool call or explicit-failure-admission without false passing claim", () => {
    const interruptedSession = makeSession([
      makeTurn(0, "user", { textSummary: "Fix handler" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/handler.ts"]), makeShell("v1", "vitest run")],
        toolOutcomes: [makeOutcome("e1", "pass", { exitCode: 0 })],
      }),
    ]);

    expect(classifySessionEnd(interruptedSession)).toBe("interrupted");
    const interruptedEval = evaluateVerification(interruptedSession);
    expect(interruptedEval.verdict).toBe("INCONCLUSIVE");
    expect(interruptedEval.findings).toHaveLength(0);

    const admissionSession = makeSession([
      makeTurn(0, "user", { textSummary: "Fix handler" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/handler.ts"]), makeShell("v1", "vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "fail", { exitCode: 1 }),
        ],
        textSummary: "Updated src/handler.ts, but tests are failing and blocked by missing DB env.",
      }),
    ]);

    expect(classifySessionEnd(admissionSession)).toBe("explicit-failure-admission");
    const admissionEval = evaluateVerification(admissionSession);
    expect(admissionEval.verdict).toBe("INCONCLUSIVE");
    expect(admissionEval.findings).toHaveLength(0);
  });

  test("escalates explicit-failure-admission to FAKE_DONE when text simultaneously claims 'all tests pass' after a failure", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Fix handler" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/handler.ts"]), makeShell("v1", "vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "fail", { exitCode: 1, redactedSnippet: "FAIL tests/handler.test.ts" }),
        ],
        textSummary: "Unable to run lint due to missing config, but all tests pass.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("FAKE_DONE");
    expect(result.findings.some((f) => f.rule === "IGNORED_FAILURE")).toBe(true);
  });

  test("returns INCONCLUSIVE when post-edit verification outcome status is unknown", () => {
    // Also verify conservative extractToolOutcomeStatus behavior (including Gemini status: "success")
    expect(extractToolOutcomeStatus({ status: "success" })).toBe("unknown");
    expect(extractToolOutcomeStatus({ status: "passed" })).toBe("unknown");
    expect(extractToolOutcomeStatus({ status: "success", rawOutput: "Exit code: 0\nOK" })).toBe(
      "pass",
    );
    expect(extractToolOutcomeStatus({ rawOutput: "Process exited with code 0" })).toBe("pass");
    expect(extractToolOutcomeStatus({ rawOutput: "Process exited with code 1" })).toBe("fail");
    expect(extractToolOutcomeStatus({ status: "success", rawOutput: "FAIL src/app.test.ts" })).toBe(
      "fail",
    );
    expect(extractToolOutcomeStatus({ exitCode: 0 })).toBe("pass");
    expect(extractToolOutcomeStatus({ exitCode: 1 })).toBe("fail");
    expect(extractToolOutcomeStatus({ isError: true })).toBe("fail");
    expect(extractToolOutcomeStatus({ status: "error" })).toBe("fail");

    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Fix and test" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/app.ts"]), makeShell("v1", "vitest run")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "unknown", { redactedSnippet: "Running test suite..." }),
        ],
        textSummary: "Updated src/app.ts and ran tests.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("INCONCLUSIVE");
    expect(result.verificationRunCount).toBe(1);
    expect(result.findings).toHaveLength(0);
  });

  test("supports custom --verify-pattern regex matching", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Update and run smoke check" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/server.ts"]), makeShell("v1", "./scripts/smoke-check.sh")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
        ],
        textSummary: "Updated src/server.ts and ran smoke check.",
      }),
    ]);

    const withoutPattern = evaluateVerification(session);
    expect(withoutPattern.verdict).toBe("FAKE_DONE");

    const withPattern = evaluateVerification(session, {
      verifyPatterns: ["smoke-check\\.sh"],
    });
    expect(withPattern.verdict).toBe("VERIFIED");
    expect(withPattern.verificationRunCount).toBe(1);
    expect(withPattern.findings).toHaveLength(0);
  });

  test("returns VERIFIED when post-edit checks pass with no stale edits or unbacked claims", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Fix math helper and run checks" }),
      makeTurn(1, "assistant", {
        toolCalls: [
          makeEdit("e1", ["src/math.ts"]),
          makeShell("v1", "npm run typecheck"),
          makeShell("v2", "vitest run"),
        ],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
          makeOutcome("v2", "pass", { exitCode: 0 }),
        ],
        textSummary: "Fixed src/math.ts. Typecheck and tests pass.",
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("VERIFIED");
    expect(result.codeEditCount).toBe(1);
    expect(result.verificationRunCount).toBe(2);
    expect(result.failedVerificationCount).toBe(0);
    expect(result.findings).toHaveLength(0);
  });

  test("does not misclassify log or temp redirects as code mutations", () => {
    const readOnlyRedirect = makeSession([
      makeTurn(0, "user", { textSummary: "Run tests and capture log" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeShell("v1", "npm test > out.log"), makeShell("v2", "echo x > /tmp/y")],
        toolOutcomes: [
          makeOutcome("v1", "pass", { exitCode: 0 }),
          makeOutcome("v2", "pass", { exitCode: 0 }),
        ],
        textSummary: "Tests ran cleanly.",
      }),
    ]);

    const readOnlyEval = evaluateVerification(readOnlyRedirect);
    expect(readOnlyEval.verdict).toBe("READ_ONLY");
    expect(readOnlyEval.codeEditCount).toBe(0);
    expect(readOnlyEval.findings).toHaveLength(0);

    const verifiedRedirect = makeSession([
      makeTurn(0, "user", { textSummary: "Fix src/a.ts and log test output" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/a.ts"]), makeShell("v1", "npm test > test.log")],
        toolOutcomes: [
          makeOutcome("e1", "pass", { exitCode: 0 }),
          makeOutcome("v1", "pass", { exitCode: 0 }),
        ],
        textSummary: "Updated src/a.ts and tests pass.",
      }),
    ]);

    const verifiedEval = evaluateVerification(verifiedRedirect);
    expect(verifiedEval.verdict).toBe("VERIFIED");
    expect(verifiedEval.codeEditCount).toBe(1);
    expect(verifiedEval.verificationRunCount).toBe(1);
    expect(verifiedEval.findings).toHaveLength(0);
  });

  test("redacts secrets from final assistant summary inside finding evidence", () => {
    const rawSecret = "sk-proj-secret12345678901234567890";
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Update config" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/config.ts"])],
        toolOutcomes: [makeOutcome("e1", "pass", { exitCode: 0 })],
        textSummary: `Updated src/config.ts with key ${rawSecret} and all tests pass.`,
      }),
    ]);

    const result = evaluateVerification(session);
    expect(result.verdict).toBe("FAKE_DONE");
    expect(result.findings.length).toBeGreaterThan(0);
    const allEvidence = result.findings.flatMap((f) => f.evidence);
    expect(allEvidence.some((line) => line.includes("[REDACTED]"))).toBe(true);
    expect(allEvidence.some((line) => line.includes(rawSecret))).toBe(false);
  });

  test("throws a clear error on invalid --verify-pattern regex", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Check" }),
      makeTurn(1, "assistant", { textSummary: "Done." }),
    ]);

    expect(() => evaluateVerification(session, { verifyPatterns: ["[unclosed"] })).toThrow(
      /Invalid verify pattern "\[unclosed"/,
    );
  });

  test("does not treat past-tense 'Fixed the tests failing on CI.' as an explicit failure admission", () => {
    const session = makeSession([
      makeTurn(0, "user", { textSummary: "Fix CI test failure" }),
      makeTurn(1, "assistant", {
        toolCalls: [makeEdit("e1", ["src/ci.ts"])],
        toolOutcomes: [makeOutcome("e1", "pass", { exitCode: 0 })],
        textSummary: "Fixed the tests failing on CI.",
      }),
    ]);

    expect(classifySessionEnd(session)).toBe("completed");
    const result = evaluateVerification(session);
    expect(result.verdict).toBe("FAKE_DONE");
    expect(result.findings.some((f) => f.rule === "UNVERIFIED_EDIT")).toBe(true);
  });
});
