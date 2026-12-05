// Microvac hook point: multiline text for agent-facing issue commands.
// Agents pass Markdown bodies through a file or stdin (`-`) so they never
// hand-escape JSON or fight shell quoting in a heartbeat.

import { readFile } from "node:fs/promises";

/** Reads a whole text stream, e.g. a heredoc piped to `--body-file -`. */
export async function readStream(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Reads `path`, or stdin when `path` is `-`. */
export async function readTextFile(
  path: string,
  stdin: NodeJS.ReadableStream = process.stdin,
): Promise<string> {
  return path === "-" ? readStream(stdin) : readFile(path, "utf8");
}

/**
 * Resolves a text option that can come inline (`--body`) or from a file
 * (`--body-file`). Passing both is an error; passing neither returns undefined.
 */
export async function resolveTextOption(
  input: { inline?: string; file?: string; inlineFlag: string; fileFlag: string },
  stdin: NodeJS.ReadableStream = process.stdin,
): Promise<string | undefined> {
  if (input.inline !== undefined && input.file !== undefined) {
    throw new Error(`Pass either ${input.inlineFlag} or ${input.fileFlag}, not both.`);
  }
  if (input.file !== undefined) return readTextFile(input.file, stdin);
  return input.inline;
}
