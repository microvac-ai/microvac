/**
 * A prompt built from a long issue history (full description + accumulated
 * comments) can exceed Linux's per-argv-string limit (MAX_ARG_STRLEN,
 * 128 KiB). Passing it as a `-q` argv argument then makes Node's spawn()
 * fail with E2BIG before the child process even starts (empty stdout/stderr
 * — see MON-1188, MON-736, MON-1128). Large prompts must go through a temp
 * file read by `--query-file` instead.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import fs from "node:fs/promises";

// Mock the adapter-utils server-utils module that execute.ts imports from.
// We intercept runChildProcess so we can inspect its argv without spawning
// a real child process, and so we can read the prompt file's content before
// execute() cleans it up.
let promptFileContentAtSpawn: string | undefined;
vi.mock("@paperclipai/adapter-utils/server-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@paperclipai/adapter-utils/server-utils")>();
  return {
    ...actual,
    runChildProcess: vi.fn(async (_runId: string, _cmd: string, args: string[]) => {
      const flagIndex = args.indexOf("--query-file");
      if (flagIndex >= 0) {
        const fsModule = await import("node:fs/promises");
        promptFileContentAtSpawn = await fsModule.readFile(args[flagIndex + 1]!, "utf8");
      }
      return {
        exitCode: 0,
        signal: null,
        timedOut: false,
        stdout: "",
        stderr: "",
      };
    }),
  };
});

import { execute } from "./execute.js";
import * as serverUtils from "@paperclipai/adapter-utils/server-utils";

function makeCtx(overrides: Record<string, unknown> = {}) {
  const onSpawn = vi.fn(async () => undefined);
  return {
    runId: "test-run-1",
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "Hermes",
      adapterType: "hermes_local",
      adapterConfig: {},
    },
    runtime: {
      sessionId: null,
      sessionParams: null,
      sessionDisplayId: null,
      taskKey: null,
    },
    config: {
      command: "/usr/bin/hermes",
      timeoutSec: 60,
      graceSec: 5,
      ...overrides,
    },
    context: {
      issueId: "issue-1",
      wakeReason: "manual",
      paperclipWake: null,
    },
    onLog: vi.fn(async () => undefined),
    onMeta: vi.fn(async () => undefined),
    onSpawn,
  } satisfies Record<string, unknown>;
}

function cliArgs(): string[] {
  return vi.mocked(serverUtils.runChildProcess).mock.calls.at(-1)![2] as string[];
}

describe("hermes-local adapter — oversized prompt argv (MON-1188)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes a small prompt as a -q argv argument (unchanged behavior)", async () => {
    const ctx = makeCtx({ taskBody: "short task body" });
    await execute(ctx as any);
    const args = cliArgs();
    expect(args).toContain("-q");
    expect(args).not.toContain("--query-file");
  });

  it("routes an oversized prompt through --query-file instead of argv", async () => {
    // 200 KiB issue task markdown (full description + accumulated comments,
    // exactly what selectPaperclipPromptSections assembles uncapped for a
    // fresh/assignment-shaped wake) clears the 128 KiB MAX_ARG_STRLEN Linux
    // imposes per argv string — this is what crashed spawn() with E2BIG for
    // Kōsuke (MON-736) and Sachi (MON-1128) once their issue history grew
    // long enough.
    const oversizedMarkdown = "x".repeat(200 * 1024);
    const ctx = makeCtx();
    (ctx.context as Record<string, unknown>).paperclipTaskMarkdown = oversizedMarkdown;
    await execute(ctx as any);
    const args = cliArgs();

    expect(args).not.toContain("-q");
    const flagIndex = args.indexOf("--query-file");
    expect(flagIndex).toBeGreaterThanOrEqual(0);

    const promptFilePath = args[flagIndex + 1]!;
    // Every argv string actually sent to spawn() must stay under the OS
    // per-argument limit — the regression this test guards against.
    for (const arg of args) {
      expect(Buffer.byteLength(arg, "utf8")).toBeLessThan(128 * 1024);
    }

    expect(promptFileContentAtSpawn).toContain(oversizedMarkdown);

    // The temp file (and its containing directory) must be cleaned up after
    // the run completes — no prompt-content litter left on disk.
    await expect(fs.readFile(promptFilePath, "utf8")).rejects.toThrow();
  });
});
