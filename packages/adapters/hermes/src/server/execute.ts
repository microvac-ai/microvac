/**
 * Server-side execution logic for the Hermes Agent adapter.
 *
 * Spawns `hermes chat -q "..." -Q` as a child process, streams output,
 * and returns structured results to Paperclip.
 *
 * Verified CLI flags (hermes chat):
 *   -q/--query         single query (non-interactive)
 *   -Q/--quiet         quiet mode (no banner/spinner, only response + session_id)
 *   -m/--model         model name (e.g. anthropic/claude-sonnet-4)
 *   -t/--toolsets      comma-separated toolsets to enable
 *   --provider         inference provider (auto, openrouter, nous, etc.)
 *   -r/--resume        resume session by ID
 *   -w/--worktree      isolated git worktree
 *   -v/--verbose       verbose output
 *   --checkpoints      filesystem checkpoints
 *   --yolo             bypass dangerous-command approval prompts (agents have no TTY)
 *   --source           session source tag for filtering
 *   --format           stream-json: one JSON event per stdout line (ADR 0029)
 */

import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  AdapterExecutionContext,
  AdapterExecutionResult,
  UsageSummary,
} from "@paperclipai/adapter-utils";

import {
  runChildProcess,
  buildPaperclipEnv,
  buildRuntimeToolsEnv,
  renderTemplate,
  ensureAbsoluteDirectory,
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
  joinPromptSections,
  selectPaperclipPromptSections,
  stringifyPaperclipWakePayload,
  isPaperclipRecoveryWakePayload,
  compactFreshSessionHandoff,
} from "@paperclipai/adapter-utils/server-utils";

import { activeMicrovacGlobalPoliciesPromptBlock } from "@paperclipai/shared/microvac/global-policies";

import {
  HERMES_CLI,
  DEFAULT_TIMEOUT_SEC,
  DEFAULT_GRACE_SEC,
  DEFAULT_MODEL,
  MAX_PROMPT_ARG_BYTES,
  VALID_PROVIDERS,
} from "../shared/constants.js";

import {
  detectModel,
  resolveProvider,
} from "./detect-model.js";
import {
  hermesStreamUsage,
  parseHermesStreamEvent,
  type HermesStreamEvent,
  type HermesStreamResultEvent,
} from "../shared/stream-json.js";
import { HERMES_EXECUTION_CONTRACT, renderHermesWorkRules, renderWakeExecutionRules } from "./microvac/execution-contract.js";
import { fleetSkillsEnabled } from "./microvac/fleet-skills.js";
import { hermesReasoningArgs } from "./microvac/reasoning.js";
import { planRunModel, runHermesHome, verifyRunModel } from "./microvac/run-model.js";
import {
  collectMicrovacQuota,
  createMicrovacQuotaLogFilter,
  extractMicrovacQuota,
  stripMicrovacQuotaLines,
  type HermesRunQuota,
} from "./microvac/quota.js";
import { reconcileHermesPaperclipSkills } from "./skills.js";

// ---------------------------------------------------------------------------
// Config helpers
// ---------------------------------------------------------------------------

