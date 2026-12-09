import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@paperclipai/adapter-utils/server-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@paperclipai/adapter-utils/server-utils")>();
  return {
    ...actual,
    runChildProcess: vi.fn(async () => ({ exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "" })),
  };
});

import * as serverUtils from "@paperclipai/adapter-utils/server-utils";
import { execute } from "./execute.js";
import { runSkillsDir } from "./microvac/run-skills-dir.js";

// ADR 0028: the run hands the agent's Microvac skills directory to Hermes
// through MICROVAC_SKILLS_DIR, and refuses a profile that would not read it.

let root: string;
let profile: string;
let source: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "microvac-hermes-run-env-"));
  profile = path.join(root, "profile");
  await fs.mkdir(path.join(profile, "skills"), { recursive: true });
  source = path.join(root, "skills", "complain");
  await fs.mkdir(source, { recursive: true });
  await fs.writeFile(path.join(source, "SKILL.md"), "# Complain\n", "utf8");
  vi.mocked(serverUtils.runChildProcess).mockClear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

function ctx() {
  return {
    runId: "run-1",
    agent: { id: "agent-1", companyId: "company-1", name: "Haruki", adapterType: "hermes_local", adapterConfig: {} },
    runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: null },
    config: {
      command: "/usr/bin/hermes",
      model: "anthropic/claude-sonnet-4",
      provider: "anthropic",
      timeoutSec: 60,
      graceSec: 5,
      env: { HERMES_HOME: profile },
      microvacAgentSkill: false,
      paperclipRuntimeSkills: [{ key: "company/complain", runtimeName: "complain", source }],
      paperclipSkillSync: { desiredSkills: ["company/complain"] },
    },
    context: { issueId: "issue-1", wakeReason: "manual", paperclipWake: null },
    onLog: vi.fn(async () => undefined),
    onMeta: vi.fn(async () => undefined),
  };
}

test("the run sets MICROVAC_SKILLS_DIR to the agent's skills directory", async () => {
  await fs.writeFile(path.join(profile, "config.yaml"), "skills:\n  external_dirs:\n    - ${MICROVAC_SKILLS_DIR}\n", "utf8");

  await execute(ctx() as never);

  const call = vi.mocked(serverUtils.runChildProcess).mock.calls.at(-1);
  const opts = call?.[3] as { env: Record<string, string> };
  expect(opts.env.MICROVAC_SKILLS_DIR).toBe(runSkillsDir("agent-1"));
  expect(await fs.realpath(path.join(runSkillsDir("agent-1"), "complain"))).toBe(await fs.realpath(source));
});

test("a profile that does not read MICROVAC_SKILLS_DIR stops the run with the config to add", async () => {
  const run = ctx();

  await expect(execute(run as never)).rejects.toThrow("does not read Microvac skills");

  expect(serverUtils.runChildProcess).not.toHaveBeenCalled();
  expect(run.onLog).toHaveBeenCalledWith("stderr", expect.stringContaining("${MICROVAC_SKILLS_DIR}"));
});
