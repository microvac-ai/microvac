import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TranscriptEntry } from "@paperclipai/adapter-utils";

import { parseHermesStdoutLine } from "./parse-stdout.js";

const TS = "2026-12-08T12:00:00.000Z";
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "..", "__fixtures__");

// The package also ships a standalone CommonJS parser (./ui-parser) for
// installs that load the adapter as an external plugin. Both must agree.
const require = createRequire(import.meta.url);
const cjs = require(path.join(here, "..", "..", "ui-parser.cjs")) as {
  parseStdoutLine: (line: string, ts: string) => TranscriptEntry[];
};

function fixtureLines(name: string): string[] {
  return fs.readFileSync(path.join(FIXTURES, name), "utf8").split("\n").filter(Boolean);
}

/** Same merge rule as the UI transcript builder: consecutive assistant deltas concatenate. */
function build(lines: string[], parse: (line: string, ts: string) => TranscriptEntry[]): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (const line of lines) {
    for (const entry of parse(line, TS)) {
      const last = entries[entries.length - 1];
      if (entry.kind === "assistant" && entry.delta && last?.kind === "assistant" && last.delta) {
        last.text += entry.text;
        continue;
      }
      entries.push({ ...entry });
    }
  }
  return entries;
}

describe.each([
  ["parseHermesStdoutLine (ts)", parseHermesStdoutLine],
  ["ui-parser.cjs", cjs.parseStdoutLine],
])("%s on stream-json events", (_label, parse) => {
  it("turns a recorded run into a tool call, its result, the streamed answer and usage", () => {
    const entries = build(fixtureLines("stream-json-success.jsonl"), parse);
    expect(entries.map((e) => e.kind)).toEqual(["init", "tool_call", "tool_result", "assistant", "result"]);

    expect(entries[1]).toMatchObject({
      kind: "tool_call",
      name: "read_file",
      toolUseId: "toolu_fixture_01",
      input: { path: "/tmp" },
    });
    expect(entries[2]).toMatchObject({
      kind: "tool_result",
      toolUseId: "toolu_fixture_01",
      toolName: "read_file",
      isError: false,
    });
    expect((entries[2] as { content: string }).content).toContain("notes.txt");

    // Deltas concatenate byte for byte, leading blank lines included.
    expect(entries[3]).toMatchObject({
      kind: "assistant",
      delta: true,
      text: "\n\n/tmp contient 3 entrées : 1 dossier et 2 fichiers.\n\n- cache/\n- notes.txt\n- report.json",
    });

    expect(entries[4]).toMatchObject({
      kind: "result",
      inputTokens: 36965,
      outputTokens: 1457,
      cachedTokens: 27718,
      isError: false,
      errors: [],
    });
  });

  it("marks a failed tool and a failed run", () => {
    const entries = build(fixtureLines("stream-json-failure.jsonl"), parse);
    expect(entries.find((e) => e.kind === "tool_result")).toMatchObject({
      toolUseId: "toolu_fixture_02",
      isError: true,
      content: "cat: /missing: No such file or directory",
    });
    expect(entries.find((e) => e.kind === "result")).toMatchObject({
      isError: true,
      errors: ["Provider returned 529 overloaded"],
    });
  });

  it("pairs a tool result with its call when Hermes gives no call id", () => {
    const call = parse(JSON.stringify({ type: "tool_use", name: "terminal", input: { command: "ls" } }), TS);
    const result = parse(JSON.stringify({ type: "tool_result", name: "terminal", output: "a\nb", duration_ms: 5 }), TS);
    expect(call[0]).toMatchObject({ kind: "tool_call", name: "terminal" });
    expect(result[0]).toMatchObject({ kind: "tool_result", content: "a\nb" });
    expect((result[0] as { toolUseId: string }).toolUseId).toBe((call[0] as { toolUseId: string }).toolUseId);
  });

  it("keeps today's handling for the adapter preamble and non-event lines", () => {
    expect(parse("[hermes] Starting Hermes Agent (model=x)", TS)).toEqual([
      { kind: "system", ts: TS, text: "[hermes] Starting Hermes Agent (model=x)" },
    ]);
    expect(parse("{not json", TS)).toEqual([{ kind: "assistant", ts: TS, text: "{not json" }]);
    expect(parse(JSON.stringify({ type: "unknown_event" }), TS)[0]).toMatchObject({ kind: "assistant" });
  });
});
