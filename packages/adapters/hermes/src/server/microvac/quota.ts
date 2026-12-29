// Microvac hook point (ADR 0041): the subscription quota of a `hermes_local`
// agent comes from Hermes itself, through the `microvac-guard` plugin. The
// plugin prints one snapshot (the ADR's "Contract") from its command
// `hermes microvac quota --json` (polled by the server) and from its run hook
// (`MICROVAC_QUOTA {"phase","snapshot"}` stderr lines, saved on the run).

import { spawn } from "node:child_process";
import { HERMES_CLI } from "../../shared/constants.js";
import { runHermesHome } from "./run-model.js";

export interface HermesQuotaWindow {
  /** `5h`, `7d`, `<windowSec>s`, else the lowercased label: matches `quota_percent` window keys. */
  key: string;
  label: string;
  /** Window length in seconds; null when Hermes does not publish it. */
  windowSec: number | null;
  usedPercent: number;
  resetsAt: string | null;
}

export interface HermesQuotaAccount {
  provider: string;
  /** Account principal Hermes reports, or null. */
  identity: string | null;
  plan: string | null;
  /** Short reason when the account could not be read; `windows` is then empty. */
  error: string | null;
  /** Measurement time for this account, when different from the snapshot time. */
  fetchedAt?: string;
  windows: HermesQuotaWindow[];
}

export interface HermesQuotaSnapshot {
  version: 1;
  fetchedAt: string;
  accounts: HermesQuotaAccount[];
}

/** Readings saved on a run as `resultJson.microvacQuota`: first `start`, last `end`. */
export interface HermesRunQuota {
  start?: HermesQuotaSnapshot;
  end?: HermesQuotaSnapshot;
}

export const MICROVAC_QUOTA_LINE_PREFIX = "MICROVAC_QUOTA ";
export const HERMES_QUOTA_COMMAND_ARGS = ["microvac", "quota", "--json"] as const;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function nullableString(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : undefined;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && Number.isFinite(Date.parse(value));
}

function parseWindow(value: unknown): HermesQuotaWindow | null {
  const window = record(value);
  if (!window) return null;
  const { key, label, windowSec, usedPercent, resetsAt } = window;
  if (typeof key !== "string" || !key.trim() || typeof label !== "string") return null;
  if (typeof usedPercent !== "number" || !Number.isFinite(usedPercent)) return null;
  const seconds = windowSec === null || windowSec === undefined ? null : windowSec;
  if (seconds !== null && (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0)) return null;
  if (resetsAt !== null && resetsAt !== undefined && !isTimestamp(resetsAt)) return null;
  return { key, label, windowSec: seconds, usedPercent, resetsAt: isTimestamp(resetsAt) ? resetsAt : null };
}

function parseAccount(value: unknown): HermesQuotaAccount | null {
  const account = record(value);
  if (!account || typeof account.provider !== "string" || !account.provider.trim()) return null;
  const identity = nullableString(account.identity);
  const plan = nullableString(account.plan);
  const error = nullableString(account.error);
  if (identity === undefined || plan === undefined || error === undefined) return null;
  if (!Array.isArray(account.windows)) return null;
  if (account.fetchedAt !== undefined && !isTimestamp(account.fetchedAt)) return null;
  const windows = error ? [] : account.windows.map(parseWindow).filter((w): w is HermesQuotaWindow => w !== null);
  return { provider: account.provider, identity: identity || null, plan: plan || null, error: error || null, windows,
    ...(isTimestamp(account.fetchedAt) ? { fetchedAt: account.fetchedAt } : {}) };
}

/**
 * Validates a snapshot from the plugin. Returns null when the envelope is not
 * the contract (version, fetchedAt, accounts); a malformed account or window
 * is dropped, so its quota reads as missing.
 */
