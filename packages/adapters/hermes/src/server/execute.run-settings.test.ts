/**
 * Run settings reach the Hermes CLI: the model and reasoning effort chosen
 * for an issue become `-m` and `--reasoning` arguments.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

// Mock the adapter-utils server-utils module that execute.ts imports from.
// We intercept runChildProcess so we can inspect its opts without spawning
// a real child process.
vi.mock("@paperclipai/adapter-utils/server-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@paperclipai/adapter-utils/server-utils")>();
  return {
    ...actual,
    runChildProcess: vi.fn(async () => ({
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdout: "",
      stderr: "",
    })),
  };
});

// Mock fs and path resolution to avoid real file reads in execute()
vi.mock("node:fs/promises", () => ({
  readFile: vi.fn(async () => ""),
  writeFile: vi.fn(async () => undefined),
  mkdir: vi.fn(async () => undefined),
  rm: vi.fn(async () => undefined),
  access: vi.fn(async () => undefined),
  readdir: vi.fn(async () => []),
  stat: vi.fn(async () => ({ isFile: () => true, isDirectory: () => false })),
}));

import { execute } from "./execute.js";
import * as serverUtils from "@paperclipai/adapter-utils/server-utils";

function makeCtx(overrides: Record<string, unknown> = {}) {
  const onSpawn = vi.fn(async () => undefined);
  return {
    ctx: {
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
    } satisfies Record<string, unknown>,
    onSpawn,
  };
}

function cliArgs(): string[] {
  return vi.mocked(serverUtils.runChildProcess).mock.calls.at(-1)![2] as string[];
}

function valueAfter(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

describe("hermes-local adapter run settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes the model and the reasoning effort to `hermes chat`", async () => {
    const { ctx } = makeCtx({ model: "anthropic/claude-sonnet-4", provider: "anthropic", reasoningEffort: "xhigh" });
    await execute(ctx as any);
    const args = cliArgs();
    expect(valueAfter(args, "-m")).toBe("anthropic/claude-sonnet-4");
    expect(valueAfter(args, "--reasoning")).toBe("xhigh");
    expect(args.filter((arg) => arg === "--reasoning")).toHaveLength(1);
  });

  it("lets the configured effort win over a reasoning flag in extraArgs", async () => {
    const { ctx } = makeCtx({ reasoningEffort: "low", extraArgs: ["--reasoning", "max", "--skills", "x"] });
    await execute(ctx as any);
    const args = cliArgs();
    expect(args.filter((arg) => arg === "--reasoning")).toHaveLength(1);
    expect(valueAfter(args, "--reasoning")).toBe("low");
    expect(valueAfter(args, "--skills")).toBe("x");
  });

  it("passes no --reasoning without an effort", async () => {
    const { ctx } = makeCtx({ model: "anthropic/claude-sonnet-4", provider: "anthropic" });
    await execute(ctx as any);
    expect(cliArgs()).not.toContain("--reasoning");
  });
});
