import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerMicrovacGlobalPoliciesPromptSource } from "@paperclipai/shared/microvac/global-policies";

const { runChildProcess, ensureCommandResolvable, resolveCommandForLogs } = vi.hoisted(() => ({
  runChildProcess: vi.fn(async () => ({
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: JSON.stringify({
      type: "turn_end",
      message: {
        role: "assistant",
        content: "done",
        usage: { input: 10, output: 20, cacheRead: 0, cost: { total: 0.01 } },
      },
      toolResults: [],
    }),
    stderr: "",
    pid: 123,
    startedAt: new Date().toISOString(),
  })),
  ensureCommandResolvable: vi.fn(async () => undefined),
  resolveCommandForLogs: vi.fn(async () => "pi"),
}));

vi.mock("@paperclipai/adapter-utils/server-utils", async () => {
  const actual = await vi.importActual<typeof import("@paperclipai/adapter-utils/server-utils")>(
    "@paperclipai/adapter-utils/server-utils",
  );
  return {
    ...actual,
    ensureCommandResolvable,
    resolveCommandForLogs,
    runChildProcess,
  };
});

vi.mock("./models.js", async () => {
  const actual = await vi.importActual<typeof import("./models.js")>("./models.js");
  return {
    ...actual,
    ensurePiModelConfiguredAndAvailable: vi.fn(async () => [
      { id: "openai/gpt-5.4-mini", label: "openai/gpt-5.4-mini" },
    ]),
  };
});

import { execute } from "./execute.js";

describe("pi local prompt assembly: Microvac global policies", () => {
  const cleanupDirs: string[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    while (cleanupDirs.length > 0) {
      const dir = cleanupDirs.pop();
      if (!dir) continue;
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  async function runOnce(resumedSession: boolean) {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-pi-prompt-"));
    cleanupDirs.push(rootDir);
    const workspaceDir = path.join(rootDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });

    await execute({
      runId: "run-1",
      agent: {
        id: "agent-1",
        companyId: "company-1",
        name: "Pi Builder",
        adapterType: "pi_local",
        adapterConfig: {},
      },
      runtime: {
        sessionId: resumedSession ? "existing-session" : null,
        sessionParams: resumedSession ? { cwd: workspaceDir } : null,
        sessionDisplayId: null,
        taskKey: null,
      },
      config: {
        command: "pi",
        model: "openai/gpt-5.4-mini",
      },
      context: {
        paperclipWorkspace: { cwd: workspaceDir, source: "project_primary" },
        issueId: "issue-1",
      },
      onLog: async () => {},
    } as any);

    const call = runChildProcess.mock.calls[0] as unknown as [string, string, string[]] | undefined;
    const args = call?.[2] ?? [];
    return args[args.length - 1] ?? "";
  }

  it.each([false, true])(
    "prepends an enabled Microvac global policy before the agent's own instructions (resumed=%s)",
    async (resumedSession) => {
      const unregister = registerMicrovacGlobalPoliciesPromptSource(() => [
        { instructions: "CI is watched by a script, never by you.", enabled: true },
        { instructions: "Disabled policy text must not appear.", enabled: false },
      ]);
      try {
        const prompt = await runOnce(resumedSession);
        expect(prompt).toContain("CI is watched by a script, never by you.");
        expect(prompt).not.toContain("Disabled policy text must not appear.");
        expect(prompt.indexOf("CI is watched by a script")).toBe(0);
      } finally {
        unregister();
      }
    },
  );

  it("omits the block entirely when no policy source is registered", async () => {
    const prompt = await runOnce(false);
    expect(prompt).not.toContain("CI is watched by a script");
  });
});