export function parseHermesQuotaSnapshot(value: unknown): HermesQuotaSnapshot | null {
  const snapshot = record(value);
  if (!snapshot || snapshot.version !== 1 || !isTimestamp(snapshot.fetchedAt) || !Array.isArray(snapshot.accounts)) {
    return null;
  }
  return {
    version: 1,
    fetchedAt: snapshot.fetchedAt,
    accounts: snapshot.accounts.map(parseAccount).filter((a): a is HermesQuotaAccount => a !== null),
  };
}

function stripCarriageReturn(line: string): string {
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

export function isMicrovacQuotaLine(line: string): boolean {
  return stripCarriageReturn(line).startsWith(MICROVAC_QUOTA_LINE_PREFIX);
}

/** Removes the `MICROVAC_QUOTA` lines from a stderr text (they are data, not errors). */
export function stripMicrovacQuotaLines(text: string): string {
  if (!text.includes(MICROVAC_QUOTA_LINE_PREFIX)) return text;
  return text
    .split("\n")
    .filter((line) => !isMicrovacQuotaLine(line))
    .join("\n");
}

/** The first `start` and the last `end` reading among `MICROVAC_QUOTA` lines. */
export function collectMicrovacQuota(lines: Iterable<string>): HermesRunQuota {
  const quota: HermesRunQuota = {};
  for (const raw of lines) {
    const line = stripCarriageReturn(raw);
    if (!line.startsWith(MICROVAC_QUOTA_LINE_PREFIX)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line.slice(MICROVAC_QUOTA_LINE_PREFIX.length));
    } catch {
      continue;
    }
    const reading = record(parsed);
    const snapshot = parseHermesQuotaSnapshot(reading?.snapshot);
    if (!reading || !snapshot) continue;
    if (reading.phase === "start" && !quota.start) quota.start = snapshot;
    if (reading.phase === "end") quota.end = snapshot;
  }
  return quota;
}

/** Readings from a run's whole stderr text. */
export function extractMicrovacQuota(stderr: string): HermesRunQuota {
  return stderr.includes(MICROVAC_QUOTA_LINE_PREFIX) ? collectMicrovacQuota(stderr.split("\n")) : {};
}

/**
 * Streaming filter for the run log: keeps `MICROVAC_QUOTA` lines out of the
 * stderr shown to the user (Paperclip renders stderr as errors), even when a
 * line arrives split across chunks, and remembers them for the run result.
 */
export function createMicrovacQuotaLogFilter() {
  let carry = "";
  const lines: string[] = [];
  const mayBecomeQuotaLine = (partial: string) =>
    partial.startsWith(MICROVAC_QUOTA_LINE_PREFIX) || MICROVAC_QUOTA_LINE_PREFIX.startsWith(partial);
  return {
    push(chunk: string): string {
      const text = carry + chunk;
      carry = "";
      if (!text.includes("MICROVAC_QUOTA") && !mayBecomeQuotaLine(text.slice(text.lastIndexOf("\n") + 1))) {
        return text;
      }
      const parts = text.split("\n");
      const tail = parts.pop() ?? "";
      let kept = "";
      for (const part of parts) {
        if (isMicrovacQuotaLine(part)) lines.push(part);
        else kept += `${part}\n`;
      }
      if (tail && mayBecomeQuotaLine(tail)) carry = tail;
      else kept += tail;
      return kept;
    },
    flush(): string {
      const rest = carry;
      carry = "";
      if (isMicrovacQuotaLine(rest)) {
        lines.push(rest);
        return "";
      }
      return rest;
    },
    lines(): string[] {
      return [...lines];
    },
  };
}

export interface HermesQuotaProfile {
  /** The run's resolved `HERMES_HOME`: the profile key of the readings. */
  hermesHome: string;
  /** The Hermes command the adapter runs (a configured wrapper passes non-chat commands through). */
  hermesCommand: string;
}