function cfgString(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function cfgNumber(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}
function cfgBoolean(v: unknown): boolean | undefined {
  return typeof v === "boolean" ? v : undefined;
}
function cfgStringArray(v: unknown): string[] | undefined {
  return Array.isArray(v) && v.every((i) => typeof i === "string")
    ? (v as string[])
    : undefined;
}
function cfgEnvString(v: unknown): string | undefined {
  if (typeof v === "string" && v.length > 0) return v;
  if (v && typeof v === "object" && "value" in v) {
    const value = (v as { value?: unknown }).value;
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  return undefined;
}

export function resolveHermesCommand(config: Record<string, unknown>): string {
  return cfgString(config.hermesCommand) || cfgString(config.command) || HERMES_CLI;
}

/**
 * Run guard shipped with this adapter (`runtime/hermes-run-guard.py`, ADR 0033):
 * per-profile lock, wait during `hermes update`, retry of a prompt never sent,
 * output spool for adopted runs. Same path from `src/server` and `dist/server`.
 */
export const HERMES_RUN_GUARD_SCRIPT = fileURLToPath(new URL("../../runtime/hermes-run-guard.py", import.meta.url));

export type HermesLaunch = { command: string; prefixArgs: string[]; realHermes: string | null };

/**
 * How a `hermes chat` run is launched. A configured `hermesCommand`/`command` is
 * used as is (an operator wrapper keeps working); otherwise the run goes through
 * the run guard with the Hermes CLI, unless `runGuard: false` or the platform has
 * no POSIX locks.
 */
export function resolveHermesLaunch(
  config: Record<string, unknown>,
  options: { platform?: NodeJS.Platform; guardScript?: string; guardExists?: (file: string) => boolean } = {},
): HermesLaunch {
  const configured = cfgString(config.hermesCommand) || cfgString(config.command);
  if (configured) return { command: configured, prefixArgs: [], realHermes: null };
  const platform = options.platform ?? process.platform;
  const guardScript = options.guardScript ?? HERMES_RUN_GUARD_SCRIPT;
  const guardExists = options.guardExists ?? existsSync;
  if (cfgBoolean(config.runGuard) === false || platform === "win32" || !guardExists(guardScript)) {
    return { command: HERMES_CLI, prefixArgs: [], realHermes: null };
  }
  return { command: "python3", prefixArgs: [guardScript], realHermes: HERMES_CLI };
}

// ---------------------------------------------------------------------------
// Wake-up prompt builder
// ---------------------------------------------------------------------------

const HERMES_RUNTIME_IDENTITY_TEMPLATE = [
  'You are "{{agent.name}}", an AI agent employee in a Paperclip-managed company.',
  "",
  "Paperclip runtime identity:",
  "- Agent ID: {{agent.id}}",
  "- Company ID: {{agent.companyId}}",
  "- Run ID: {{run.id}}",
  "- API base: {{paperclipApiUrl}}",
].join("\n");

// Hermes applies this overlay at each API call, including after compaction,
// without storing it in conversation history. Keep run/task deltas in -q.
const HERMES_SYSTEM_PROMPT_TEMPLATE = [
  "Paperclip API guidance:",
  "- Use the `microvac` CLI from the terminal for Paperclip calls (`paperclipai` is the same binary). Do not hand-build `curl` requests; browser/web tools may not reach localhost.",
  "- The CLI reads `$PAPERCLIP_API_URL`, `$PAPERCLIP_API_KEY`, `$PAPERCLIP_COMPANY_ID`, and `$PAPERCLIP_RUN_ID` from the environment and sends the run id on mutations. Never pass or print secrets.",
  "- Core commands: `microvac issue heartbeat-context <id> --json`, `microvac issue get <id> --json`, `microvac issue comment <id> --body-file -`, `microvac issue update <id> --status <status> --comment-file -`. Run `microvac issue --help` for the rest.",
  "- Pass multiline Markdown through a quoted heredoc on stdin (`--body-file -`, `--comment-file -`); never hand-escape JSON.",
  "",
  "Multiline update pattern:",
  "```bash",
  "microvac issue update \"$PAPERCLIP_TASK_ID\" --status done --comment-file - <<'MD'",
  "Summary line",
  "",
  "- Detail one",
  "- Detail two",
  "MD",
  "```",
  "",
  "Reading files:",
  "- Search first (`grep -n` / `search_files` with a few context lines); that often answers the question.",
  "- Then read only a line range (about 80 lines) around the hits. Never read a file larger than ~40 KB in full.",
  "",
  HERMES_EXECUTION_CONTRACT,
  "",
  DEFAULT_PAPERCLIP_AGENT_PROMPT_TEMPLATE,
].join("\n");

function renderConditionalSections(template: string, vars: Record<string, unknown>): string {
  const isTruthy = (key: string) => {
    if (key === "noTask") return !vars.taskId;
    const value = vars[key];
    if (Array.isArray(value)) return value.length > 0;
    return Boolean(value);
  };
  return template.replace(
    /\{\{#([a-zA-Z0-9_.-]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (_match, key: string, body: string) => (isTruthy(key) ? body : ""),
  );
}

function compactSessionHandoff(handoff: string, wakePrompt: string, wake: unknown, resumedSession: boolean): string {
  return resumedSession ? handoff : compactFreshSessionHandoff(handoff, wakePrompt, wake);
}

export function buildPrompt(
  ctx: AdapterExecutionContext,
  config: Record<string, unknown>,
  options: { resumedSession?: boolean } = {},
): string {
  const context = (ctx as any).context || {};
  const template = cfgString(config.promptTemplate);
  const taskId = cfgString(context.taskId) || cfgString(context.issueId) || cfgString(ctx.config?.taskId);
  const taskTitle = cfgString(context.taskTitle) || cfgString(ctx.config?.taskTitle) || "";
  const taskBody = cfgString(context.taskBody) || cfgString(ctx.config?.taskBody) || "";
  const commentId = cfgString(context.commentId) || cfgString(context.wakeCommentId) || cfgString(ctx.config?.commentId) || "";
  const wakeReason = cfgString(context.wakeReason) || cfgString(ctx.config?.wakeReason) || "";
  const agentName = ctx.agent?.name || "Hermes Agent";
  const companyName = cfgString(context.companyName) || cfgString(ctx.config?.companyName) || "";
  const projectName = cfgString(context.projectName) || cfgString(ctx.config?.projectName) || "";

  // Build API URL — ensure it has the /api path
  let paperclipApiUrl =
    cfgString(config.paperclipApiUrl) ||
    process.env.PAPERCLIP_API_URL ||
    "http://127.0.0.1:3100/api";
  // Ensure /api suffix
  if (!paperclipApiUrl.endsWith("/api")) {
    paperclipApiUrl = paperclipApiUrl.replace(/\/+$/, "") + "/api";
  }

  const { taskContextNote: taskContextMarkdown, wakePrompt } = selectPaperclipPromptSections(context, {
    resumedSession: options.resumedSession === true,
    includeCommunicationGuidance: true,
  });
  // Keep the historical variable available to custom templates. Automatic
  // assembly uses the ownership-aware assignment variant below.
  const paperclipTaskMarkdown = cfgString(context.paperclipTaskMarkdown)?.trim() || "";
  const sessionHandoffMarkdown = cfgString(context.paperclipSessionHandoffMarkdown)?.trim() || "";
  const wakePayloadJson = stringifyPaperclipWakePayload(context.paperclipWake) || "";

  const vars: Record<string, unknown> = {
    agentId: ctx.agent?.id || "",
    agentName,
    companyId: ctx.agent?.companyId || "",
    companyName,
    runId: ctx.runId || "",
    agent: ctx.agent || {},
    company: { id: ctx.agent?.companyId || "", name: companyName },
    run: { id: ctx.runId || "", source: "on_demand" },
    context,
    taskId: taskId || "",
    taskTitle,
    taskBody,
    commentId,
    wakeReason,
    projectName,
    paperclipApiUrl,
    paperclipWakePrompt: wakePrompt,
    paperclipTaskMarkdown,
    taskContext: paperclipTaskMarkdown,
    taskContextMarkdown,
    paperclipWakeJson: wakePayloadJson,
    wakePayloadJson,
    paperclipApiKeyEnv: "PAPERCLIP_API_KEY",
    paperclipRunIdEnv: "PAPERCLIP_RUN_ID",
  };

  const rendered = template && !isPaperclipRecoveryWakePayload(context.paperclipWake)
    ? renderTemplate(renderConditionalSections(template, vars), vars)
    : "";
  // Microvac global policies (docs/microvac/global-policies.md) go first, on
  // every turn including a resumed one, before the agent's own instructions.
  return joinPromptSections([
    activeMicrovacGlobalPoliciesPromptBlock(),
    renderTemplate(HERMES_RUNTIME_IDENTITY_TEMPLATE, vars),
    wakePrompt,
    compactSessionHandoff(sessionHandoffMarkdown, wakePrompt, context.paperclipWake, options.resumedSession === true),
    taskContextMarkdown,
    renderWakeExecutionRules(wakeReason || cfgString(context.paperclipWake?.reason)),
    rendered,
  ]);
}

// ---------------------------------------------------------------------------
// Output parsing
// ---------------------------------------------------------------------------

/** Regex to extract session ID from Hermes quiet-mode output: "session_id: <id>" */
const SESSION_ID_REGEX = /^session_id:\s*(\S+)/m;

/** Regex for legacy session output format */
const SESSION_ID_REGEX_LEGACY = /session[_ ](?:id|saved)[:\s]+([a-zA-Z0-9_-]+)/i;

/** Regex to extract token usage from Hermes output. */
const TOKEN_USAGE_REGEX =
  /tokens?[:\s]+(\d+)\s*(?:input|in)\b.*?(\d+)\s*(?:output|out)\b/i;

/** Regex to extract cost from Hermes output. */
const COST_REGEX = /(?:cost|spent)[:\s]*\$?([\d.]+)/i;

export interface ParsedOutput {
  sessionId?: string;
  response?: string;
  usage?: UsageSummary;
  costUsd?: number;
  errorMessage?: string;
}

// ---------------------------------------------------------------------------
// Response cleaning
// ---------------------------------------------------------------------------

/** Strip noise lines from a Hermes response (tool output, system messages, etc.) */
function cleanResponse(raw: string): string {
  return raw
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      if (!t) return true; // keep blank lines for paragraph separation
      if (t.startsWith("[tool]") || t.startsWith("[hermes]") || t.startsWith("[paperclip]")) return false;
      if (t.startsWith("session_id:")) return false;
      if (/^\[\d{4}-\d{2}-\d{2}T/.test(t)) return false;
      if (/^\[done\]\s*┊/.test(t)) return false;
      if (/^┊\s*[\p{Emoji_Presentation}]/u.test(t) && !/^┊\s*💬/.test(t)) return false;
      if (/^\p{Emoji_Presentation}\s*(Completed|Running|Error)?\s*$/u.test(t)) return false;
      return true;
    })
    .map((line) => {
      let t = line.replace(/^[\s]*┊\s*💬\s*/, "").trim();
      t = t.replace(/^\[done\]\s*/, "").trim();
      return t;
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Output parsing
// ---------------------------------------------------------------------------

/**
 * Split stdout into stream-json events and the remaining text lines. Event
 * lines carry tool traffic, so they must never reach the text scrapers.
 */
function splitStreamJson(stdout: string): { events: HermesStreamEvent[]; text: string } {
  const events: HermesStreamEvent[] = [];
  const textLines: string[] = [];
  for (const line of stdout.split("\n")) {
    const event = parseHermesStreamEvent(line);
    if (event) events.push(event);
    else textLines.push(line);
  }
  return { events, text: textLines.join("\n") };
}

export function parseHermesOutput(rawStdout: string, rawStderr: string): ParsedOutput {
  const { events, text: stdout } = splitStreamJson(rawStdout);
  // Quota readings (ADR 0041) are data: never error lines, session ids or cost.
  const stderr = stripMicrovacQuotaLines(rawStderr);
  const resultEvent = [...events].reverse().find(
    (event): event is HermesStreamResultEvent => event.type === "result",
  );
  if (resultEvent) return parseHermesStreamResult(resultEvent, events, stdout, stderr);

  const combined = stdout + "\n" + stderr;
  const result: ParsedOutput = {};

  // In quiet mode, Hermes outputs:
  //   <response text>
  //
  //   session_id: <id>
  const sessionMatch = stdout.match(SESSION_ID_REGEX);
  if (sessionMatch?.[1]) {
    result.sessionId = sessionMatch?.[1] ?? null;
    // The response is everything before the session_id line
    const sessionLineIdx = stdout.lastIndexOf("\nsession_id:");
    if (sessionLineIdx > 0) {
      result.response = cleanResponse(stdout.slice(0, sessionLineIdx));
    }
  } else {
    // Legacy format (non-quiet mode)
    const legacyMatch = combined.match(SESSION_ID_REGEX_LEGACY);
    if (legacyMatch?.[1]) {
      result.sessionId = legacyMatch?.[1] ?? null;
    }
    // In non-quiet mode, extract clean response from stdout by
    // filtering out tool lines, system messages, and noise
    const cleaned = cleanResponse(stdout);
    if (cleaned.length > 0) {
      result.response = cleaned;
    }
  }

  // Extract token usage
  const usageMatch = combined.match(TOKEN_USAGE_REGEX);
  if (usageMatch) {
    result.usage = {
      inputTokens: parseInt(usageMatch[1], 10) || 0,
      outputTokens: parseInt(usageMatch[2], 10) || 0,
    };
  }

  // Extract cost
  const costMatch = combined.match(COST_REGEX);
  if (costMatch?.[1]) {
    const cost = parseFloat(costMatch[1]);
    if (Number.isFinite(cost)) {
      result.costUsd = cost;
    }
  }

  const stderrError = stderrErrorMessage(stderr);
  if (stderrError) result.errorMessage = stderrError;

  return result;
}

/** Error lines Hermes wrote to stderr, without log-level noise. */
function stderrErrorMessage(stderr: string): string | undefined {
  if (!stderr.trim()) return undefined;
  const errorLines = stderr
    .split("\n")
    .filter((line) => /error|exception|traceback|failed/i.test(line))
    .filter((line) => !/INFO|DEBUG|warn/i.test(line)); // skip log-level noise
  return errorLines.length > 0 ? errorLines.slice(0, 5).join("\n") : undefined;
}

/**
 * Read a stream-json run from its terminal `result` event (ADR 0029): final
 * answer, session id, token usage and error. Stderr error lines keep priority
 * over the event's error, as they did in text mode.
 */
function parseHermesStreamResult(
  event: HermesStreamResultEvent,
  events: HermesStreamEvent[],
  textStdout: string,
  stderr: string,
): ParsedOutput {
  const result: ParsedOutput = {};

  const initSessionId = events.find(
    (e): e is Extract<HermesStreamEvent, { type: "system" }> => e.type === "system",
  )?.session_id;
  const stderrSessionId = stderr.match(SESSION_ID_REGEX)?.[1];
  const sessionId = cfgString(event.session_id) || cfgString(initSessionId) || stderrSessionId;
  if (sessionId) result.sessionId = sessionId;

  const response = typeof event.text === "string" ? event.text.trim() : "";
  if (response) result.response = response;

  if (event.tokens) result.usage = hermesStreamUsage(event.tokens);

  // Hermes does not report cost in stream-json; keep reading it from what it
  // writes outside the event stream, never from tool output.
  const costMatch = `${textStdout}\n${stderr}`.match(COST_REGEX);
  if (costMatch?.[1]) {
    const cost = parseFloat(costMatch[1]);
    if (Number.isFinite(cost)) result.costUsd = cost;
  }

  // The event's error names a failed run only; a successful run keeps no
  // error message, as in text mode.
  const eventError = event.exit_code ? cfgString(event.error?.trim()) : undefined;
  const errorMessage = stderrErrorMessage(stderr) || eventError;
  if (errorMessage) result.errorMessage = errorMessage;

  return result;
}

// ---------------------------------------------------------------------------
// Main execute
// ---------------------------------------------------------------------------

export async function execute(
  ctx: AdapterExecutionContext,
): Promise<AdapterExecutionResult> {
  const config = (ctx.config ?? ctx.agent?.adapterConfig ?? {}) as Record<string, unknown>;

  // ── Resolve configuration ──────────────────────────────────────────────
  const timeoutSec = cfgNumber(config.timeoutSec) || DEFAULT_TIMEOUT_SEC;
  const graceSec = cfgNumber(config.graceSec) || DEFAULT_GRACE_SEC;
  const maxTurns = cfgNumber(config.maxTurnsPerRun);
  const toolsets = cfgString(config.toolsets) || cfgStringArray(config.enabledToolsets)?.join(",");
  const extraArgs = cfgStringArray(config.extraArgs);
  const persistSession = cfgBoolean(config.persistSession) !== false;
  const worktreeMode = cfgBoolean(config.worktreeMode) === true;
  const checkpoints = cfgBoolean(config.checkpoints) === true;
  const prevSessionId = cfgString(
    (ctx.runtime?.sessionParams as Record<string, unknown> | null)?.sessionId,
  );

  // The server adds this runtime inventory at the run boundary. Requiring the
  // marker avoids touching a developer's real Hermes home in direct unit or
  // library calls that did not opt into Paperclip runtime skills.
  if (Object.prototype.hasOwnProperty.call(config, "paperclipRuntimeSkills")) {
    try {
      const selectedSkills = await reconcileHermesPaperclipSkills(config);
      if (selectedSkills.length > 0) {
        await ctx.onLog(
          "stdout",
          `[hermes] Reconciled ${selectedSkills.length} Paperclip-managed skill(s) into the Hermes skills home.\n`,
        );
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await ctx.onLog("stderr", `[hermes] Cannot start without the required Paperclip-managed skills: ${reason}\n`);
      throw err;
    }
  }

  // ── Choose the model (Microvac policy, MON-1417) ───────────────────────
  // Mission model, then the agent's default, then the profile's, filtered by
  // the agent's allowedModels. The choice rides on `-m`/`--provider` for this
  // session only: the Hermes profile is never written.
  const hermesHome = runHermesHome(config);
  const modelPlan = await planRunModel({ config, agentConfig: ctx.agent?.adapterConfig as Record<string, unknown> | undefined, hermesHome });
  for (const warning of modelPlan.warnings) {
    await ctx.onLog("stdout", `[hermes] Warning: ${warning}\n`);
  }
  if (!modelPlan.ok) {
    await ctx.onLog("stderr", `[hermes] ${modelPlan.message}\n`);
    return {
      exitCode: null,
      signal: null,
      timedOut: false,
      errorCode: modelPlan.errorCode,
      errorFamily: "configuration",
      errorMessage: modelPlan.message,
    };
  }
  const model = modelPlan.override?.model ?? (cfgString(config.model) || DEFAULT_MODEL);

  // ── Resolve provider (defense in depth) ────────────────────────────────
  // Priority chain:
  //   1. Explicit provider in adapterConfig (user override)
  //   2. Provider from ~/.hermes/config.yaml (detected at runtime)
  //   3. Provider inferred from model name prefix
  //   4. "auto" (let Hermes decide)
  //
  // This ensures that even if the agent was created before provider tracking
  // was added, or if the model was changed without updating provider, the
  // correct provider is still used.
  let detectedConfig: Awaited<ReturnType<typeof detectModel>> | null = null;
  const explicitProvider = modelPlan.override
    ? modelPlan.override.provider ?? undefined
    : cfgString(config.provider);

  if (!explicitProvider) {
    try {
      detectedConfig = await detectModel();
    } catch {
      // Non-fatal — detection failure shouldn't block execution
    }
  }

  const { provider: resolvedProvider, resolvedFrom } = resolveProvider({
    explicitProvider,
    detectedProvider: detectedConfig?.provider,
    detectedModel: detectedConfig?.model,
    detectedBaseUrl: detectedConfig?.baseUrl,
    detectedHasApiKey: detectedConfig?.hasApiKey,
    detectedApiMode: detectedConfig?.apiMode,
    model,
  });

  // ── Load agent instructions file (Paperclip instruction bundles) ──────
  // Paperclip can materialize managed instructions into instructionsFilePath;
  // when present, reapply that bundle through Hermes's native system overlay.
  const instructionsFilePath = cfgString(config.instructionsFilePath);
  let agentInstructions = "";
  if (instructionsFilePath) {
    try {
      agentInstructions = await fs.readFile(instructionsFilePath, "utf-8");
      const loadedInstructionsLength = agentInstructions.length;
      const instructionsFileDir = path.dirname(instructionsFilePath);
      agentInstructions += `\nThe above agent instructions were loaded from ${instructionsFilePath}. Resolve any relative file references from ${instructionsFileDir}/.`;
      await ctx.onLog(
        "stdout",
        `[hermes] Loaded agent instructions from ${instructionsFilePath} (${loadedInstructionsLength} chars)\n`,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // Non-fatal: log to stdout with an explicit "Warning:" prefix so the
      // Paperclip UI doesn't render this as a red error (stderr output is
      // surfaced as an error signal even when execution continues).
      await ctx.onLog(
        "stdout",
        `[hermes] Warning: could not read agent instructions file "${instructionsFilePath}": ${reason}\n`,
      );
    }
  }

  // ── Build prompt ───────────────────────────────────────────────────────
  const userEnvForPrompt = config.env as Record<string, unknown> | undefined;
  const promptConfig: Record<string, unknown> = { ...config };
  if (!cfgString(promptConfig.paperclipApiUrl) && userEnvForPrompt && typeof userEnvForPrompt === "object") {
    const configuredPaperclipApiUrl = cfgEnvString(userEnvForPrompt.PAPERCLIP_API_URL);
    if (configuredPaperclipApiUrl) {
      promptConfig.paperclipApiUrl = configuredPaperclipApiUrl;
    }
  }

  const sessionId = persistSession ? prevSessionId : undefined;
  const prompt = buildPrompt(ctx, promptConfig, { resumedSession: Boolean(sessionId) });

  // ── Build command args ─────────────────────────────────────────────────
  // Use -Q (quiet) to get clean output: just response + session_id line
  const useQuiet = cfgBoolean(config.quiet) === true; // default false

  // A prompt built from a long issue history (full description + accumulated
  // comments) can exceed Linux's per-argv-string limit (MAX_ARG_STRLEN,
  // 128 KiB), which makes Node's spawn() fail with E2BIG before the child
  // process even starts (see MON-1188, MON-736, MON-1128). Route large
  // prompts through a temp file read by `--query-file` instead of passing
  // them as a `-q` argv argument.
  const promptBytes = Buffer.byteLength(prompt, "utf8");
  let promptFilePath: string | undefined;
  if (promptBytes > MAX_PROMPT_ARG_BYTES) {
    const promptDir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-hermes-prompt-"));
    promptFilePath = path.join(promptDir, "prompt.txt");
    await fs.writeFile(promptFilePath, prompt, "utf8");
    await ctx.onLog(
      "stdout",
      `[hermes] Prompt is ${promptBytes} bytes (> ${MAX_PROMPT_ARG_BYTES}-byte argv limit): passing it via --query-file instead of -q\n`,
    );
  }

  const args: string[] = promptFilePath
    ? ["chat", "--query-file", promptFilePath]
    : ["chat", "-q", prompt];
  if (useQuiet) args.push("-Q");

  // Stream each step as JSONL so the live transcript shows text and tool calls
  // while the run is going; the final answer, session id and usage come from
  // the terminal `result` event (ADR 0029).
  args.push("--format", "stream-json");

  if (model) {
    args.push("-m", model);
  }

  // Always pass --provider when we have a resolved one (not "auto").
  // "auto" means Hermes will decide on its own — no need to pass it.
  if (resolvedProvider !== "auto") {
    args.push("--provider", resolvedProvider);
  }

  if (toolsets) {
    args.push("-t", toolsets);
  }

  if (maxTurns && maxTurns > 0) {
    args.push("--max-turns", String(maxTurns));
  }

  if (worktreeMode) args.push("-w");
  if (checkpoints) args.push("--checkpoints");
  if (cfgBoolean(config.verbose) === true) args.push("-v");

  // Tag sessions as "tool" source so they don't clutter the user's session history.
  // Requires hermes-agent >= PR #3255 (feat/session-source-tag).
  args.push("--source", "tool");

  // Bypass Hermes dangerous-command approval prompts.
  // Paperclip agents run as non-interactive subprocesses with no TTY,
  // so approval prompts would always timeout and deny legitimate commands
  // (curl, python3 -c, etc.). Agents operate in a sandbox — the approval
  // system is designed for human-attended interactive sessions.
  args.push("--yolo");

  // Failed resumes remain failures. Do not infer a safe restart from CLI text.
  if (sessionId) args.push("--resume", sessionId);
  const reasoning = hermesReasoningArgs(config, extraArgs);
  args.push(...reasoning.args);
  if (reasoning.extraArgs?.length) args.push(...reasoning.extraArgs);

  // ── Build environment ──────────────────────────────────────────────────
  const userEnv = config.env as Record<string, string> | undefined;
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    ...(userEnv && typeof userEnv === "object" ? userEnv : {}),
    ...buildPaperclipEnv(ctx.agent, ctx.agentIdentity),
    ...buildRuntimeToolsEnv(ctx.runtimeTools),
  };

  // Scope the overlay to this child process. Read the current bundle on every
  // invocation; never infer its availability from a persisted session ID.
  // Preserve an operator's explicit overlay before Paperclip's instructions.
  env.HERMES_EPHEMERAL_SYSTEM_PROMPT = joinPromptSections([
    env.HERMES_EPHEMERAL_SYSTEM_PROMPT,
    agentInstructions,
    renderTemplate(HERMES_SYSTEM_PROMPT_TEMPLATE, {
      agent: ctx.agent,
    }),
    renderHermesWorkRules({ fleetSkills: fleetSkillsEnabled(config) }),
  ]);

  if (ctx.runId) env.PAPERCLIP_RUN_ID = ctx.runId;

  // PAPERCLIP_API_KEY is never accepted from config — the harness-minted run
  // token is the only source of Paperclip API identity.
  delete env.PAPERCLIP_API_KEY;
  // Wake context travels in the prompt; drop both inherited and configured copies.
  delete env.PAPERCLIP_WAKE_PAYLOAD_JSON;
  if ((ctx as any).authToken) env.PAPERCLIP_API_KEY = (ctx as any).authToken;

  // BUG FIX: Read task context from ctx.context (wake context), not ctx.config (adapter config)
  const ctxContext = (ctx as any).context || {};
  const envTaskId = cfgString(ctxContext.taskId) || cfgString(ctxContext.issueId) || cfgString(ctx.config?.taskId);
  if (envTaskId) env.PAPERCLIP_TASK_ID = envTaskId;
  const envWakeReason = cfgString(ctxContext.wakeReason) || cfgString(ctx.config?.wakeReason);
  if (envWakeReason) env.PAPERCLIP_WAKE_REASON = envWakeReason;
  const envCommentId = cfgString(ctxContext.commentId) || cfgString(ctxContext.wakeCommentId) || cfgString(ctx.config?.commentId);
  if (envCommentId) env.PAPERCLIP_WAKE_COMMENT_ID = envCommentId;

  // ── Resolve working directory ──────────────────────────────────────────
  const workspace = ctx.context?.paperclipWorkspace;
  const workspaceCwd = workspace && typeof workspace === "object"
    ? cfgString((workspace as Record<string, unknown>).cwd)
    : undefined;
  const cwd =
    cfgString(config.cwd) || workspaceCwd || cfgString(ctx.config?.workspaceDir) || ".";
  try {
    await ensureAbsoluteDirectory(cwd);
  } catch {
    // Non-fatal
  }

  // ── Log start ──────────────────────────────────────────────────────────
  await ctx.onLog(
    "stdout",
    `[hermes] Starting Hermes Agent (model=${model}, provider=${resolvedProvider} [${resolvedFrom}], timeout=${timeoutSec}s${maxTurns ? `, max_turns=${maxTurns}` : ""})\n`,
  );
  if (sessionId) {
    await ctx.onLog(
      "stdout",
      `[hermes] Resuming session: ${sessionId}\n`,
    );
  }

  // ── Execute ────────────────────────────────────────────────────────────
  // Hermes writes non-error noise to stderr (MCP init, INFO logs, etc).
  // Paperclip renders all stderr as red/error in the UI.
  // Wrap onLog to reclassify benign stderr lines as stdout.
  // Quota readings of the microvac-guard run hook (ADR 0041) are kept out of the
  // run log and saved on the run result instead.
  const quotaFilter = createMicrovacQuotaLogFilter();
  const wrappedOnLog = async (stream: "stdout" | "stderr", rawChunk: string) => {
    let chunk = rawChunk;
    if (stream === "stderr") {
      chunk = quotaFilter.push(rawChunk);
      if (!chunk) return;
      const trimmed = chunk.trimEnd();
      // Benign patterns that should NOT appear as errors:
      // - Structured log lines: [timestamp] INFO/DEBUG/WARN: ...
      // - MCP server registration messages
      // - Python import/site noise
      const isBenign = /^\[?\d{4}[-/]\d{2}[-/]\d{2}T/.test(trimmed) || // structured timestamps
        /^[A-Z]+:\s+(INFO|DEBUG|WARN|WARNING)\b/.test(trimmed) || // log levels
        /Successfully registered all tools/.test(trimmed) ||
        /MCP [Ss]erver/.test(trimmed) ||
        /tool registered successfully/.test(trimmed) ||
        /Application initialized/.test(trimmed);
      if (isBenign) {
        return ctx.onLog("stdout", chunk);
      }
    }
    return ctx.onLog(stream, chunk);
  };

  let result: Awaited<ReturnType<typeof runChildProcess>>;
  try {
    const launch = resolveHermesLaunch(config);
    if (launch.realHermes && !env.PAPERCLIP_REAL_HERMES) env.PAPERCLIP_REAL_HERMES = launch.realHermes;
    result = await runChildProcess(ctx.runId, launch.command, [...launch.prefixArgs, ...args], {
      cwd,
      env,
      timeoutSec,
      graceSec,
      onLog: wrappedOnLog,
      onSpawn: ctx.onSpawn,
    });
  } finally {
    const rest = quotaFilter.flush();
    if (rest) await ctx.onLog("stderr", rest).catch(() => {});
    if (promptFilePath) {
      try {
        await fs.rm(path.dirname(promptFilePath), { recursive: true, force: true });
      } catch {
        // Non-fatal — a leftover temp file does not affect the result.
      }
    }
  }

  // ── Parse output ───────────────────────────────────────────────────────
  const parsed = parseHermesOutput(result.stdout || "", result.stderr || "");
  const streamedQuota = collectMicrovacQuota(quotaFilter.lines());
  const capturedQuota = extractMicrovacQuota(result.stderr || "");
  const microvacQuota: HermesRunQuota = {};
  const quotaStart = streamedQuota.start ?? capturedQuota.start;
  const quotaEnd = streamedQuota.end ?? capturedQuota.end;
  if (quotaStart) microvacQuota.start = quotaStart;
  if (quotaEnd) microvacQuota.end = quotaEnd;

  await ctx.onLog(
    "stdout",
    `[hermes] Exit code: ${result.exitCode ?? "null"}, timed out: ${result.timedOut}\n`,
  );
  if (parsed.sessionId) {
    await ctx.onLog("stdout", `[hermes] Session: ${parsed.sessionId}\n`);
  }

  // ── Build result ───────────────────────────────────────────────────────
  const executionResult: AdapterExecutionResult = {
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: result.timedOut,
    provider: resolvedProvider,
    model,
  };

  if (parsed.errorMessage) {
    executionResult.errorMessage = parsed.errorMessage;
  } else if (!result.timedOut && typeof result.exitCode === "number" && result.exitCode !== 0) {
    executionResult.errorMessage = `Hermes exited with code ${result.exitCode}`;
  }

  if (parsed.usage) {
    executionResult.usage = parsed.usage;
  }

  if (parsed.costUsd !== undefined) {
    executionResult.costUsd = parsed.costUsd;
  }

  // Summary from agent response
  if (parsed.response) {
    executionResult.summary = parsed.response.slice(0, 2000);
  }

  // ── Check the model Hermes really ran on ───────────────────────────────
  // Hermes falls back along the profile's chain on its own; the session
  // record tells which model answered. A switch outside the list fails the
  // run, which Microvac does not replay.
  if (modelPlan.started && parsed.sessionId) {
    const check = verifyRunModel({
      hermesHome,
      sessionId: parsed.sessionId,
      started: { model: modelPlan.started.model, provider: resolvedProvider !== "auto" ? resolvedProvider : modelPlan.started.provider },
      allowlist: modelPlan.allowlist,
    });
    for (const warning of check.warnings) {
      await ctx.onLog("stdout", `[hermes] Warning: ${warning}\n`);
    }
    if (check.violation) {
      await ctx.onLog("stderr", `[hermes] ${check.violation}\n`);
      executionResult.errorCode = "hermes_model_not_allowed";
      executionResult.errorFamily = "configuration";
      executionResult.errorMessage = check.violation;
    }
  }

  // Set resultJson so Paperclip can persist run metadata (used for UI display + auto-comments)
  executionResult.resultJson = {
    result: parsed.response || "",
    session_id: parsed.sessionId || null,
    usage: parsed.usage || null,
    cost_usd: parsed.costUsd ?? null,
    ...(microvacQuota.start || microvacQuota.end ? { microvacQuota } : {}),
  };

  // Store session ID for next run
  if (persistSession && parsed.sessionId) {
    executionResult.sessionParams = { sessionId: parsed.sessionId };
    executionResult.sessionDisplayId = parsed.sessionId.slice(0, 16);
  }

  return executionResult;
}
