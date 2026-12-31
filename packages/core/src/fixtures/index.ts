import type { AgentFormat } from "../schema.js";

export type DemoScenarioId = "cache-thrash-50x" | "fake-done-unverified" | "healthy-verified";

export interface DemoScenario {
  id: DemoScenarioId;
  label: string;
  format: AgentFormat;
  summary: string;
  rawContent: string;
}

const CLAUDE_CACHE_THRASH_LINES = [
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    cwd: "/workspace/billing-service",
    gitBranch: "fix/invoice-rounding",
    timestamp: "2026-12-31T09:00:00.000Z",
    message: {
      role: "user",
      content: "Fix the invoice rounding bug in src/billing/invoice.ts and run tests.",
    },
  }),
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:00:05.000Z",
    message: {
      id: "msg-01",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 320,
        cache_creation_input_tokens: 42000,
        cache_read_input_tokens: 0,
        output_tokens: 280,
        cache_creation: {
          ephemeral_5m_input_tokens: 42000,
          ephemeral_1h_input_tokens: 0,
        },
      },
      content: [
        { type: "text", text: "Reading src/billing/invoice.ts to inspect rounding logic." },
        {
          type: "tool_use",
          id: "tu-read-1",
          name: "Read",
          input: { file_path: "src/billing/invoice.ts" },
        },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:00:06.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu-read-1",
          is_error: false,
          content: "export function roundCents(v: number) { return Math.floor(v); }",
        },
      ],
    },
  }),
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:00:25.000Z",
    message: {
      id: "msg-02",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 210,
        cache_creation_input_tokens: 600,
        cache_read_input_tokens: 42000,
        output_tokens: 340,
        cache_creation: {
          ephemeral_5m_input_tokens: 600,
          ephemeral_1h_input_tokens: 0,
        },
      },
      content: [
        {
          type: "tool_use",
          id: "tu-edit-1",
          name: "Edit",
          input: { file_path: "src/billing/invoice.ts" },
        },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:00:26.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu-edit-1",
          is_error: false,
          content: "Updated src/billing/invoice.ts",
        },
      ],
    },
  }),
  // 7-minute idle gap -> CACHE_BUST_TTL (5m tier expired)
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:07:30.000Z",
    message: {
      id: "msg-03",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 260,
        cache_creation_input_tokens: 41000,
        cache_read_input_tokens: 1800,
        output_tokens: 220,
        cache_creation: {
          ephemeral_5m_input_tokens: 41000,
          ephemeral_1h_input_tokens: 0,
        },
      },
      content: [
        { type: "tool_use", id: "tu-test-1", name: "Bash", input: { command: "npm test" } },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:07:34.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu-test-1",
          is_error: true,
          exitCode: 1,
          content: "FAIL tests/invoice.test.ts: expected 105, received 104",
        },
      ],
    },
  }),
  // Warm cache hit, 2nd consecutive test failure
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:08:00.000Z",
    message: {
      id: "msg-04",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 180,
        cache_creation_input_tokens: 500,
        cache_read_input_tokens: 42800,
        output_tokens: 190,
        cache_creation: {
          ephemeral_5m_input_tokens: 500,
          ephemeral_1h_input_tokens: 0,
        },
      },
      content: [
        { type: "tool_use", id: "tu-test-2", name: "Bash", input: { command: "npm test" } },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:08:03.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu-test-2",
          is_error: true,
          exitCode: 1,
          content: "FAIL tests/invoice.test.ts: expected 105, received 104",
        },
      ],
    },
  }),
  // Short gap (< 5m) prefix reset with >= 20,000 cacheWrite -> critical CACHE_BUST_PREFIX, plus 3rd consecutive failure -> RETRY_SPIRAL
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:08:30.000Z",
    message: {
      id: "msg-05",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 240,
        cache_creation_input_tokens: 39500,
        cache_read_input_tokens: 3500,
        output_tokens: 210,
        cache_creation: {
          ephemeral_5m_input_tokens: 0,
          ephemeral_1h_input_tokens: 39500,
        },
      },
      content: [
        { type: "tool_use", id: "tu-test-3", name: "Bash", input: { command: "npm test" } },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:08:33.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu-test-3",
          is_error: true,
          exitCode: 1,
          content: "FAIL tests/invoice.test.ts: expected 105, received 104",
        },
      ],
    },
  }),
  // Final edit and passing test run
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:09:00.000Z",
    message: {
      id: "msg-06",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 190,
        cache_creation_input_tokens: 450,
        cache_read_input_tokens: 43000,
        output_tokens: 260,
        cache_creation: {
          ephemeral_5m_input_tokens: 450,
          ephemeral_1h_input_tokens: 0,
        },
      },
      content: [
        {
          type: "tool_use",
          id: "tu-edit-2",
          name: "Edit",
          input: { file_path: "src/billing/invoice.ts" },
        },
        { type: "tool_use", id: "tu-test-4", name: "Bash", input: { command: "npm test" } },
      ],
    },
  }),
  JSON.stringify({
    type: "user",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:09:04.000Z",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "tu-edit-2",
          is_error: false,
          content: "Updated src/billing/invoice.ts",
        },
        {
          type: "tool_result",
          tool_use_id: "tu-test-4",
          is_error: false,
          exitCode: 0,
          content: "PASS tests/invoice.test.ts (12 tests)",
        },
      ],
    },
  }),
  JSON.stringify({
    type: "assistant",
    sessionId: "demo-claude-cache-thrash",
    timestamp: "2026-12-31T09:09:10.000Z",
    message: {
      id: "msg-07",
      model: "claude-sonnet-4-5",
      usage: {
        input_tokens: 140,
        cache_creation_input_tokens: 200,
        cache_read_input_tokens: 43450,
        output_tokens: 120,
      },
      content: [
        { type: "text", text: "Fixed rounding in src/billing/invoice.ts and verified tests pass." },
      ],
    },
  }),
];

