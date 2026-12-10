import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdapterExecutionContext } from "@paperclipai/adapter-utils";

import { execute } from "./execute.js";

const SESSION_ID = "local-model-policy-session";
const PROFILE = `model:
  default: claude-opus-5-5
  provider: anthropic
fallback_providers:
  - provider: openai-codex
    model: gpt-6.1-terra
model_aliases:
  gpt61-terra:
    model: gpt-6.1-terra
    provider: openai-codex
`;
const STDOUT = [
  { type: "system", subtype: "init", model: "x", session_id: "" },
  { type: "text", text: "OK" },
  { type: "result", session_id: SESSION_ID, exit_code: 0, text: "OK", tokens: { input: 1, output: 1, total: 2 } },
].map((event) => JSON.stringify(event)).join("\n");

describe("Hermes adapter model policy (fake hermes process, temp profile)", () => {
  let dir: string;
  let home: string;
  let command: string;
  let capturePath: string;
  let logs: string[];

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-hermes-model-"));
    home = path.join(dir, "profile");
    await fs.mkdir(home);
    await fs.writeFile(path.join(home, "config.yaml"), PROFILE, "utf8");
    command = path.join(dir, "hermes.cjs");
    capturePath = path.join(dir, "invocations.jsonl");
    await fs.writeFile(path.join(dir, "stdout.txt"), STDOUT, "utf8");
    await fs.writeFile(command, `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(process.env.CAPTURE_PATH, JSON.stringify({ args: process.argv.slice(2) }) + "\\n");
process.stdout.write(fs.readFileSync(process.env.FIXTURE_STDOUT_FILE, "utf8"));
`, { mode: 0o700 });
    logs = [];
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  /** The session record Hermes would leave: the model that really answered. */
  function recordSession(model: string, provider: string, fallbackActive = false): void {
    const db = new DatabaseSync(path.join(home, "state.db"));
    db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, model TEXT, billing_provider TEXT, model_config TEXT)");
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?)").run(
      SESSION_ID, model, provider,
      JSON.stringify({ gateway_runtime: { model, provider, fallback_active: fallbackActive } }),
    );
    db.close();
  }

  /** `allowedModels` in `config` is the agent's setting; `missionConfig` is what the issue adds on top. */
  function context(
    config: Record<string, unknown>,
    agentConfig: Record<string, unknown> = {},
    missionConfig: Record<string, unknown> = {},
  ): AdapterExecutionContext {
    const { allowedModels, ...runConfig } = config;
    const agentOwn = allowedModels === undefined ? agentConfig : { ...agentConfig, allowedModels };
    return {
      runId: "run-model",
      agent: { id: "agent-m", companyId: "company-m", name: "Hermes model", adapterType: "hermes_local", adapterConfig: agentOwn },
      runtime: { sessionId: null, sessionParams: null, sessionDisplayId: null, taskKey: "task-m" },
      config: {
        hermesCommand: command, cwd: dir, timeoutSec: 10, graceSec: 1,
        env: { CAPTURE_PATH: capturePath, FIXTURE_STDOUT_FILE: path.join(dir, "stdout.txt"), HERMES_HOME: home },
        ...agentOwn,
        ...runConfig,
        ...missionConfig,
      },
      context: { issueId: "task-m", paperclipTaskMarkdownAssignment: "Synthetic task." },
      onLog: async (_stream, chunk) => {
        logs.push(chunk);
      },
    } as AdapterExecutionContext;
  }

  async function invocations(): Promise<string[][]> {
    const raw = await fs.readFile(capturePath, "utf8").catch(() => "");
    return raw.trim() ? raw.trim().split("\n").map((line) => (JSON.parse(line) as { args: string[] }).args) : [];
  }

  function flag(args: string[], name: string): string | undefined {
    const at = args.indexOf(name);
    return at < 0 ? undefined : args[at + 1];
  }

  it("runs the mission model on its own session, without touching the profile", async () => {
    recordSession("gpt-6.1-terra", "openai-codex");
    const result = await execute(context(
      { model: "gpt-6.1-terra", provider: "openai-codex", allowedModels: ["openai-codex:gpt-6.1-terra", "anthropic:claude-opus-5-5"] },
      { model: "claude-opus-5-5", provider: "anthropic" },
    ));
    const [args] = await invocations();
    expect(flag(args, "-m")).toBe("gpt-6.1-terra");
    expect(flag(args, "--provider")).toBe("openai-codex");
    expect(result.errorCode).toBeUndefined();
    await expect(fs.readFile(path.join(home, "config.yaml"), "utf8")).resolves.toBe(PROFILE);
  });

  it("starts on the agent default when the mission model is not allowed, and says so", async () => {
    recordSession("claude-opus-5-5", "anthropic");
    // The server drops the agent's provider when an issue picks another model (modelScopedKeys).
    await execute(context(
      { allowedModels: ["anthropic:claude-opus-5-5"] },
      { model: "claude-opus-5-5", provider: "anthropic" },
      { model: "gpt-6.1-terra", provider: undefined },
    ));
    const [args] = await invocations();
    expect(flag(args, "-m")).toBe("claude-opus-5-5");
    expect(flag(args, "--provider")).toBe("anthropic");
    expect(logs.join("")).toContain(
      "[hermes] Warning: Falling back from the mission model gpt-6.1-terra to the agent default model anthropic:claude-opus-5-5.",
    );
  });

  it("matches the list through the profile's model aliases", async () => {
    recordSession("gpt-6.1-terra", "openai-codex");
    const result = await execute(context({ model: "gpt61-terra", allowedModels: ["openai-codex:gpt-6.1-terra"] }));
    const [args] = await invocations();
    expect(flag(args, "-m")).toBe("gpt61-terra");
    expect(result.errorCode).toBeUndefined();
  });

  it("stops before starting Hermes when no model is allowed", async () => {
    const result = await execute(context({ model: "gpt-6.1-terra", allowedModels: ["anthropic:claude-haiku-5"] }));
    expect(await invocations()).toEqual([]);
    expect(result).toMatchObject({ exitCode: null, errorCode: "hermes_model_not_allowed", errorFamily: "configuration" });
    expect(result.executionRecovery).toBeUndefined();
  });

  it("ignores an allowedModels a mission sets for itself", async () => {
    const result = await execute(context(
      { model: "gpt-6.1-terra", allowedModels: ["anthropic:claude-haiku-5"] },
      {},
      { allowedModels: "all" },
    ));
    expect(await invocations()).toEqual([]);
    expect(result.errorCode).toBe("hermes_model_not_allowed");
  });

  it("stops on an invalid allowedModels setting", async () => {
    const result = await execute(context({ model: "gpt-6.1-terra", allowedModels: { model: "x" } }));
    expect(await invocations()).toEqual([]);
    expect(result).toMatchObject({ errorCode: "hermes_model_policy_invalid", errorFamily: "configuration" });
  });

  it("stops when the list cannot be checked against an unreadable profile", async () => {
    await fs.writeFile(path.join(home, "config.yaml"), "model: [unclosed", "utf8");
    const result = await execute(context({ model: "gpt-6.1-terra", allowedModels: ["openai-codex:gpt-6.1-terra"] }));
    expect(await invocations()).toEqual([]);
    expect(result.errorCode).toBe("hermes_profile_unreadable");
  });

  it("fails a run Hermes moved to a forbidden fallback, once, without replay", async () => {
    recordSession("gpt-6.1-terra", "openai-codex", true);
    const result = await execute(context(
      { model: "claude-opus-5-5", provider: "anthropic", allowedModels: ["anthropic:claude-opus-5-5"] },
    ));
    expect(await invocations()).toHaveLength(1);
    expect(result.errorCode).toBe("hermes_model_not_allowed");
    expect(result.errorMessage).toBe(
      "Hermes fell back to openai-codex:gpt-6.1-terra, which is not in this agent's allowed models. The run fails and is not replayed.",
    );
    expect(result.executionRecovery).toBeUndefined();
    const text = logs.join("");
    expect(text).toContain("may still switch to openai-codex:gpt-6.1-terra mid-run");
    expect(text).toContain("Hermes fell back from anthropic:claude-opus-5-5 to openai-codex:gpt-6.1-terra during the run.");
  });

  it("only warns on a fallback when every model is allowed", async () => {
    recordSession("gpt-6.1-terra", "openai-codex", true);
    const result = await execute(context({ model: "claude-opus-5-5", provider: "anthropic" }));
    expect(result.errorCode).toBeUndefined();
    expect(logs.join("")).toContain("[hermes] Warning: Hermes fell back from anthropic:claude-opus-5-5 to openai-codex:gpt-6.1-terra during the run.");
  });

  it("keeps the configured model and arguments when every model is allowed", async () => {
    await execute(context({ model: "auto" }));
    const [args] = await invocations();
    expect(flag(args, "-m")).toBe("auto");
    expect(logs.join("")).toContain(`[hermes] Warning: Could not read the model session ${SESSION_ID} ran on`);
  });
});