/** The Hermes profile and binary a `hermes_local` agent's runs use. */
export function hermesQuotaProfileForAgent(adapterConfig: Record<string, unknown>): HermesQuotaProfile | null {
  if (!record(adapterConfig)) return null;
  const hermesHome = runHermesHome(adapterConfig);
  // Same resolution as `resolveHermesCommand` in execute.ts (not imported: execute imports this module).
  const configured = [adapterConfig.hermesCommand, adapterConfig.command].find(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  const hermesCommand = configured ?? HERMES_CLI;
  if (!hermesHome || !hermesCommand) return null;
  return { hermesHome, hermesCommand };
}

export interface ReadHermesQuotaOptions {
  hermesHome: string;
  hermesCommand: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * Runs `<hermesCommand> microvac quota --json` on the profile and returns its
 * snapshot, or null on any failure (spawn error, timeout, non-zero exit,
 * output that is not the contract): no reading.
 */
export type HermesQuotaReadFailure = "spawn_failed" | "timeout" | "output_too_large" | "command_failed" | "invalid_output";
export type HermesQuotaReadResult = { ok: true; snapshot: HermesQuotaSnapshot } | { ok: false; reason: HermesQuotaReadFailure };

export async function readHermesQuotaSnapshot(options: ReadHermesQuotaOptions): Promise<HermesQuotaSnapshot | null> {
  const result = await readHermesQuotaSnapshotResult(options);
  return result.ok ? result.snapshot : null;
}

export async function readHermesQuotaSnapshotResult(options: ReadHermesQuotaOptions): Promise<HermesQuotaReadResult> {
  const result = await readQuotaCommandResult(options, [], parseHermesQuotaSnapshot);
  return result.ok ? { ok: true, snapshot: result.value } : result;
}

export type HermesQuotaIdentity = { provider: string; identity: string };

export function readHermesQuotaIdentities(options: ReadHermesQuotaOptions): Promise<HermesQuotaIdentity[] | null> {
  return readQuotaCommand(options, ["--identities"], (value) => {
    const envelope = record(value);
    if (!envelope || envelope.version !== 1 || !Array.isArray(envelope.accounts) || envelope.accounts.length === 0) return null;
    const identities: HermesQuotaIdentity[] = [];
    for (const raw of envelope.accounts) {
      const account = record(raw);
      if (!account || typeof account.provider !== "string" || !account.provider.trim() ||
          typeof account.identity !== "string" || !account.identity.trim()) return null;
      identities.push({ provider: account.provider, identity: account.identity });
    }
    return identities;
  });
}

async function readQuotaCommand<T>(options: ReadHermesQuotaOptions, args: string[], parse: (value: unknown) => T | null): Promise<T | null> {
  const result = await readQuotaCommandResult(options, args, parse);
  return result.ok ? result.value : null;
}

function readQuotaCommandResult<T>(options: ReadHermesQuotaOptions, args: string[], parse: (value: unknown) => T | null): Promise<{ ok: true; value: T } | { ok: false; reason: HermesQuotaReadFailure }> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let size = 0;
    let timer: NodeJS.Timeout | undefined;
    const finish = (result: { ok: true; value: T } | { ok: false; reason: HermesQuotaReadFailure }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(options.hermesCommand, [...HERMES_QUOTA_COMMAND_ARGS, ...args], {
        env: { ...process.env, ...options.env, HERMES_HOME: options.hermesHome },
        stdio: ["ignore", "pipe", "ignore"],
        shell: false,
        windowsHide: true,
      });
    } catch {
      finish({ ok: false, reason: "spawn_failed" });
      return;
    }
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ ok: false, reason: "timeout" });
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_OUTPUT_BYTES) {
        child.kill("SIGKILL");
        finish({ ok: false, reason: "output_too_large" });
        return;
      }
      stdout += chunk;
    });
    child.on("error", () => finish({ ok: false, reason: "spawn_failed" }));
    child.on("close", (code) => {
      if (code !== 0) return finish({ ok: false, reason: "command_failed" });
      try {
        const value = parse(JSON.parse(stdout.trim()));
        finish(value === null ? { ok: false, reason: "invalid_output" } : { ok: true, value });
      } catch {
        finish({ ok: false, reason: "invalid_output" });
      }
    });
  });
}
