import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@paperclipai/adapter-utils/server-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@paperclipai/adapter-utils/server-utils")>();
  return {
    ...actual,
    runChildProcess: vi.fn(async () => ({
      exitCode: 0,
      signal: null,
      timedOut: false,
      stdout: "done\n\nsession_id: guard-session\n",
      stderr: "",
      pid: 1,
      startedAt: new Date().toISOString(),
    })),
  };
});

import * as serverUtils from "@paperclipai/adapter-utils/server-utils";
import { HERMES_CLI } from "../shared/constants.js";
import { execute, HERMES_RUN_GUARD_SCRIPT, resolveHermesLaunch } from "./execute.js";

const present = () => true;

describe("Hermes run guard launch (ADR 0033)", () => {
  it("ships the guard and its turn control next to the adapter", () => {
    expect(HERMES_RUN_GUARD_SCRIPT).toMatch(/runtime\/hermes-run-guard\.py$/);
    expect(existsSync(HERMES_RUN_GUARD_SCRIPT)).toBe(true);
    expect(existsSync(HERMES_RUN_GUARD_SCRIPT.replace("hermes-run-guard.py", "hermes-turn-control.py"))).toBe(true);
  });

  it("runs hermes through the guard by default", () => {
    expect(resolveHermesLaunch({}, { platform: "linux", guardScript: "/x/guard.py", guardExists: present }))
      .toEqual({ command: "python3", prefixArgs: ["/x/guard.py"], realHermes: HERMES_CLI });
  });

  it("keeps a configured command as is, without the guard", () => {
    expect(resolveHermesLaunch({ hermesCommand: "/opt/wrapper" }, { platform: "linux", guardExists: present }))
      .toEqual({ command: "/opt/wrapper", prefixArgs: [], realHermes: null });
    expect(resolveHermesLaunch({ command: "/usr/bin/hermes" }, { platform: "linux", guardExists: present }))
      .toEqual({ command: "/usr/bin/hermes", prefixArgs: [], realHermes: null });
  });

  it("launches hermes directly when the guard is off, missing or unsupported", () => {
    const direct = { command: HERMES_CLI, prefixArgs: [], realHermes: null };
    expect(resolveHermesLaunch({ runGuard: false }, { platform: "linux", guardExists: present })).toEqual(direct);
    expect(resolveHermesLaunch({}, { platform: "win32", guardExists: present })).toEqual(direct);
    expect(resolveHermesLaunch({}, { platform: "linux", guardExists: () => false })).toEqual(direct);
  });

  it("execute hands the chat argv and the real Hermes CLI to the guard", async () => {
    await execute({
      runId: "run-guard",
      agent: { id: "agent-1", companyId: "company-1", name: "Guarded", adapterType: "hermes_local", adapterConfig: {} },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
      config: { timeoutSec: 60, graceSec: 5 },
      context: { issueId: "issue-1", wakeReason: "manual", paperclipWake: null },
      onLog: vi.fn(async () => undefined),
      onMeta: vi.fn(async () => undefined),
    } as any);
    const [, command, args, opts] = vi.mocked(serverUtils.runChildProcess).mock.calls.at(-1)!;
    if (process.platform === "win32") return;
    expect(command).toBe("python3");
    expect(args[0]).toBe(HERMES_RUN_GUARD_SCRIPT);
    expect(args[1]).toBe("chat");
    expect((opts as { env: Record<string, string> }).env.PAPERCLIP_REAL_HERMES).toBe(HERMES_CLI);
  });
});
