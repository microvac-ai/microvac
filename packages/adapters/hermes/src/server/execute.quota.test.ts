import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdapterExecutionContext } from "@paperclipai/adapter-utils";

// The child process is faked: its stderr chunks reach onLog as runChildProcess
// streams them (a reading may be split across chunks), and the whole capture
// comes back in the result.
vi.mock("@paperclipai/adapter-utils/server-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@paperclipai/adapter-utils/server-utils")>();
  return { ...actual, runChildProcess: vi.fn() };
});

import * as serverUtils from "@paperclipai/adapter-utils/server-utils";
import { execute, parseHermesOutput } from "./execute.js";

// ADR 0041: the microvac-guard run hook prints one `MICROVAC_QUOTA` stderr line
// per phase; the adapter keeps the first start and the last end on the run.

const SESSION_ID = "20261221_100000_abcdef";

function snapshot(usedPercent: number, error: string | null = null) {
  return {
    version: 1,
    fetchedAt: "2026-12-21T10:00:00Z",
    accounts: [{
      provider: "openai-codex", identity: "codex:acct:user", plan: "Plus", error,
      windows: error ? [] : [{ key: "5h", label: "Session", windowSec: 18000, usedPercent, resetsAt: "2026-12-21T13:00:00Z" }],
    }],
  };
}

function quotaLine(phase: string, used: number, error: string | null = null): string {
  return `MICROVAC_QUOTA ${JSON.stringify({ phase, snapshot: snapshot(used, error) })}`;
}

describe("Hermes quota readings", () => {
  beforeEach(() => {
    vi.mocked(serverUtils.runChildProcess).mockReset();
  });

  function fakeRun(stderrLines: string[], captured?: string) {
    vi.mocked(serverUtils.runChildProcess).mockImplementation(async (_runId, _command, _args, opts) => {
      let stderr = "";
      for (const line of stderrLines) {
        const half = Math.floor(line.length / 2);
        for (const chunk of [line.slice(0, half), `${line.slice(half)}\n`]) {
          stderr += chunk;
          await opts.onLog("stderr", chunk);
        }
      }
      const stdout = `Fixture completed\n\nsession_id: ${SESSION_ID}\n`;
      await opts.onLog("stdout", stdout);
      return { exitCode: 0, signal: null, timedOut: false, stdout, stderr: captured ?? stderr, pid: 1, startedAt: null } as never;
    });
  }

  function context(logs: Array<[string, string]>): AdapterExecutionContext {
    return {
      runId: "run-quota",
      agent: {
        id: "agent-synthetic", companyId: "company-synthetic", name: "Hermes fixture",
        adapterType: "hermes_local", adapterConfig: {},
      },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: "task-synthetic" },
      config: { hermesCommand: "hermes", provider: "openrouter", model: "fixture-model", timeoutSec: 10, graceSec: 1 },
      context: {
        issueId: "task-synthetic",
        paperclipTaskMarkdownAssignment: "Complete current synthetic task.",
        paperclipTaskMarkdownCompact: "Current synthetic task.",
      },
      onLog: async (stream, chunk) => {
        logs.push([stream, chunk]);
      },
    };
  }

  it("saves the first start and the last end as resultJson.microvacQuota, out of the run log", async () => {
    fakeRun([
      quotaLine("start", 10),
      "Warning: something unrelated",
      quotaLine("start", 11),
      quotaLine("end", 20, "HTTPStatusError: HTTP 401 Unauthorized"),
      quotaLine("end", 25),
    ]);
    const logs: Array<[string, string]> = [];
    const result = await execute(context(logs));

    expect(result.resultJson?.microvacQuota).toEqual({ start: snapshot(10), end: snapshot(25) });
    expect(result.errorMessage).toBeUndefined();
    const shown = logs.map(([, chunk]) => chunk).join("");
    expect(shown).not.toContain("MICROVAC_QUOTA");
    expect(logs.filter(([stream]) => stream === "stderr").map(([, chunk]) => chunk).join("")).toContain("Warning: something unrelated");
  });

  it("reads the captured stderr when the stream gave no reading", async () => {
    fakeRun([], `${quotaLine("end", 30)}\n`);
    const result = await execute(context([]));
    expect(result.resultJson?.microvacQuota).toEqual({ end: snapshot(30) });
  });

  it("leaves microvacQuota out when the run printed no valid reading", async () => {
    fakeRun(["MICROVAC_QUOTA not-json", 'MICROVAC_QUOTA {"phase":"start","snapshot":{}}']);
    const result = await execute(context([]));
    expect(result.resultJson).not.toHaveProperty("microvacQuota");
    expect(result.resultJson?.session_id).toBe(SESSION_ID);
  });
});

describe("parseHermesOutput and quota lines", () => {
  it("never reads a quota line as an error, a session id or a cost", () => {
    const stderr = `${quotaLine("end", 5, "fetch failed: error 500, cost: $9")}\n`;
    const parsed = parseHermesOutput(`Done\n\nsession_id: ${SESSION_ID}\n`, stderr);
    expect(parsed.errorMessage).toBeUndefined();
    expect(parsed.costUsd).toBeUndefined();
    expect(parsed.sessionId).toBe(SESSION_ID);
  });

  it("still reports real error lines next to quota lines", () => {
    const parsed = parseHermesOutput("Done", `${quotaLine("start", 5)}\nError: provider failed\n`);
    expect(parsed.errorMessage).toBe("Error: provider failed");
  });
});
