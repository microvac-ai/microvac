import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  ensureAdapterExecutionTargetCommandResolvable,
  ensureAdapterExecutionTargetRuntimeCommandInstalled,
  executeClaudeAcp,
  resolveAdapterExecutionTargetCommandForLogs,
  runAdapterExecutionTargetProcess,
} = vi.hoisted(() => ({
  ensureAdapterExecutionTargetCommandResolvable: vi.fn(async () => undefined),
  ensureAdapterExecutionTargetRuntimeCommandInstalled: vi.fn(async () => undefined),
  executeClaudeAcp: vi.fn(async () => {
    throw new Error("ACP must not be used on the inline CLI path under test");
  }),
  resolveAdapterExecutionTargetCommandForLogs: vi.fn(async () => "claude"),
  runAdapterExecutionTargetProcess: vi.fn(async () => ({
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: [
      JSON.stringify({ type: "system", subtype: "init", session_id: "11111111-1111-4111-8111-111111111111", model: "claude-sonnet" }),
      JSON.stringify({
        type: "assistant",
        session_id: "11111111-1111-4111-8111-111111111111",
        message: { content: [{ type: "text", text: "hello" }] },
      }),
      JSON.stringify({
        type: "result",
        session_id: "11111111-1111-4111-8111-111111111111",
        result: "hello",
        usage: { input_tokens: 1, cache_read_input_tokens: 0, output_tokens: 1 },
      }),
    ].join("\n"),
    stderr: "",
    pid: 123,
    startedAt: new Date().toISOString(),
  })),
}));

vi.mock("./acp.js", () => ({
  createClaudeAcpExecutor: () => executeClaudeAcp,
  resolveClaudeExecutionEngineForRun: async (ctx: { config: Record<string, unknown> }) =>
    ctx.config.engine === "cli"
      ? { engine: "cli", explicit: true }
      : ctx.config.engine === "acp"
      ? { engine: "acp", explicit: true }
      : { engine: "acp", explicit: false },
}));

vi.mock("@paperclipai/adapter-utils/execution-target", async () => {
  const actual = await vi.importActual<typeof import("@paperclipai/adapter-utils/execution-target")>(
    "@paperclipai/adapter-utils/execution-target",
  );
  return {
    ...actual,
    ensureAdapterExecutionTargetCommandResolvable,
    ensureAdapterExecutionTargetRuntimeCommandInstalled,
    resolveAdapterExecutionTargetCommandForLogs,
    runAdapterExecutionTargetProcess,
  };
});

import { execute } from "./execute.js";
import { registerMicrovacGlobalPoliciesPromptSource } from "@paperclipai/shared/microvac/global-policies";

describe("claude_local inline CLI prompt — Microvac global policies", () => {
  const cleanupDirs: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop();
      if (!dir) continue;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  async function buildContext(options: { config?: Record<string, unknown>; runtime?: Record<string, unknown> } = {}) {
    const { config = {}, runtime = {} } = options;
    const root = await mkdtemp(path.join(os.tmpdir(), "paperclip-claude-global-policies-"));
    cleanupDirs.push(root);
    const instructionsFilePath = path.join(root, "AGENTS.md");
    await writeFile(instructionsFilePath, "# Agent instructions\n");
    const onMeta = vi.fn(async (_meta: unknown) => undefined);
    return {
      ctx: {
        runId: "run-1",
        agent: {
          id: "agent-1",
          companyId: "company-1",
          name: "Claude Coder",
          adapterType: "claude_local",
          adapterConfig: {},
        },
        runtime: {
          sessionId: null,
          sessionParams: null,
          sessionDisplayId: null,
          taskKey: null,
          ...runtime,
        },
        config: {
          engine: "cli",
          model: "claude-opus-5",
          instructionsFilePath,
          ...config,
        },
        context: {},
        onLog: vi.fn(async () => {}),
        onMeta,
      },
      onMeta,
    };
  }

  it("prepends an enabled global policy before the inline agent instructions", async () => {
    const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [
      { instructions: "CI is watched by a script, never by you.", enabled: true },
      { instructions: "Disabled policy text must not appear.", enabled: false },
    ]);
    try {
      const { ctx, onMeta } = await buildContext();
      await execute(ctx as never);

      expect(onMeta).toHaveBeenCalledTimes(1);
      const meta = onMeta.mock.calls[0]?.[0] as { prompt: string; promptMetrics: Record<string, number> };
      expect(meta.prompt).toContain("CI is watched by a script, never by you.");
      expect(meta.prompt).not.toContain("Disabled policy text must not appear.");
      expect(meta.prompt.indexOf("CI is watched by a script")).toBeLessThan(
        meta.prompt.indexOf("Agent instructions for this run were loaded"),
      );
      expect(meta.promptMetrics.globalPoliciesChars).toBeGreaterThan(0);
    } finally {
      unregister();
    }
  });

  it("keeps the global policy block on a resumed turn", async () => {
    const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [
      { instructions: "CI is watched by a script, never by you.", enabled: true },
    ]);
    try {
      const { ctx, onMeta } = await buildContext({
        runtime: {
          sessionParams: { sessionId: "11111111-1111-4111-8111-111111111111" },
        },
      });
      await execute(ctx as never);

      expect(onMeta).toHaveBeenCalledTimes(1);
      const meta = onMeta.mock.calls[0]?.[0] as { prompt: string; commandArgs: string[] };
      expect(meta.commandArgs).toContain("--resume");
      expect(meta.prompt).toContain("CI is watched by a script, never by you.");
    } finally {
      unregister();
    }
  });
});
