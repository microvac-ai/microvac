"use strict";

function stripAnsi(text) {
  return text
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, "")
    .replace(/\u001B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
}

const TOOL_OUTPUT_PREFIX = "\u250a";

function stripKaomoji(text) {
  return text.replace(/[(][^()]{2,20}[)]\s*/gu, "").trim();
}

function isAssistantToolLine(stripped) {
  return /^\u250a\s*\u{1f4ac}/u.test(stripped);
}

function extractAssistantText(line) {
  return line.replace(/^[\s\u250a]*\u{1f4ac}\s*/u, "").trim();
}

function parseToolCompletionLine(line) {
  let cleaned = line.trim().replace(/^\[done\]\s*/, "");
  if (!cleaned.startsWith(TOOL_OUTPUT_PREFIX)) return null;

  cleaned = cleaned.slice(TOOL_OUTPUT_PREFIX.length);
  cleaned = stripKaomoji(cleaned).trim();

  const durationMatch = cleaned.match(/([\d.]+s)\s*(?:\([\d.]+s\))?\s*$/);
  const duration = durationMatch ? durationMatch[1] : "";
  const verbAndDetail = durationMatch
    ? cleaned.slice(0, cleaned.lastIndexOf(durationMatch[0])).trim()
    : cleaned;
  const detailWithoutEmoji = verbAndDetail.replace(/^\p{Emoji_Presentation}\s*/u, "");

  const hasError = /\[(?:exit \d+|error|full)\]/.test(detailWithoutEmoji) ||
    /\[error\]\s*$/.test(cleaned);

  const parts = detailWithoutEmoji.match(/^(\S+)\s+(.*)/);
  if (!parts) {
    return { name: "tool", detail: detailWithoutEmoji, duration, hasError };
  }

  const verb = parts[1];
  const detail = parts[2].trim();
  const nameMap = {
    "$": "shell",
    exec: "shell",
    terminal: "shell",
    search: "search",
    fetch: "fetch",
    crawl: "crawl",
    navigate: "browser",
    snapshot: "browser",
    click: "browser",
    type: "browser",
    scroll: "browser",
    back: "browser",
    press: "browser",
    close: "browser",
    images: "browser",
    vision: "browser",
    read: "read",
    write: "write",
    patch: "patch",
    grep: "search",
    find: "search",
    plan: "plan",
    recall: "recall",
    proc: "process",
    delegate: "delegate",
    todo: "todo",
    memory: "memory",
    clarify: "clarify",
    session_search: "recall",
    code: "execute",
    execute: "execute",
    web_search: "search",
    web_extract: "fetch",
    browser_navigate: "browser",
    browser_click: "browser",
    browser_type: "browser",
    browser_snapshot: "browser",
    browser_vision: "browser",
    browser_scroll: "browser",
    browser_press: "browser",
    browser_back: "browser",
    browser_close: "browser",
    browser_get_images: "browser",
    read_file: "read",
    write_file: "write_file",
    search_files: "search",
    patch_file: "patch",
    execute_code: "execute",
  };

  return {
    name: nameMap[verb.toLowerCase()] || verb,
    detail,
    duration,
    hasError,
  };
}

let toolCallCounter = 0;

function syntheticToolUseId() {
  toolCallCounter += 1;
  return `hermes-tool-${toolCallCounter}`;
}

function isThinkingLine(line) {
  return (
    line.includes("\u{1f4ad}") ||
    line.startsWith("<thinking>") ||
    line.startsWith("</thinking>") ||
    line.startsWith("Thinking:")
  );
}

// Hermes `--format stream-json` events (ADR 0029). Mirrors
// src/shared/stream-json.ts and the stream branch of src/ui/parse-stdout.ts.
const STREAM_EVENT_TYPES = new Set(["system", "text", "tool_use", "tool_result", "result"]);

function parseStreamEvent(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return typeof parsed.type === "string" && STREAM_EVENT_TYPES.has(parsed.type) ? parsed : null;
}

function tokenCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function streamUsage(tokens) {
  const input = tokenCount(tokens && tokens.input);
  const cacheRead = Math.min(tokenCount(tokens && tokens.cache_read), input);
  return { inputTokens: input - cacheRead, outputTokens: tokenCount(tokens && tokens.output), cachedTokens: cacheRead };
}

