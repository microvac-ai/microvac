import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdapterExecutionContext } from "@paperclipai/adapter-utils";

import { execute, parseHermesOutput } from "./execute.js";

// Recorded with `hermes chat -q "liste les fichiers de /tmp" --format stream-json
// --source tool --yolo --max-turns 3`, then shortened (tool output, answer, ids).
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "__fixtures__");
const SESSION_ID = "local-0f3a9c2b7d1e4a6f8b5c0d2e9f1a3b7c";
const ANSWER = "/tmp contient 3 entrées : 1 dossier et 2 fichiers.\n\n- cache/\n- notes.txt\n- report.json";

async function fixture(name: string): Promise<string> {
  return fs.readFile(path.join(FIXTURES, name), "utf8");
}

describe("Hermes adapter on stream-json output (fake hermes process)", () => {
  let dir: string;
  let command: string;
  let capturePath: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-hermes-stream-"));
    command = path.join(dir, "hermes.cjs");
    capturePath = path.join(dir, "invocations.jsonl");
    await fs.writeFile(command, `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(process.env.CAPTURE_PATH, JSON.stringify({ args: process.argv.slice(2) }) + "\\n");
if (process.env.FIXTURE_STDOUT_FILE) process.stdout.write(fs.readFileSync(process.env.FIXTURE_STDOUT_FILE, "utf8"));
if (process.env.FIXTURE_STDERR) process.stderr.write(process.env.FIXTURE_STDERR);
process.exitCode = Number(process.env.FIXTURE_EXIT || "0");
`, { mode: 0o700 });
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function context(
    options: { stdoutFixture?: string; stdout?: string; stderr?: string; exit?: number; prevSessionId?: string } = {},
  ): Promise<AdapterExecutionContext> {
    let stdoutFile: string | undefined;
    if (options.stdoutFixture) stdoutFile = path.join(FIXTURES, options.stdoutFixture);
    if (options.stdout !== undefined) {
      stdoutFile = path.join(dir, "stdout.txt");
      await fs.writeFile(stdoutFile, options.stdout, "utf8");
    }
    return {
      runId: "run-stream",
      agent: {
        id: "agent-synthetic", companyId: "company-synthetic", name: "Hermes fixture",
        adapterType: "hermes_local", adapterConfig: {},
      },
      runtime: {
        sessionId: null,
        sessionParams: options.prevSessionId ? { sessionId: options.prevSessionId } : null,
        sessionDisplayId: null,
        taskKey: "task-synthetic",
      },
      config: {
        hermesCommand: command, provider: "openrouter", model: "fixture-model", cwd: dir,
        env: {
          CAPTURE_PATH: capturePath,
          ...(stdoutFile ? { FIXTURE_STDOUT_FILE: stdoutFile } : {}),
          ...(options.stderr ? { FIXTURE_STDERR: options.stderr } : {}),
          FIXTURE_EXIT: String(options.exit ?? 0),
        },
        timeoutSec: 10, graceSec: 1,
      },
      context: {
        issueId: "task-synthetic",
        paperclipTaskMarkdownAssignment: "Complete current synthetic task.",
        paperclipTaskMarkdownCompact: "Current synthetic task.",
      },
      onLog: async () => {},
    };
  }

  async function invocations(): Promise<string[][]> {
    const raw = await fs.readFile(capturePath, "utf8");
    return raw.trim().split("\n").map((line) => (JSON.parse(line) as { args: string[] }).args);
  }

  it("starts every hermes chat run with --format stream-json", async () => {
    await execute(await context({ stdoutFixture: "stream-json-success.jsonl" }));
    const [args] = await invocations();
    const at = args.indexOf("--format");
    expect(at).toBeGreaterThan(0);
    expect(args[at + 1]).toBe("stream-json");
  });

  it("keeps resuming the stored session with --resume", async () => {
    await execute(await context({ stdoutFixture: "stream-json-success.jsonl", prevSessionId: "prev-session-1" }));
    const [args] = await invocations();
    expect(args[args.indexOf("--resume") + 1]).toBe("prev-session-1");
    expect(args).toContain("stream-json");
  });

  it("posts the result event text as the answer and stores its session for the next run", async () => {
    const result = await execute(await context({
      stdoutFixture: "stream-json-success.jsonl",
      stderr: await fixture("stream-json-success.stderr.txt"),
    }));
    expect(result.exitCode).toBe(0);
    expect(result.errorMessage).toBeUndefined();
    expect(result.summary).toBe(ANSWER);
    expect(result.resultJson).toEqual({
      result: ANSWER,
      session_id: SESSION_ID,
      usage: { inputTokens: 36965, outputTokens: 1457, cachedInputTokens: 27718, cacheWriteTokens: 36959 },
      cost_usd: null,
    });
    expect(result.sessionParams).toEqual({ sessionId: SESSION_ID });
    expect(result.sessionDisplayId).toBe(SESSION_ID.slice(0, 16));
  });

  it("posts the same comment text as the text-mode output of the same answer", async () => {
    const streamed = await execute(await context({ stdoutFixture: "stream-json-success.jsonl" }));
    const textMode = await execute(await context({ stdout: `${ANSWER}\n\nsession_id: ${SESSION_ID}\n` }));
    expect(streamed.summary).toBe(textMode.summary);
    expect(streamed.resultJson?.result).toBe(textMode.resultJson?.result);
    expect(streamed.sessionParams).toEqual(textMode.sessionParams);
  });

  it("reports a failed run with the result error, exit code and session", async () => {
    const result = await execute(await context({ stdoutFixture: "stream-json-failure.jsonl", exit: 1 }));
    expect(result.exitCode).toBe(1);
    expect(result.errorMessage).toBe("Provider returned 529 overloaded");
    expect(result.summary).toBeUndefined();
    expect(result.resultJson?.result).toBe("");
    expect(result.sessionParams).toEqual({ sessionId: SESSION_ID });
  });

  it("keeps the stderr error lines first, as in text mode", async () => {
    const result = await execute(await context({
      stdoutFixture: "stream-json-failure.jsonl",
      stderr: "Traceback (most recent call last):\nRuntimeError: provider failed\n",
      exit: 1,
    }));
    expect(result.errorMessage).toBe("Traceback (most recent call last):\nRuntimeError: provider failed");
  });

  it("falls back to the generic exit message when nothing names the error", async () => {
    const result = await execute(await context({ stdout: "", exit: 3 }));
    expect(result.errorMessage).toBe("Hermes exited with code 3");
  });
});

describe("parseHermesOutput", () => {
  it("does not turn a partial stream (no result event) into an answer", async () => {
    const full = await fixture("stream-json-success.jsonl");
    const partial = full.split("\n").slice(0, 5).join("\n") + "\n";
    const parsed = parseHermesOutput(partial, "");
    expect(parsed.response).toBeUndefined();
    expect(parsed.sessionId).toBeUndefined();
  });

  it("ignores cost-like text inside streamed tool output", () => {
    const stdout = [
      JSON.stringify({ type: "tool_result", name: "terminal", output: "cost: $12.50", duration_ms: 1, is_error: false }),
      JSON.stringify({ type: "result", session_id: "s1", exit_code: 0, text: "done", tokens: { input: 0, output: 0 } }),
    ].join("\n");
    expect(parseHermesOutput(stdout, "").costUsd).toBeUndefined();
  });

  it("keeps scraping text output when Hermes emits no JSON (older Hermes)", () => {
    const parsed = parseHermesOutput("Fixture completed\n\nsession_id: abc123\n", "");
    expect(parsed).toMatchObject({ sessionId: "abc123", response: "Fixture completed" });
  });
});
