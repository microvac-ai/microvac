/**
 * Hermes `--format stream-json` events (ADR 0029).
 *
 * `hermes chat -q … --format stream-json` writes one JSON object per stdout
 * line, flushed per event: `system/init`, `text` deltas, `tool_use`,
 * `tool_result`, then one terminal `result`. The session id is also written to
 * stderr (`session_id: <id>`), as in quiet mode.
 *
 * Source of the protocol: `hermes_cli/stream_json.py` in Hermes Agent.
 */

export type HermesStreamEvent =
  | { type: "system"; subtype?: string; model?: string; session_id?: string; timestamp?: number }
  | { type: "text"; text: string; timestamp?: number }
  | { type: "tool_use"; name: string; tool_call_id?: string; input?: Record<string, unknown>; timestamp?: number }
  | {
      type: "tool_result";
      name: string;
      tool_call_id?: string;
      output: string;
      duration_ms?: number;
      is_error?: boolean;
      timestamp?: number;
    }
  | HermesStreamResultEvent;

export interface HermesStreamTokens {
  input?: number;
  output?: number;
  total?: number;
  cache_read?: number;
  cache_write?: number;
}

export interface HermesStreamResultEvent {
  type: "result";
  session_id?: string;
  exit_code?: number;
  text?: string;
  tokens?: HermesStreamTokens;
  duration_ms?: number;
  error?: string;
  replay_gap?: boolean;
  timestamp?: number;
}

const EVENT_TYPES = new Set(["system", "text", "tool_use", "tool_result", "result"]);

/**
 * Parse one stdout line as a Hermes stream-json event. Returns null for any
 * line that is not a JSON object with a known `type` (adapter `[hermes]`
 * preamble, text-mode output of an older Hermes, partial lines).
 */
export function parseHermesStreamEvent(line: string): HermesStreamEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const type = (parsed as { type?: unknown }).type;
  if (typeof type !== "string" || !EVENT_TYPES.has(type)) return null;
  return parsed as HermesStreamEvent;
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Map Hermes token counts to Paperclip usage. Hermes `input` counts every
 * prompt token, cache reads included; Paperclip's `inputTokens` excludes cache
 * reads and includes cache writes.
 */
export function hermesStreamUsage(tokens: HermesStreamTokens | undefined): {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
} {
  const input = tokenCount(tokens?.input);
  const cacheRead = Math.min(tokenCount(tokens?.cache_read), input);
  return {
    inputTokens: input - cacheRead,
    outputTokens: tokenCount(tokens?.output),
    cachedInputTokens: cacheRead,
    cacheWriteTokens: tokenCount(tokens?.cache_write),
  };
}