const pendingToolIdsByName = new Map();

function streamToolUseId(name, callId) {
  if (typeof callId === "string" && callId) return callId;
  const id = syntheticToolUseId();
  const queue = pendingToolIdsByName.get(name) || [];
  queue.push(id);
  pendingToolIdsByName.set(name, queue);
  return id;
}

function streamToolResultId(name, callId) {
  if (typeof callId === "string" && callId) return callId;
  const queue = pendingToolIdsByName.get(name);
  return (queue && queue.shift()) || syntheticToolUseId();
}

function parseStreamEventEntries(event, ts) {
  switch (event.type) {
    case "system":
      return [{ kind: "init", ts, model: event.model || "", sessionId: event.session_id || "" }];
    case "text":
      return typeof event.text === "string" && event.text
        ? [{ kind: "assistant", ts, text: event.text, delta: true }]
        : [];
    case "tool_use": {
      const name = event.name || "tool";
      return [{ kind: "tool_call", ts, name, input: event.input || {}, toolUseId: streamToolUseId(name, event.tool_call_id) }];
    }
    case "tool_result": {
      const name = event.name || "tool";
      return [{
        kind: "tool_result",
        ts,
        toolUseId: streamToolResultId(name, event.tool_call_id),
        toolName: name,
        content: typeof event.output === "string" ? event.output : "",
        isError: event.is_error === true,
      }];
    }
    case "result": {
      const usage = streamUsage(event.tokens);
      const failed = Boolean(event.exit_code);
      const error = typeof event.error === "string" ? event.error.trim() : "";
      return [{
        kind: "result",
        ts,
        text: "",
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedTokens: usage.cachedTokens,
        costUsd: 0,
        subtype: failed ? "error" : "success",
        isError: failed,
        errors: failed && error ? [error] : [],
      }];
    }
    default:
      return [];
  }
}

function parseStdoutLine(line, ts) {
  const streamEvent = parseStreamEvent(line);
  if (streamEvent) return parseStreamEventEntries(streamEvent, ts);

  const trimmed = stripAnsi(line).trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[hermes]") || trimmed.startsWith("[paperclip]")) {
    return [{ kind: "system", ts, text: trimmed }];
  }

  if (trimmed.startsWith("[tool]")) {
    return [];
  }

  if (/^\[\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return [{ kind: "stderr", ts, text: trimmed }];
  }

  if (/^\p{Emoji_Presentation}\s*(Completed|Running|Error)?\s*$/u.test(trimmed)) {
    return [];
  }

  if (trimmed.startsWith("session_id:")) {
    return [{ kind: "system", ts, text: trimmed }];
  }

  if (trimmed.includes(TOOL_OUTPUT_PREFIX)) {
    if (isAssistantToolLine(trimmed)) {
      return [{ kind: "assistant", ts, text: extractAssistantText(trimmed) }];
    }

    const toolInfo = parseToolCompletionLine(trimmed);
    if (toolInfo) {
      const id = syntheticToolUseId();
      const detailText = toolInfo.duration
        ? `${toolInfo.detail}  ${toolInfo.duration}`
        : toolInfo.detail;

      return [
        {
          kind: "tool_call",
          ts,
          name: toolInfo.name,
          input: { detail: toolInfo.detail },
          toolUseId: id,
        },
        {
          kind: "tool_result",
          ts,
          toolUseId: id,
          content: detailText,
          isError: toolInfo.hasError,
        },
      ];
    }

    const escapedPrefix = TOOL_OUTPUT_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const stripped = trimmed
      .replace(/^\[done\]\s*/, "")
      .replace(new RegExp(`^${escapedPrefix}\\s*`), "")
      .trim();
    return [{ kind: "stdout", ts, text: stripped }];
  }

  if (isThinkingLine(trimmed)) {
    return [{ kind: "thinking", ts, text: trimmed.replace(/^\u{1f4ad}\s*/u, "") }];
  }

  if (
    trimmed.startsWith("Error:") ||
    trimmed.startsWith("ERROR:") ||
    trimmed.startsWith("Traceback")
  ) {
    return [{ kind: "stderr", ts, text: trimmed }];
  }

  return [{ kind: "assistant", ts, text: trimmed }];
}

module.exports = { parseStdoutLine };
