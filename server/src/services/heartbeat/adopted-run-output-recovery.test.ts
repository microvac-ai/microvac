import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_EXCERPT_BYTES } from "../../adapters/utils.js";
import {
  ADOPTED_RUN_REPLY_TRUNCATION_NOTE,
  adoptedRunChildEnv,
  extractAdoptedRunOutput,
  readRecoveredAdoptedRunOutcome,
  resolveRunSpoolDir,
} from "./adopted-run-output-recovery.js";

describe("resolveRunSpoolDir", () => {
  it("matches the run-slot wrapper default under HOME", () => {
    expect(resolveRunSpoolDir({ HOME: "/home/agent" })).toBe("/home/agent/.paperclip/run-slots/orphaned-output");
  });

  it("nests the spool under PAPERCLIP_RUN_SLOT_LOCK_DIR", () => {
    expect(resolveRunSpoolDir({ HOME: "/home/agent", PAPERCLIP_RUN_SLOT_LOCK_DIR: "/srv/slots" }))
      .toBe("/srv/slots/orphaned-output");
  });

  it("prefers PAPERCLIP_RUN_SPOOL_DIR over the lock directory", () => {
    expect(resolveRunSpoolDir({ PAPERCLIP_RUN_SPOOL_DIR: "/srv/spool", PAPERCLIP_RUN_SLOT_LOCK_DIR: "/srv/slots" }))
      .toBe("/srv/spool");
  });
});

describe("adoptedRunChildEnv", () => {
  it("overlays the agent's plain adapter env on the server env, like the adapter's child", () => {
    expect(adoptedRunChildEnv({ HOME: "/home/server", PAPERCLIP_RUN_SLOT_LOCK_DIR: "/srv/slots" }, {
      env: {
        PAPERCLIP_RUN_SLOT_LOCK_DIR: "/agent/slots",
        HOME: { type: "plain", value: "/home/agent" },
        PAPERCLIP_RUN_SPOOL_DIR: { type: "secret_ref", secretId: randomUUID() },
      },
    })).toEqual({ HOME: "/home/agent", PAPERCLIP_RUN_SLOT_LOCK_DIR: "/agent/slots" });
  });

  it("keeps the server env without an adapter env", () => {
    expect(adoptedRunChildEnv({ HOME: "/home/server" }, { env: "nope" })).toEqual({ HOME: "/home/server" });
    expect(adoptedRunChildEnv({ HOME: "/home/server" }, null)).toEqual({ HOME: "/home/server" });
  });
});

describe("readRecoveredAdoptedRunOutcome", () => {
  let spoolDir: string;
  const runId = randomUUID();
  const write = (name: string, content: string) => writeFile(path.join(spoolDir, `${runId}.${name}`), content);
  const sentinel = (value: Record<string, unknown>) => write("exit.json", JSON.stringify(value));

  beforeEach(async () => { spoolDir = await mkdtemp(path.join(os.tmpdir(), "adopted-run-spool-")); });
  afterEach(async () => { await rm(spoolDir, { recursive: true, force: true }); });

  it("returns null without a sentinel, even when output was spooled", async () => {
    await write("stdout.log", "Done.\n");
    expect(await readRecoveredAdoptedRunOutcome(runId, spoolDir)).toBeNull();
  });

  it("returns the exit code and the spooled output", async () => {
    await sentinel({ runId, exitCode: 0, finishedAt: "2026-12-04T10:00:00.123456+00:00" });
    await write("stdout.log", "Done.\n");
    await write("stderr.log", "warning\n");
    expect(await readRecoveredAdoptedRunOutcome(runId, spoolDir)).toEqual({
      exitCode: 0,
      finishedAt: new Date("2026-12-04T10:00:00.123Z"),
      stdout: "Done.\n",
      stderr: "warning\n",
    });
  });

  it("reads missing spool files as empty output", async () => {
    await sentinel({ runId, exitCode: 3, finishedAt: "2026-12-04T10:00:00+00:00" });
    expect(await readRecoveredAdoptedRunOutcome(runId, spoolDir)).toMatchObject({ exitCode: 3, stdout: "", stderr: "" });
  });

  it.each([
    ["malformed JSON", "{"],
    ["a non-object", "[]"],
    ["a non-numeric exit code", JSON.stringify({ runId, exitCode: "0", finishedAt: "2026-12-04T10:00:00+00:00" })],
    ["a non-finite exit code", `{"runId": "${runId}", "exitCode": NaN, "finishedAt": "2026-12-04T10:00:00+00:00"}`],
    ["another run's id", JSON.stringify({ runId: randomUUID(), exitCode: 0, finishedAt: "2026-12-04T10:00:00+00:00" })],
    ["no run id", JSON.stringify({ exitCode: 0, finishedAt: "2026-12-04T10:00:00+00:00" })],
    ["an unreadable completion time", JSON.stringify({ runId, exitCode: 0, finishedAt: "yesterday" })],
  ])("returns null for a sentinel with %s", async (_label, content) => {
    await write("exit.json", content);
    await write("stdout.log", "Done.\n");
    expect(await readRecoveredAdoptedRunOutcome(runId, spoolDir)).toBeNull();
  });

  it("never reads outside the spool directory", async () => {
    expect(await readRecoveredAdoptedRunOutcome(`../${runId}`, spoolDir)).toBeNull();
  });
});

describe("extractAdoptedRunOutput", () => {
  const adapter = (reply: string | null, sessionId: string | null = null) => ({
    parseRunOutput: () => ({ reply, sessionId }),
  });

  it("returns the adapter's reply and session id", () => {
    expect(extractAdoptedRunOutput("raw", adapter(" The fix is merged. ", " 20261204_abc ")))
      .toEqual({ reply: "The fix is merged.", sessionId: "20261204_abc" });
  });

  it("hands the raw spooled stdout to the adapter's parser", () => {
    let seen: string | undefined;
    extractAdoptedRunOutput("raw stdout", { parseRunOutput: (stdout) => { seen = stdout; return { reply: null, sessionId: null }; } });
    expect(seen).toBe("raw stdout");
  });

  it.each([
    ["the adapter is gone (its plugin is off)", null],
    ["the adapter cannot parse raw output", {}],
    ["the adapter finds no reply", adapter(null, "abc")],
    ["the reply is whitespace only", adapter(" \n\t")],
  ])("returns null when %s", (_label, runAdapter) => {
    expect(extractAdoptedRunOutput("The fix is merged.\n", runAdapter)).toBeNull();
  });

  it("keeps the end of an oversized reply behind a truncation note", () => {
    const reply = `${"a".repeat(MAX_EXCERPT_BYTES)}\nFinal answer.`;
    const extracted = extractAdoptedRunOutput(reply, adapter(reply))!.reply;
    expect(extracted.startsWith(ADOPTED_RUN_REPLY_TRUNCATION_NOTE)).toBe(true);
    expect(extracted.endsWith("Final answer.")).toBe(true);
    expect(Buffer.byteLength(extracted.slice(ADOPTED_RUN_REPLY_TRUNCATION_NOTE.length))).toBeLessThanOrEqual(MAX_EXCERPT_BYTES);
  });
});