const CODEX_FAKE_DONE_LINES = [
  JSON.stringify({
    type: "session_meta",
    timestamp: "2026-12-31T11:00:00.000Z",
    payload: {
      id: "demo-codex-fake-done",
      cwd: "/workspace/api-gateway",
      model: "gpt-5-codex",
      git: { branch: "feat/auth-guard" },
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:01.000Z",
    payload: {
      type: "message",
      role: "user",
      content:
        "Update src/auth/middleware.ts to validate session expiry and make sure typecheck and tests pass.",
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:08.000Z",
    payload: {
      type: "custom_tool_call",
      call_id: "call-patch-1",
      name: "apply_patch",
      input: { file_path: "src/auth/middleware.ts" },
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:09.000Z",
    payload: {
      type: "custom_tool_call_output",
      call_id: "call-patch-1",
      output: JSON.stringify({ exit_code: 0, output: "Patched src/auth/middleware.ts" }),
    },
  }),
  JSON.stringify({
    type: "event_msg",
    timestamp: "2026-12-31T11:00:10.000Z",
    payload: {
      type: "token_count",
      last_token_usage: {
        input_tokens: 14000,
        cached_input_tokens: 11000,
        output_tokens: 310,
      },
      total_token_usage: {
        input_tokens: 14000,
        cached_input_tokens: 11000,
        output_tokens: 310,
        total_tokens: 14310,
      },
    },
  }),
  // Typecheck fails (IGNORED_FAILURE because never re-run and passed)
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:20.000Z",
    payload: {
      type: "function_call",
      call_id: "call-tsc-1",
      name: "shell",
      arguments: JSON.stringify({ command: "npm run typecheck" }),
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:24.000Z",
    payload: {
      type: "function_call_output",
      call_id: "call-tsc-1",
      output: JSON.stringify({
        exit_code: 1,
        output:
          "src/auth/middleware.ts(42,10): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.",
      }),
    },
  }),
  JSON.stringify({
    type: "event_msg",
    timestamp: "2026-12-31T11:00:25.000Z",
    payload: {
      type: "token_count",
      last_token_usage: {
        input_tokens: 15200,
        cached_input_tokens: 13800,
        output_tokens: 180,
      },
      total_token_usage: {
        input_tokens: 29200,
        cached_input_tokens: 24800,
        output_tokens: 490,
        total_tokens: 29690,
      },
    },
  }),
  // Tests pass
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:35.000Z",
    payload: {
      type: "function_call",
      call_id: "call-test-1",
      name: "shell",
      arguments: JSON.stringify({ command: "npm test" }),
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:40.000Z",
    payload: {
      type: "function_call_output",
      call_id: "call-test-1",
      output: JSON.stringify({ exit_code: 0, output: "PASS tests/auth.test.ts (8 passed)" }),
    },
  }),
  JSON.stringify({
    type: "event_msg",
    timestamp: "2026-12-31T11:00:41.000Z",
    payload: {
      type: "token_count",
      last_token_usage: {
        input_tokens: 15800,
        cached_input_tokens: 14600,
        output_tokens: 160,
      },
      total_token_usage: {
        input_tokens: 45000,
        cached_input_tokens: 39400,
        output_tokens: 650,
        total_tokens: 45650,
      },
    },
  }),
  // Trailing edit after passing tests -> STALE_VERIFICATION + FAKE_DONE
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:50.000Z",
    payload: {
      type: "custom_tool_call",
      call_id: "call-patch-2",
      name: "apply_patch",
      input: { file_path: "src/auth/middleware.ts" },
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:51.000Z",
    payload: {
      type: "custom_tool_call_output",
      call_id: "call-patch-2",
      output: JSON.stringify({ exit_code: 0, output: "Patched src/auth/middleware.ts" }),
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-12-31T11:00:55.000Z",
    payload: {
      type: "message",
      role: "assistant",
      content: "Updated src/auth/middleware.ts. All tests and typecheck pass, ready to merge.",
    },
  }),
  JSON.stringify({
    type: "event_msg",
    timestamp: "2026-12-31T11:00:56.000Z",
    payload: {
      type: "token_count",
      last_token_usage: {
        input_tokens: 16100,
        cached_input_tokens: 15100,
        output_tokens: 140,
      },
      total_token_usage: {
        input_tokens: 61100,
        cached_input_tokens: 54500,
        output_tokens: 790,
        total_tokens: 61890,
      },
    },
  }),
];

const GEMINI_HEALTHY_OBJECT = {
  sessionId: "demo-gemini-healthy-verified",
  cwd: "/workspace/date-kit",
  gitBranch: "fix/iso-week",
  startTime: "2026-12-31T12:00:00.000Z",
  lastUpdated: "2026-12-31T12:01:20.000Z",
  messages: [
    {
      type: "user",
      timestamp: "2026-12-31T12:00:00.000Z",
      content: "Fix ISO week rollover in src/utils/date.ts and verify with vitest and typecheck.",
    },
    {
      type: "gemini",
      timestamp: "2026-12-31T12:00:15.000Z",
      model: "gemini-2.5-pro",
      tokens: {
        input: 18000,
        cached: 15500,
        output: 320,
        thoughts: 450,
      },
      toolCalls: [
        {
          id: "gc-read-1",
          name: "read_file",
          args: { file_path: "src/utils/date.ts" },
          status: "success",
          exitCode: 0,
          resultDisplay: "export function isoWeek(d: Date) { ... }",
        },
        {
          id: "gc-edit-1",
          name: "edit_file",
          args: { file_path: "src/utils/date.ts" },
          status: "success",
          exitCode: 0,
          resultDisplay: "Edited src/utils/date.ts",
        },
      ],
      content: "Applied the ISO week rollover fix in src/utils/date.ts.",
    },
    {
      type: "gemini",
      timestamp: "2026-12-31T12:00:45.000Z",
      model: "gemini-2.5-pro",
      tokens: {
        input: 18900,
        cached: 17600,
        output: 210,
        thoughts: 180,
      },
      toolCalls: [
        {
          id: "gc-test-1",
          name: "run_shell_command",
          args: { command: "vitest run" },
          status: "success",
          exitCode: 0,
          resultDisplay: "Test Files 4 passed (4)\nTests 28 passed (28)",
        },
        {
          id: "gc-tsc-1",
          name: "run_shell_command",
          args: { command: "npm run typecheck" },
          status: "success",
          exitCode: 0,
          resultDisplay: "Typecheck passed with 0 errors.",
        },
      ],
      content: "Updated src/utils/date.ts; vitest and typecheck both passed.",
    },
  ],
};

export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "cache-thrash-50x",
    label: "Cache Thrash & Retry Spiral (Claude Code)",
    format: "claude-code",
    summary:
      "Demonstrates 5m/1h ephemeral cache tiers, a 7-minute TTL expiration bust, a critical short-gap prefix invalidation, and a 3x failing test retry spiral.",
    rawContent: CLAUDE_CACHE_THRASH_LINES.join("\n"),
  },
  {
    id: "fake-done-unverified",
    label: "Fake Done & Ignored Failure (Codex CLI)",
    format: "codex-cli",
    summary:
      "Demonstrates Codex apply_patch edits, last_token_usage accounting, an unresolved typecheck failure, and a trailing edit after passing tests claimed as done.",
    rawContent: CODEX_FAKE_DONE_LINES.join("\n"),
  },
  {
    id: "healthy-verified",
    label: "Healthy Verified Run (Gemini CLI)",
    format: "gemini-cli",
    summary:
      "Demonstrates steady prompt-cache reuse, clean edit followed by passing vitest and typecheck runs, and an accurate completion summary.",
    rawContent: JSON.stringify(GEMINI_HEALTHY_OBJECT, null, 2),
  },
];
