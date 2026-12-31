import { describe, expect, test } from "vitest";
import { TraceParseError, detectFormat, parseTrace, parseTraceStream } from "../src/index.js";

interface Utf8TextEncoder {
  encode(input: string): Uint8Array;
}

function encodeUtf8(text: string): Uint8Array {
  const Ctor = (globalThis as unknown as { TextEncoder?: new () => Utf8TextEncoder }).TextEncoder;
  if (!Ctor) {
    throw new Error("TextEncoder is not available");
  }
  return new Ctor().encode(text);
}

function toByteChunks(text: string, chunkSizes: number[]): AsyncIterable<Uint8Array> {
  const bytes = encodeUtf8(text);
  return {
    async *[Symbol.asyncIterator]() {
      let offset = 0;
      let sizeIdx = 0;
      while (offset < bytes.length) {
        const size = chunkSizes[sizeIdx % chunkSizes.length] ?? 7;
        sizeIdx += 1;
        yield bytes.subarray(offset, Math.min(offset + size, bytes.length));
        offset += size;
      }
    },
  };
}

describe("trace adapters and auto-detection", () => {
  test("parses Claude Code JSONL with additive usage, 5m/1h cache tiers, tool_use/tool_result pairing, and subagent warning", async () => {
    const lines = [
      JSON.stringify({
        type: "user",
        sessionId: "sess-claude-001",
        cwd: "/Users/dev/project",
        gitBranch: "feat/cache",
        timestamp: "2026-12-31T10:00:00.000Z",
        message: {
          role: "user",
          content: "Fix auth.ts and run tests",
        },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "sess-claude-001",
        timestamp: "2026-12-31T10:00:05.000Z",
        message: {
          role: "assistant",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 120,
            cache_creation_input_tokens: 5000,
            cache_creation: {
              ephemeral_5m_input_tokens: 3000,
              ephemeral_1h_input_tokens: 2000,
            },
            cache_read_input_tokens: 14000,
            output_tokens: 350,
          },
          content: [
            {
              type: "tool_use",
              id: "tu_1",
              name: "Bash",
              input: { command: "npm test -- --token=sk-proj-secret1234567890123456" },
            },
            {
              type: "tool_use",
              id: "tu_2",
              name: "Edit",
              input: { file_path: "/Users/dev/project/src/auth.ts" },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        sessionId: "sess-claude-001",
        timestamp: "2026-12-31T10:00:08.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_1",
              is_error: false,
              exitCode: 0,
              content: "PASS all tests with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
            },
            {
              type: "tool_result",
              tool_use_id: "tu_2",
              is_error: false,
              content: "Updated file",
            },
          ],
        },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "sess-claude-001",
        timestamp: "2026-12-31T10:00:12.000Z",
        message: {
          role: "assistant",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 50,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 19000,
            output_tokens: 90,
          },
          content: [
            {
              type: "text",
              text: "Done! Updated auth.ts with token ghp_1234567890abcdef1234567890abcdef1234 removed.",
            },
          ],
        },
      }),
    ].join("\n");

    expect(detectFormat(lines)).toBe("claude-code");

    const session = await parseTrace(lines, {
      sourceLabel: "claude.jsonl",
      subagentSessionIds: ["sub-a", "sub-b"],
    });

    expect(session.format).toBe("claude-code");
    expect(session.id).toBe("sess-claude-001");
    expect(session.gitBranch).toBe("feat/cache");
    expect(session.cwd).toBe("~/project");
    expect(session.startedAt).toBe("2026-12-31T10:00:00.000Z");
    expect(session.endedAt).toBe("2026-12-31T10:00:12.000Z");
    expect(session.subagentSessionIds).toEqual(["sub-a", "sub-b"]);
    expect(session.parseWarnings.some((w) => w.reason.includes("subagent"))).toBe(true);

    const assistantTurn = session.turns[1];
    expect(assistantTurn?.role).toBe("assistant");
    expect(assistantTurn?.usage).toEqual({
      uncachedInput: 120,
      cacheWrite: 5000,
      cacheWrite5m: 3000,
      cacheWrite1h: 2000,
      cacheRead: 14000,
      totalInput: 19120,
      output: 350,
      providerAccounting: "additive",
    });

    // Preserves intra-turn emission order: Bash (verify) before Edit
    expect(assistantTurn?.toolCalls.map((t) => t.id)).toEqual(["tu_1", "tu_2"]);
    expect(assistantTurn?.toolCalls[0]?.kind).toBe("shell");
    expect(assistantTurn?.toolCalls[0]?.rawCommand).not.toContain("sk-proj-secret1234567890123456");
    expect(assistantTurn?.toolCalls[0]?.rawCommand).toContain("[REDACTED]");
    expect(assistantTurn?.toolCalls[1]?.kind).toBe("edit");
    expect(assistantTurn?.toolCalls[1]?.targetPaths).toEqual(["src/auth.ts"]);

    expect(assistantTurn?.toolOutcomes).toHaveLength(2);
    expect(assistantTurn?.toolOutcomes[0]?.invocationId).toBe("tu_1");
    expect(assistantTurn?.toolOutcomes[0]?.status).toBe("pass");
    expect(assistantTurn?.toolOutcomes[0]?.exitCode).toBe(0);
    expect(assistantTurn?.toolOutcomes[0]?.redactedSnippet).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(assistantTurn?.toolOutcomes[1]?.invocationId).toBe("tu_2");
    expect(assistantTurn?.toolOutcomes[1]?.status).toBe("unknown");

    const finalTurn = session.turns[2];
    expect(finalTurn?.textSummary).not.toContain("ghp_1234567890abcdef1234567890abcdef1234");
    expect(finalTurn?.textSummary).toContain("[REDACTED]");
  });

  test("parses Codex CLI JSONL using strictly last_token_usage and records compaction events", async () => {
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-12-31T11:00:00.000Z",
        payload: {
          id: "codex-sess-99",
          cwd: "/home/alice/repo",
          model: "gpt-5.3-codex",
          git: { branch: "main" },
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-31T11:00:02.000Z",
        payload: {
          type: "custom_tool_call",
          call_id: "call_1",
          name: "apply_patch",
          input: "*** Begin Patch\n*** Update File: src/app.ts\n@@\n-a\n+b\n*** End Patch",
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-31T11:00:03.000Z",
        payload: {
          type: "custom_tool_call_output",
          call_id: "call_1",
          output: JSON.stringify({ output: "Success", metadata: { exit_code: 0 } }),
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-31T11:00:04.000Z",
        payload: {
          type: "token_count",
          total_token_usage: {
            input_tokens: 999999,
            cached_input_tokens: 888888,
            output_tokens: 777777,
          },
          last_token_usage: {
            input_tokens: 10000,
            cached_input_tokens: 8000,
            output_tokens: 250,
          },
        },
      }),
      JSON.stringify({
        type: "compacted",
        timestamp: "2026-12-31T11:01:00.000Z",
        payload: {
          message: "Context compacted",
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-31T11:01:05.000Z",
        payload: {
          type: "function_call",
          call_id: "call_2",
          name: "shell_command",
          arguments: JSON.stringify({ command: "npm test" }),
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-31T11:01:10.000Z",
        payload: {
          type: "function_call_output",
          call_id: "call_2",
          output: JSON.stringify({ output: "1 failed", metadata: { exit_code: 1 } }),
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-31T11:01:11.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 555555,
              cached_input_tokens: 444444,
              output_tokens: 333333,
            },
            last_token_usage: {
              input_tokens: 4000,
              cached_input_tokens: 500,
              output_tokens: 120,
            },
          },
        },
      }),
    ].join("\n");

    expect(detectFormat(lines)).toBe("codex-cli");

    const session = await parseTrace(lines, { sourceLabel: "rollout.jsonl" });
    expect(session.format).toBe("codex-cli");
    expect(session.id).toBe("codex-sess-99");
    expect(session.gitBranch).toBe("main");
    expect(session.parseWarnings).toHaveLength(0);

    const firstAssistant = session.turns[0];
    expect(firstAssistant?.role).toBe("assistant");
    expect(firstAssistant?.model).toBe("gpt-5.3-codex");
    expect(firstAssistant?.usage).toEqual({
      uncachedInput: 2000,
      cacheRead: 8000,
      cacheWrite: 0,
      totalInput: 10000,
      output: 250,
      providerAccounting: "inclusive-cached",
    });
    expect(firstAssistant?.toolCalls[0]?.kind).toBe("edit");
    expect(firstAssistant?.toolCalls[0]?.targetPaths).toEqual(["src/app.ts"]);
    expect(firstAssistant?.toolOutcomes[0]?.status).toBe("pass");
    expect(firstAssistant?.toolOutcomes[0]?.exitCode).toBe(0);

    const compactionTurn = session.turns[1];
    expect(compactionTurn?.role).toBe("compaction");
    expect(compactionTurn?.isCompaction).toBe(true);

    const secondAssistant = session.turns[2];
    expect(secondAssistant?.usage).toEqual({
      uncachedInput: 3500,
      cacheRead: 500,
      cacheWrite: 0,
      totalInput: 4000,
      output: 120,
      providerAccounting: "inclusive-cached",
    });
    expect(secondAssistant?.toolCalls[0]?.rawCommand).toBe("npm test");
    expect(secondAssistant?.toolOutcomes[0]?.status).toBe("fail");
    expect(secondAssistant?.toolOutcomes[0]?.exitCode).toBe(1);
  });

  test("parses Gemini CLI JSON with inclusive-cached usage, thoughts, and toolCalls", async () => {
    const payload = JSON.stringify({
      sessionId: "gem-session-42",
      startTime: "2026-12-31T12:00:00.000Z",
      lastUpdated: "2026-12-31T12:02:00.000Z",
      cwd: "/Users/samarth/work/app",
      messages: [
        {
          id: "m1",
          type: "user",
          timestamp: "2026-12-31T12:00:00.000Z",
          content: "Update util.ts and run vitest",
        },
        {
          id: "m2",
          type: "gemini",
          model: "gemini-2.5-pro",
          timestamp: "2026-12-31T12:01:00.000Z",
          content: "Updated util.ts and ran tests.",
          tokens: {
            input: 12000,
            cached: 9000,
            output: 400,
            thoughts: 650,
            total: 13050,
          },
          toolCalls: [
            {
              id: "g_1",
              name: "edit_file",
              args: { path: "/Users/samarth/work/app/src/util.ts" },
              status: "success",
              exitCode: 0,
              result: "ok",
            },
            {
              id: "g_2",
              name: "run_shell_command",
              args: { command: "npx vitest run" },
              status: "error",
              exitCode: 1,
              result: "FAIL src/util.test.ts",
            },
          ],
        },
      ],
    });

    expect(detectFormat(payload)).toBe("gemini-cli");

    const session = await parseTrace(payload, { sourceLabel: "session-42.json" });
    expect(session.format).toBe("gemini-cli");
    expect(session.id).toBe("gem-session-42");
    expect(session.parseWarnings).toHaveLength(0);
    expect(session.turns).toHaveLength(2);

    const gemTurn = session.turns[1];
    expect(gemTurn?.role).toBe("assistant");
    expect(gemTurn?.model).toBe("gemini-2.5-pro");
    expect(gemTurn?.usage).toEqual({
      uncachedInput: 3000,
      cacheRead: 9000,
      cacheWrite: 0,
      thoughts: 650,
      totalInput: 12000,
      output: 400,
      providerAccounting: "inclusive-cached",
    });
    expect(gemTurn?.toolCalls.map((t) => t.name)).toEqual(["edit_file", "run_shell_command"]);
    expect(gemTurn?.toolCalls[0]?.targetPaths).toEqual(["src/util.ts"]);
    expect(gemTurn?.toolOutcomes[0]?.status).toBe("pass");
    expect(gemTurn?.toolOutcomes[1]?.status).toBe("fail");
    expect(gemTurn?.toolOutcomes[1]?.exitCode).toBe(1);
    expect(gemTurn?.toolOutcomes[1]?.isError).toBe(true);
  });

  test("handles Windows CRLF, UTF-8 BOM, and backslash paths cleanly without warnings", async () => {
    const raw =
      "\uFEFF" +
      [
        JSON.stringify({
          type: "assistant",
          sessionId: "win-sess-1",
          cwd: "C:\\Users\\dev\\app",
          timestamp: "2026-12-31T13:00:00.000Z",
          message: {
            role: "assistant",
            model: "claude-sonnet-4-6",
            usage: {
              input_tokens: 100,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 2000,
              output_tokens: 50,
            },
            content: [
              {
                type: "tool_use",
                id: "w1",
                name: "Edit",
                input: { file_path: "C:\\Users\\dev\\app\\src\\main.ts" },
              },
              {
                type: "tool_use",
                id: "w2",
                name: "Read",
                input: { file_path: "C:\\Users\\dev\\other\\notes.ts" },
              },
            ],
          },
        }),
      ].join("\r\n") +
      "\r\n";

    expect(detectFormat(raw)).toBe("claude-code");
    const session = await parseTrace(raw, { sourceLabel: "win.jsonl" });

    expect(session.parseWarnings).toEqual([]);
    expect(session.cwd).toBe("~/app");
    expect(session.turns[0]?.toolCalls[0]?.targetPaths).toEqual(["src/main.ts"]);
    expect(session.turns[0]?.toolCalls[1]?.targetPaths).toEqual(["~/other/notes.ts"]);
  });

  test("clamps uncachedInput to 0 when cached_input_tokens exceeds input_tokens", async () => {
    const codexLines = [
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-31T14:00:00.000Z",
        payload: {
          type: "token_count",
          last_token_usage: {
            input_tokens: 500,
            cached_input_tokens: 1200,
            output_tokens: 80,
          },
        },
      }),
    ].join("\n");

    const codexSession = await parseTrace(codexLines);
    expect(codexSession.turns[0]?.usage?.uncachedInput).toBe(0);
    expect(codexSession.turns[0]?.usage?.cacheRead).toBe(1200);
    expect(codexSession.turns[0]?.usage?.totalInput).toBe(1200);

    const geminiJson = JSON.stringify({
      sessionId: "gem-clamp",
      messages: [
        {
          type: "gemini",
          tokens: { input: 300, cached: 900, output: 20 },
          content: "ok",
        },
      ],
    });
    const geminiSession = await parseTrace(geminiJson);
    expect(geminiSession.turns[0]?.usage?.uncachedInput).toBe(0);
    expect(geminiSession.turns[0]?.usage?.cacheRead).toBe(900);
    expect(geminiSession.turns[0]?.usage?.totalInput).toBe(900);
  });

  test("skips truncated trailing JSONL line and records 1-based line warning without crashing", async () => {
    const lines = [
      JSON.stringify({
        type: "user",
        sessionId: "trunc-1",
        timestamp: "2026-12-31T15:00:00.000Z",
        message: { role: "user", content: "Hello" },
      }),
      '{"type":"assistant","sessionId":"trunc-1","message":{"role":"assistant"',
    ].join("\n");

    const session = await parseTrace(lines);
    expect(session.id).toBe("trunc-1");
    expect(session.turns).toHaveLength(1);
    expect(session.parseWarnings).toHaveLength(1);
    expect(session.parseWarnings[0]?.line).toBe(2);

    expect(detectFormat("not valid trace data at all\nstill garbage")).toBeNull();
    await expect(parseTrace("not valid trace data at all")).rejects.toThrow(TraceParseError);
    await expect(parseTrace('{"broken":', { format: "claude-code" })).rejects.toThrow(
      TraceParseError,
    );
  });

  test("streams UTF-8 chunks split mid-character and mid-line via parseTraceStream", async () => {
    const content =
      "\uFEFF" +
      [
        JSON.stringify({
          type: "user",
          sessionId: "stream-utf8",
          timestamp: "2026-12-31T16:00:00.000Z",
          message: { role: "user", content: "Check emoji 🚀 and CJK テスト — em-dash" },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: "stream-utf8",
          timestamp: "2026-12-31T16:00:05.000Z",
          message: {
            role: "assistant",
            model: "claude-sonnet-4-6",
            usage: {
              input_tokens: 40,
              cache_creation_input_tokens: 100,
              cache_read_input_tokens: 500,
              output_tokens: 25,
            },
            content: [{ type: "text", text: "Verified 🚀 テスト — done." }],
          },
        }),
      ].join("\r\n") +
      "\r\n";

    // Tiny prime chunk sizes force splits mid-BOM, mid-UTF8 code point, and mid-CRLF
    const session = await parseTraceStream(toByteChunks(content, [1, 2, 3, 5, 7]), {
      sourceLabel: "stream.jsonl",
    });

    expect(session.format).toBe("claude-code");
    expect(session.id).toBe("stream-utf8");
    expect(session.parseWarnings).toEqual([]);
    expect(session.turns).toHaveLength(2);
    expect(session.turns[0]?.textSummary).toBe("Check emoji 🚀 and CJK テスト — em-dash");
    expect(session.turns[1]?.textSummary).toBe("Verified 🚀 テスト — done.");
    expect(session.turns[1]?.usage?.totalInput).toBe(640);
  });

  test("dedupes Claude Code usage across split assistant blocks sharing message.id while preserving toolCalls", async () => {
    const lines = [
      JSON.stringify({
        type: "assistant",
        sessionId: "claude-dedupe-1",
        timestamp: "2026-12-31T17:00:00.000Z",
        message: {
          id: "msg_1",
          role: "assistant",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 5000,
            output_tokens: 20,
          },
          content: [{ type: "text", text: "Let me run the tests." }],
        },
      }),
      JSON.stringify({
        type: "assistant",
        sessionId: "claude-dedupe-1",
        timestamp: "2026-12-31T17:00:01.000Z",
        message: {
          id: "msg_1",
          role: "assistant",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 100,
            cache_creation_input_tokens: 1000,
            cache_read_input_tokens: 5000,
            output_tokens: 65,
          },
          content: [
            {
              type: "tool_use",
              id: "tu_split_1",
              name: "Bash",
              input: { command: "npm test" },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        sessionId: "claude-dedupe-1",
        timestamp: "2026-12-31T17:00:02.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_split_1",
              is_error: false,
              exitCode: 0,
              content: "PASS",
            },
          ],
        },
      }),
    ].join("\n");

    const session = await parseTrace(lines);
    expect(session.parseWarnings).toEqual([]);
    expect(session.turns).toHaveLength(1);
    expect(session.turns[0]?.usage).toEqual({
      uncachedInput: 100,
      cacheWrite: 1000,
      cacheRead: 5000,
      totalInput: 6100,
      output: 65,
      providerAccounting: "additive",
    });
    expect(session.turns[0]?.textSummary).toBe("Let me run the tests.");
    expect(session.turns[0]?.toolCalls.map((t) => t.id)).toEqual(["tu_split_1"]);
    expect(session.turns[0]?.toolOutcomes[0]?.status).toBe("pass");
  });

  test("skips consecutive Codex CLI token_count events with unchanged total_token_usage", async () => {
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-12-31T18:00:00.000Z",
        payload: { id: "codex-dedupe-1", model: "gpt-5.3-codex" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-31T18:00:01.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 10000,
              cached_input_tokens: 8000,
              output_tokens: 200,
            },
            last_token_usage: {
              input_tokens: 10000,
              cached_input_tokens: 8000,
              output_tokens: 200,
            },
          },
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-12-31T18:00:02.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 10000,
              cached_input_tokens: 8000,
              output_tokens: 200,
            },
            last_token_usage: {
              input_tokens: 10000,
              cached_input_tokens: 8000,
              output_tokens: 200,
            },
          },
        },
      }),
    ].join("\n");

    const session = await parseTrace(lines);
    expect(session.parseWarnings).toEqual([]);
    expect(session.turns).toHaveLength(1);
    expect(session.turns[0]?.usage?.totalInput).toBe(10000);
    expect(session.turns[0]?.usage?.output).toBe(200);
  });

  test("silently ignores known-benign Claude Code record types with zero parse warnings", async () => {
    const lines = [
      JSON.stringify({
        type: "file-history-snapshot",
        sessionId: "claude-benign-1",
        snapshot: {},
      }),
      JSON.stringify({
        type: "queue-operation",
        sessionId: "claude-benign-1",
        operation: "dequeue",
      }),
      JSON.stringify({
        type: "attachment",
        sessionId: "claude-benign-1",
        name: "notes.txt",
      }),
      JSON.stringify({
        type: "last-prompt",
        sessionId: "claude-benign-1",
        prompt: "hi",
      }),
      JSON.stringify({
        type: "user",
        sessionId: "claude-benign-1",
        timestamp: "2026-12-31T19:00:00.000Z",
        message: { role: "user", content: "Hello" },
      }),
    ].join("\n");

    const session = await parseTrace(lines);
    expect(session.format).toBe("claude-code");
    expect(session.parseWarnings).toEqual([]);
    expect(session.turns).toHaveLength(1);
  });

  test("extracts outcome status before snippet truncation across Claude Code, Codex CLI, and Gemini CLI", async () => {
    const longOutputWithExitZero = `${"x".repeat(300)}\nExit code: 0`;

    // (a) Claude Code: marker past char 240 produces identical status: "pass" with includeSnippets false and true
    const claudeLines = [
      JSON.stringify({
        type: "assistant",
        sessionId: "claude-long-1",
        timestamp: "2026-12-31T20:00:00.000Z",
        message: {
          role: "assistant",
          model: "claude-sonnet-4-6",
          content: [
            { type: "tool_use", id: "tu_long", name: "Bash", input: { command: "vitest run" } },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        sessionId: "claude-long-1",
        timestamp: "2026-12-31T20:00:02.000Z",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_long",
              is_error: false,
              content: longOutputWithExitZero,
            },
          ],
        },
      }),
    ].join("\n");

    const claudeShort = await parseTrace(claudeLines, { includeSnippets: false });
    const claudeLong = await parseTrace(claudeLines, { includeSnippets: true });
    expect(claudeShort.turns[0]?.toolOutcomes[0]?.status).toBe("pass");
    expect(claudeLong.turns[0]?.toolOutcomes[0]?.status).toBe("pass");
    expect(claudeShort.turns[0]?.toolOutcomes[0]?.redactedSnippet?.length).toBeLessThanOrEqual(240);

    // (b) Codex CLI: "Process exited with code 0" past char 240 -> "pass"
    const codexLines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-12-31T20:01:00.000Z",
        payload: { id: "codex-long-1", model: "gpt-5.3-codex" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-31T20:01:01.000Z",
        payload: {
          type: "function_call",
          call_id: "c_long",
          name: "exec_command",
          arguments: JSON.stringify({ cmd: "npm test" }),
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-31T20:01:02.000Z",
        payload: {
          type: "function_call_output",
          call_id: "c_long",
          output: `${"x".repeat(300)}\nProcess exited with code 0`,
        },
      }),
    ].join("\n");

    const codexSession = await parseTrace(codexLines, { includeSnippets: false });
    expect(codexSession.turns[0]?.toolOutcomes[0]?.status).toBe("pass");

    // (c) Gemini CLI: resultDisplay without marker + result containing "Exit Code: 0" -> "pass"
    const geminiJson = JSON.stringify({
      sessionId: "gem-long-1",
      messages: [
        {
          type: "gemini",
          model: "gemini-2.5-pro",
          timestamp: "2026-12-31T20:02:00.000Z",
          content: "Ran tests.",
          toolCalls: [
            {
              id: "g_long",
              name: "run_shell_command",
              args: { command: "vitest run" },
              status: "success",
              resultDisplay: "Test run finished.",
              result: [
                {
                  functionResponse: {
                    response: {
                      output: `${"x".repeat(300)}\nExit Code: 0`,
                    },
                  },
                },
              ],
            },
            {
              id: "g_ambig",
              name: "run_shell_command",
              args: { command: "vitest run" },
              status: "success",
              resultDisplay: "Completed without exit code marker.",
            },
          ],
        },
      ],
    });

    const geminiSession = await parseTrace(geminiJson, { includeSnippets: false });
    expect(geminiSession.turns[0]?.toolOutcomes[0]?.status).toBe("pass");
    expect(geminiSession.turns[0]?.toolOutcomes[1]?.status).toBe("unknown");
  });
});
