import { Command } from "commander";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerIssueCommands } from "../commands/client/issue.js";
import { readTextFile, resolveTextOption } from "../microvac/text-input.js";

const ISSUE_ID = "44444444-4444-4444-8444-444444444444";
const BLOCKER_A = "66666666-6666-4666-8666-666666666666";
const BLOCKER_B = "77777777-7777-4777-8777-777777777777";
const MULTILINE = "## Done\n\n- shipped `microvac issue comment`\n- quotes \"stay\" 'intact' and $VARS are literal\n";

function jsonResponse(body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function run(args: string[]): Promise<void> {
  const program = new Command();
  program.exitOverride();
  program.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  registerIssueCommands(program);
  await program.parseAsync([
    ...args,
    "--api-base", "http://localhost:3100",
    "--api-key", "test-key",
  ], { from: "user" });
}

describe("multiline issue text from files (Microvac)", () => {
  let dir: string;

  beforeEach(async () => {
    vi.restoreAllMocks();
    delete process.env.PAPERCLIP_API_KEY;
    delete process.env.PAPERCLIP_API_URL;
    vi.spyOn(console, "log").mockImplementation(() => {});
    dir = await mkdtemp(join(tmpdir(), "microvac-text-input-"));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("posts `issue comment --body-file` contents verbatim", async () => {
    const file = join(dir, "comment.md");
    await writeFile(file, MULTILINE, "utf8");
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse()));
    vi.stubGlobal("fetch", fetchMock);

    await run(["issue", "comment", ISSUE_ID, "--body-file", file]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://localhost:3100/api/issues/${ISSUE_ID}/comments`);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ body: MULTILINE });
  });

  it("still accepts inline `issue comment --body`", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse()));
    vi.stubGlobal("fetch", fetchMock);

    await run(["issue", "comment", ISSUE_ID, "--body", "short note"]);

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ body: "short note" });
  });

  it("sends `issue update --comment-file` contents as the update comment", async () => {
    const file = join(dir, "update.md");
    await writeFile(file, MULTILINE, "utf8");
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse()));
    vi.stubGlobal("fetch", fetchMock);

    await run(["issue", "update", ISSUE_ID, "--status", "done", "--comment-file", file]);

    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PATCH");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://localhost:3100/api/issues/${ISSUE_ID}`);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      status: "done",
      comment: MULTILINE,
    });
  });

  it("replaces blockers with `issue update --blocked-by-issue-ids` and clears them with ''", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse()));
    vi.stubGlobal("fetch", fetchMock);

    await run(["issue", "update", ISSUE_ID, "--blocked-by-issue-ids", `${BLOCKER_A}, ${BLOCKER_B}`]);
    await run(["issue", "update", ISSUE_ID, "--blocked-by-issue-ids", ""]);

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ blockedByIssueIds: [BLOCKER_A, BLOCKER_B] });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ blockedByIssueIds: [] });
  });

  it("creates an interaction from `--payload-file`", async () => {
    const file = join(dir, "interaction.json");
    const payload = {
      kind: "request_confirmation",
      idempotencyKey: "confirm:plan:v1",
      payload: { version: 1, prompt: "Ship the plan?\nIt touches two services." },
    };
    await writeFile(file, JSON.stringify(payload), "utf8");
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse()));
    vi.stubGlobal("fetch", fetchMock);

    await run(["issue", "interaction:create", ISSUE_ID, "--payload-file", file]);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://localhost:3100/api/issues/${ISSUE_ID}/interactions`);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject(payload);
  });

  it("reads `issue document:put --body-file -` from stdin", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse()));
    vi.stubGlobal("fetch", fetchMock);
    const stdin = Readable.from([MULTILINE]);
    const original = Object.getOwnPropertyDescriptor(process, "stdin")!;
    Object.defineProperty(process, "stdin", { configurable: true, value: stdin });
    try {
      await run(["issue", "document:put", ISSUE_ID, "plan", "--body-file", "-"]);
    } finally {
      Object.defineProperty(process, "stdin", original);
    }

    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("PUT");
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`http://localhost:3100/api/issues/${ISSUE_ID}/documents/plan`);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ format: "markdown", body: MULTILINE });
  });

  it("reads stdin when the path is '-'", async () => {
    await expect(readTextFile("-", Readable.from([Buffer.from("line 1\n"), "line 2\n"]))).resolves.toBe(
      "line 1\nline 2\n",
    );
  });

  it("rejects inline and file text together", async () => {
    await expect(
      resolveTextOption({ inline: "a", file: "b", inlineFlag: "--body", fileFlag: "--body-file" }),
    ).rejects.toThrow("Pass either --body or --body-file, not both.");
  });

  it("returns undefined when neither is given", async () => {
    await expect(
      resolveTextOption({ inlineFlag: "--comment", fileFlag: "--comment-file" }),
    ).resolves.toBeUndefined();
  });
});
