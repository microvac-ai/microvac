// Floorplan isolated executor (MON-1756), ADR 0034
// (docs/microvac/adr/0034-floorplan-egress-isolation.md, sous-tranche of
// MON-1754, itself sous-tranche 2/3 of MON-1743).
//
// Calqued on archify-executor.ts (same cgroup v2 CPU/memory/PIDs hard
// limits, same kill-and-confirmed-descendants-stopped contract, same
// fork-before-attach-race fix via cgroup-sandbox.ts's spawnAttachedToCgroup)
// but with one deliberately different guarantee: Floorplan's sandboxed
// process must reach exactly one LLM provider host, never nothing
// (archify-executor.ts's `--unshare-net` would defeat Floorplan's whole
// purpose) and never anything else (`--share-net` unrestricted would let a
// compromised/malicious analyzed repository + agent process reach whatever
// the host itself can reach). Per `rules/module-boundaries.mdc`, this is a
// distinct module, not a flag on archify-executor.ts: "no network at all"
// and "network to exactly one allow-listed host" are different enough
// guarantees to document and test independently (ADR 0034's Decision).
//
// The restriction is enforced outside bubblewrap entirely, at the kernel,
// via an `nft` rule scoped to this run's own cgroup v2 path (bubblewrap has
// no partial-network-namespace mode). Before the sandboxed process is
// exec'd, this module (never the sandbox) resolves `llmProviderHost` via
// DNS exactly once and installs two rules in a persistent `inet
// floorplan_egress` table's `egress` chain (hooked at `output`, default
// policy `accept`, so nothing *outside* this run's cgroup is ever
// affected): an ALLOW for the resolved IP(s) on `llmProviderPort`, added
// before a per-cgroup catch-all DROP. Both rules are tracked by their nft
// rule handle (`--echo --handle`) and removed by that handle in the same
// teardown step that already confirms the cgroup empty and removes its
// directory — a run leaves no residual allowlist behind either way.
//
// Resolving *which* host is "the calling company's LLM provider" — i.e.
// picking a provider/credential out of that company's own configuration —
// is deliberately NOT this module's job (module-boundaries.mdc: that
// business lookup belongs to Floorplan's own integration, MON-1743's
// follow-up tranche, the same way archify-executor.ts never decides what
// Archify analyzes). This module is handed an already-chosen
// `llmProviderHost` (and, by the caller, whatever credential env var that
// company's configuration resolves to); what IS this module's own
// guarantee is that the hostname given to it is singular, resolves via DNS
// exactly once outside the sandbox, and nothing else is ever reachable
// from inside it. A hostname that does not resolve (unset, typo'd,
// temporarily unreachable DNS, ...) is reported `llm_provider_unresolvable`
// — fail-closed, matching every other guarantee in this file — rather than
// silently falling back to no restriction or to a stale/cached address.
//
// DNS is NOT allowed inside the sandbox at all: only the IP(s) this module
// itself resolved are ever allow-listed, so the sandboxed process has no
// way to resolve or reach any other name or address (ADR 0034's rejected
// alternative: allowing DNS and filtering by destination IP after
// resolution would let a sandboxed process resolve a different name to an
// allow-listed IP, or abuse DoH to the one allowed host to resolve
// anything).
//
// `checkFloorplanExecutorAvailability()` additionally verifies, with a
// dry-run add-then-remove of a throwaway nft table (same capability nft
// needs for any real rule), that this process can actually manage nft
// rules on this host (CAP_NET_ADMIN, or root) — refusing
// `egress_allowlist_unavailable` otherwise. It never falls back to
// unrestricted `--share-net`.

import { execFileSync, type ChildProcess } from "node:child_process";
import { lookup as dnsLookup } from "node:dns/promises";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  type AcquiredCgroup,
  CGROUP_ROOT,
  acquireChildCgroup as acquireSandboxChildCgroup,
  killCgroupAndWait,
  minimalEnv,
  readCgroupCpuUsageUsec,
  removeCgroupDirectory,
  resetCgroupSandboxSelfRelocationForTests,
  resolveCgroupBaseDir as resolveSandboxCgroupBaseDir,
  spawnAttachedToCgroup,
  waitForCgroupEmpty,
} from "./cgroup-sandbox.js";

export const FLOORPLAN_EXECUTOR_CGROUP_BASE_ENV = "PAPERCLIP_FLOORPLAN_EXECUTOR_CGROUP_BASE";
export const FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV = "PAPERCLIP_FLOORPLAN_EXECUTOR_BWRAP_COMMAND";
export const FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV = "PAPERCLIP_FLOORPLAN_EXECUTOR_NFT_COMMAND";
/** Test-only knob, mirrors ARCHIFY_EXECUTOR_SHELL_COMMAND_ENV: forces a Node-level async spawn error deterministically. */
export const FLOORPLAN_EXECUTOR_SHELL_COMMAND_ENV = "PAPERCLIP_FLOORPLAN_EXECUTOR_SHELL_COMMAND";

/** Test-only: forces the next acquireChildCgroup call to retry self-relocation and base-dir resolution. */
export function resetFloorplanExecutorSelfRelocationForTests(): void {
  resetCgroupSandboxSelfRelocationForTests();
}

const REQUIRED_CONTROLLERS = ["cpu", "memory", "pids"] as const;
const SELF_PARKING_CGROUP_NAME = "floorplan-executor-self";
const NFT_FAMILY = "inet";
const NFT_TABLE = "floorplan_egress";
const NFT_CHAIN = "egress";
/**
 * `socket cgroupv2 level <n> "<path>"` matches against the ancestor of the
 * socket's own cgroup that sits exactly `n` levels below the cgroup v2
 * root. `path` is NOT the on-disk filesystem path: nft resolves it
 * relative to the cgroup v2 mount itself (CGROUP_ROOT), with no leading
 * slash — passing the full `/sys/fs/cgroup/...` path nft was actually
 * given makes it look for a cgroup literally nested under its own root
 * ("cgroupv2 path fails: No such file or directory"), even though the
 * directory exists on disk at that exact absolute path. The depth of
 * this run's own acquired cgroup under CGROUP_ROOT is host- and
 * harness-dependent (a bare delegated cgroup vs. one nested one level
 * deeper inside e.g. `systemd-run --scope`'s own unit), so both the
 * level and the relative path must be measured from the actual
 * filesystem path rather than assumed constant — this module must never
 * silently swallow a wrong one into an unrestricted `--share-net`
 * fallback.
 */
function cgroupRelativePathOf(cgroupDir: string): string {
  return path
    .relative(CGROUP_ROOT, cgroupDir)
    .split(path.sep)
    .filter((segment) => segment.length > 0)
    .join("/");
}

function cgroupLevelOf(cgroupDir: string): number {
  return cgroupRelativePathOf(cgroupDir).split("/").filter((segment) => segment.length > 0).length;
}

export type FloorplanExecutorRefusalReason =
  | "platform_unsupported"
  | "bwrap_unavailable"
  | "cgroup_v2_unavailable"
  | "cgroup_delegation_unavailable"
  | "egress_allowlist_unavailable"
  | "llm_provider_unresolvable"
  | "descendants_not_confirmed_stopped";

export type FloorplanExecutorLimitHit = "memory" | "pids" | "cpu_seconds" | "wall_clock_ms" | null;

export interface FloorplanExecutorLimits {
  /** Hard cap, enforced by the kernel via memory.max. */
  memoryBytes: number;
  /** Hard cap, enforced by the kernel via pids.max. */
  maxProcesses: number;
  /** Aggregate CPU time across every process in the cgroup; monitored (best-effort), see archify-executor.ts's identical caveat. */
  cpuSeconds: number;
  /** Enforced by this module's own timer, independent of the cgroup. */
  wallClockMs: number;
  /** How often the CPU-seconds monitor polls cpu.stat. Default 250ms. */
  cpuPollIntervalMs?: number;
}

export interface FloorplanExecutorRunOptions {
  /** Absolute path to the executable, resolved by the caller (e.g. the Floorplan CLI binary). */
  command: string;
  args?: string[];
  /** Workspace the child may read/write; everything else is read-only or absent. Must be absolute. */
  workspaceDir: string;
  limits: FloorplanExecutorLimits;
  /** Extra host paths to bind read-only, beyond /usr, /bin, /lib, /lib64. See archify-executor.ts's identical option. */
  extraReadOnlyPaths?: string[];
  /**
   * Hostname of the single LLM provider this run may reach, chosen by the
   * caller from the calling company's own configuration (this module does
   * not resolve "which provider" — see file header). Resolved to its
   * current IP(s) once, outside the sandbox, before anything is spawned.
   */
  llmProviderHost: string;
  /** TCP port the allow-listed host is reachable on. Default 443. */
  llmProviderPort?: number;
  /**
   * Extra env vars to hand the sandboxed process beyond the minimal
   * PATH/HOME/LANG/TERM set (e.g. the company's own LLM credential,
   * resolved by the caller from that company's configuration — never
   * logged or written into the analyzed snapshot by this module).
   */
  env?: Record<string, string>;
}

export type FloorplanExecutorRunResult =
  | {
      ok: true;
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      limitHit: FloorplanExecutorLimitHit;
      wallClockMs: number;
      descendantsConfirmedStopped: true;
      cpuAccountingUnavailable: boolean;
    }
  | { ok: false; reason: FloorplanExecutorRefusalReason; detail: string };

const activeCgroupDirectories = new Set<string>();
/** nft rule handles tracked per active cgroup dir, so teardown can remove exactly this run's two rules by handle without touching any other run's. */
const activeNftHandles = new Map<string, { allowHandle: string; dropHandle: string }>();

const ALLOWED_CHILD_ENV_KEYS = ["PATH", "HOME", "LANG", "TERM"] as const;

function minimalChildEnv(extra: Record<string, string> | undefined): Record<string, string> {
  return { ...minimalEnv(ALLOWED_CHILD_ENV_KEYS, { HOME: "/tmp" }), ...(extra ?? {}) };
}

function isBwrapAvailable(command: string): boolean {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function nftCommand(): string {
  return process.env[FLOORPLAN_EXECUTOR_NFT_COMMAND_ENV]?.trim() || "nft";
}

function execNft(args: string[]): string {
  return execFileSync(nftCommand(), args, { encoding: "utf8" });
}

function resolveCgroupBaseDir(): string | null {
  return resolveSandboxCgroupBaseDir(process.env[FLOORPLAN_EXECUTOR_CGROUP_BASE_ENV]);
}

function acquireChildCgroup(baseDir: string, controllers: readonly string[]): AcquiredCgroup | null {
  return acquireSandboxChildCgroup(baseDir, controllers, { namePrefix: "floorplan-exec-", selfParkingDirName: SELF_PARKING_CGROUP_NAME });
}

/**
 * Dry-run proof that this process can actually manage nft rules on this
 * host (CAP_NET_ADMIN, or root): adds then immediately removes a uniquely
 * named throwaway table, never touching the persistent NFT_TABLE this
 * module installs real allowlist rules into. Any failure (nft missing,
 * permission denied, ...) means the real allowlist cannot be set up
 * either, so the caller refuses `egress_allowlist_unavailable` rather than
 * ever falling back to `--share-net` unrestricted.
 */
function probeNftCapability(): boolean {
  const probeTable = `floorplan_probe_${crypto.randomBytes(6).toString("hex")}`;
  try {
    execNft(["add", "table", NFT_FAMILY, probeTable]);
  } catch {
    return false;
  }
  try {
    execNft(["delete", "table", NFT_FAMILY, probeTable]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates NFT_TABLE/NFT_CHAIN if they do not already exist. `nft add
 * table`/`nft add chain` are both idempotent (a no-op success when the
 * object already exists, unlike `nft create ...` which would error) so
 * this is safe to call before every run, not just once per process
 * lifetime. The chain's own default policy stays `accept`: only a rule
 * scoped to one run's own cgroup path (installed per-run below) ever
 * drops anything, so no other cgroup's traffic is affected by this table
 * existing.
 */
function ensureBaseChainExists(): boolean {
  try {
    execNft(["add", "table", NFT_FAMILY, NFT_TABLE]);
    execNft(["add", "chain", NFT_FAMILY, NFT_TABLE, NFT_CHAIN, "{", "type", "filter", "hook", "output", "priority", "filter;", "policy", "accept;", "}"]);
    return true;
  } catch {
    return false;
  }
}

function parseNftHandle(echoed: string): string | null {
  const match = /#\s*handle\s+(\d+)/.exec(echoed);
  return match ? match[1] : null;
}

/**
 * Installs this run's two rules: an ALLOW for `ips`:`port`, added before a
 * catch-all DROP, both matched only against `cgroupDir`'s own cgroup v2
 * path via `socket cgroupv2 level`. Returns the handles needed to remove
 * exactly these two rules later, or null if either add failed (the caller
 * refuses the whole run rather than spawn anything with a half-installed
 * or missing allowlist).
 */
function installEgressAllowlistRule(cgroupDir: string, ips: string[], port: number): { allowHandle: string; dropHandle: string } | null {
  if (!ensureBaseChainExists()) return null;
  const cgroupMatch = ["socket", "cgroupv2", "level", String(cgroupLevelOf(cgroupDir)), `"${cgroupRelativePathOf(cgroupDir)}"`];
  let allowHandle: string | null = null;
  try {
    const ipSet = ips.length === 1 ? ips[0] : `{ ${ips.join(", ")} }`;
    const echoed = execNft([
      "--echo",
      "--handle",
      "add",
      "rule",
      NFT_FAMILY,
      NFT_TABLE,
      NFT_CHAIN,
      ...cgroupMatch,
      "ip",
      "daddr",
      ipSet,
      "tcp",
      "dport",
      String(port),
      "accept",
    ]);
    allowHandle = parseNftHandle(echoed);
  } catch {
    allowHandle = null;
  }
  if (!allowHandle) return null;
  let dropHandle: string | null = null;
  try {
    const echoed = execNft(["--echo", "--handle", "add", "rule", NFT_FAMILY, NFT_TABLE, NFT_CHAIN, ...cgroupMatch, "drop"]);
    dropHandle = parseNftHandle(echoed);
  } catch {
    dropHandle = null;
  }
  if (!dropHandle) {
    // Best effort: remove the lone ALLOW rule rather than leave a run with
    // only an allow and no catch-all drop (that would be more permissive
    // than this module ever promises).
    try {
      execNft(["delete", "rule", NFT_FAMILY, NFT_TABLE, NFT_CHAIN, "handle", allowHandle]);
    } catch {
      // Left for an operator purge pass; the whole run refuses regardless.
    }
    return null;
  }
  return { allowHandle, dropHandle };
}

/** Best-effort removal by handle; never throws, mirrors removeCgroupDirectory's posture. */
function removeEgressAllowlistRule(handles: { allowHandle: string; dropHandle: string } | undefined): void {
  if (!handles) return;
  for (const handle of [handles.allowHandle, handles.dropHandle]) {
    try {
      execNft(["delete", "rule", NFT_FAMILY, NFT_TABLE, NFT_CHAIN, "handle", handle]);
    } catch {
      // Left for an operator purge pass; the rule only ever matched this
      // one run's own (now-removed) cgroup path, so a leftover entry can
      // never affect a later run with a different cgroup path.
    }
  }
}

/** Test-only: exercises the nft handle-based install/remove pair directly, without requiring real cgroup v2 delegation (only CAP_NET_ADMIN). */
export function installEgressAllowlistRuleForTests(cgroupDir: string, ips: string[], port: number) {
  return installEgressAllowlistRule(cgroupDir, ips, port);
}
export function removeEgressAllowlistRuleForTests(handles: { allowHandle: string; dropHandle: string } | undefined): void {
  removeEgressAllowlistRule(handles);
}
export function probeNftCapabilityForTests(): boolean {
  return probeNftCapability();
}

/**
 * Resolves `host` to its current IP address(es) via a single DNS lookup
 * done here, outside the sandbox (ADR 0034: the sandboxed process never
 * gets to resolve anything itself). Returns null on any lookup failure —
 * unset, typo'd, or a transient DNS outage are all indistinguishable from
 * "this run cannot prove which single host it may reach", so the caller
 * refuses `llm_provider_unresolvable` rather than guessing or reusing a
 * stale address.
 */
async function resolveLlmProviderHostIps(host: string): Promise<string[] | null> {
  const trimmed = host.trim();
  if (!trimmed) return null;
  try {
    const results = await dnsLookup(trimmed, { all: true, verbatim: true });
    const ips = results.map((r) => r.address).filter(Boolean);
    return ips.length > 0 ? ips : null;
  } catch {
    return null;
  }
}

/** Test-only: exercises resolveLlmProviderHostIps' DNS lookup directly. */
export function resolveLlmProviderHostIpsForTests(host: string): Promise<string[] | null> {
  return resolveLlmProviderHostIps(host);
}

/**
 * Checks every guarantee this module claims, without requiring a real
 * `llmProviderHost` (the DNS resolvability of the one this run will
 * actually use is instead checked by `runFloorplanIsolatedExecutor` itself,
 * right before acquiring a cgroup, since it is run-specific — see
 * `llm_provider_unresolvable` there). Call this ahead of a batch of runs to
 * fail fast on every *host-level* guarantee with one explicit reason.
 */
export function checkFloorplanExecutorAvailability(): { ok: true } | { ok: false; reason: FloorplanExecutorRefusalReason; detail: string } {
  if (process.platform !== "linux") {
    return { ok: false, reason: "platform_unsupported", detail: "Floorplan's isolated executor requires Linux (bubblewrap + cgroup v2 + nftables)." };
  }
  const bwrapCommand = process.env[FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV]?.trim() || "bwrap";
  if (!isBwrapAvailable(bwrapCommand)) {
    return { ok: false, reason: "bwrap_unavailable", detail: `"${bwrapCommand}" is not runnable on this host/image.` };
  }
  if (!fs.existsSync(path.join(CGROUP_ROOT, "cgroup.controllers"))) {
    return { ok: false, reason: "cgroup_v2_unavailable", detail: `cgroup v2 is not mounted at ${CGROUP_ROOT}.` };
  }
  const baseDir = resolveCgroupBaseDir();
  if (!baseDir) {
    return { ok: false, reason: "cgroup_v2_unavailable", detail: "Could not resolve this process's own cgroup v2 path from /proc/self/cgroup." };
  }
  const probe = acquireChildCgroup(baseDir, REQUIRED_CONTROLLERS);
  if (!probe) {
    return {
      ok: false,
      reason: "cgroup_delegation_unavailable",
      detail: `Could not create a child cgroup with cpu/memory/pids delegated under ${baseDir}. See doc/floorplan-executor.md's operator requirement.`,
    };
  }
  const hasCgroupKill = fs.existsSync(path.join(probe.dir, "cgroup.kill"));
  removeCgroupDirectory(probe.dir);
  if (!hasCgroupKill) {
    return { ok: false, reason: "cgroup_v2_unavailable", detail: "This kernel's cgroup v2 does not expose cgroup.kill (requires Linux 5.14+)." };
  }
  if (!probeNftCapability()) {
    return {
      ok: false,
      reason: "egress_allowlist_unavailable",
      detail: "Could not add/remove a throwaway nft table: this process lacks CAP_NET_ADMIN (or root) to manage the per-run LLM egress allowlist. See doc/floorplan-executor.md's operator requirement.",
    };
  }
  return { ok: true };
}

function isDescendantsUnconfirmedResult(result: FloorplanExecutorRunResult): boolean {
  return !result.ok && result.reason === "descendants_not_confirmed_stopped";
}

/** Test-only: exposes isDescendantsUnconfirmedResult's classification directly. */
export function isDescendantsUnconfirmedResultForTests(result: FloorplanExecutorRunResult): boolean {
  return isDescendantsUnconfirmedResult(result);
}

/**
 * Runs one command under bubblewrap with `--share-net` (the sandbox joins
 * the host's own network namespace — bubblewrap has no partial-namespace
 * mode) plus a kernel-enforced `nft` egress allowlist scoped to this run's
 * own cgroup v2 path, restricting reachability to exactly
 * `llmProviderHost`'s resolved IP(s) on `llmProviderPort`. Refuses before
 * spawning anything if any guarantee cannot be set up — see
 * `checkFloorplanExecutorAvailability` and this function's own
 * `llm_provider_unresolvable` check below.
 */
export async function runFloorplanIsolatedExecutor(options: FloorplanExecutorRunOptions): Promise<FloorplanExecutorRunResult> {
  const availability = checkFloorplanExecutorAvailability();
  if (!availability.ok) return availability;

  const ips = await resolveLlmProviderHostIps(options.llmProviderHost);
  if (!ips) {
    return {
      ok: false,
      reason: "llm_provider_unresolvable",
      detail: `Could not resolve "${options.llmProviderHost}" to at least one IP address; refusing rather than run unconfined or reuse a stale address.`,
    };
  }

  const baseDir = resolveCgroupBaseDir()!;
  const cgroup = acquireChildCgroup(baseDir, REQUIRED_CONTROLLERS);
  if (!cgroup) {
    return {
      ok: false,
      reason: "cgroup_delegation_unavailable",
      detail: `Lost cgroup delegation under ${baseDir} between availability check and run (race, or a concurrent caller exhausted it).`,
    };
  }

  const handles = installEgressAllowlistRule(cgroup.dir, ips, options.llmProviderPort ?? 443);
  if (!handles) {
    removeCgroupDirectory(cgroup.dir);
    return {
      ok: false,
      reason: "egress_allowlist_unavailable",
      detail: `Could not install the nft egress allowlist rules for cgroup ${cgroup.dir}.`,
    };
  }

  activeCgroupDirectories.add(cgroup.dir);
  activeNftHandles.set(cgroup.dir, handles);
  const result = await runFloorplanIsolatedExecutorInCgroup(options, cgroup, Date.now());
  if (!isDescendantsUnconfirmedResult(result)) {
    // MON-1582-style posture (mirrors archify-executor.ts): only forget
    // this cgroup/nft handles once descendants are confirmed gone, so an
    // unconfirmed-stop refusal is never silently dropped from either
    // tracking set and a later retry can still find it.
    removeEgressAllowlistRule(activeNftHandles.get(cgroup.dir));
    activeNftHandles.delete(cgroup.dir);
    activeCgroupDirectories.delete(cgroup.dir);
  }
  return result;
}

async function runFloorplanIsolatedExecutorInCgroup(
  options: FloorplanExecutorRunOptions,
  cgroup: { dir: string },
  startedAt: number,
): Promise<FloorplanExecutorRunResult> {
  try {
    fs.writeFileSync(path.join(cgroup.dir, "memory.max"), String(Math.max(1, Math.floor(options.limits.memoryBytes))));
    fs.writeFileSync(path.join(cgroup.dir, "pids.max"), String(Math.max(1, Math.floor(options.limits.maxProcesses))));
    try {
      fs.writeFileSync(path.join(cgroup.dir, "memory.swap.max"), "0");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  } catch (err) {
    removeCgroupDirectory(cgroup.dir);
    return { ok: false, reason: "cgroup_delegation_unavailable", detail: `Could not set memory.max/pids.max: ${(err as Error).message}` };
  }

  const bwrapCommand = process.env[FLOORPLAN_EXECUTOR_BWRAP_COMMAND_ENV]?.trim() || "bwrap";
  const workspaceDir = path.resolve(options.workspaceDir);
  const bwrapArgs = [
    "--die-with-parent",
    "--new-session",
    "--unshare-user",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--share-net", // Deliberately NOT --unshare-net: this run must reach exactly llmProviderHost, see file header. The restriction is enforced below via nft, scoped to this run's own cgroup path, never by bubblewrap's own namespace mechanics (it has no partial-network-namespace mode).
    "--unshare-pid",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--ro-bind",
    "/usr",
    "/usr",
    "--ro-bind",
    "/bin",
    "/bin",
    "--ro-bind-try",
    "/lib",
    "/lib",
    "--ro-bind-try",
    "/lib64",
    "/lib64",
    "--tmpfs",
    "/tmp",
    ...(options.extraReadOnlyPaths ?? []).filter((p) => path.isAbsolute(p)).flatMap((p) => ["--ro-bind-try", p, p]),
    "--bind",
    workspaceDir,
    workspaceDir,
    "--chdir",
    workspaceDir,
    "--",
    options.command,
    ...(options.args ?? []),
  ];

  let limitHit: FloorplanExecutorLimitHit = null;
  let child: ChildProcess;
  const cgroupProcsPath = path.join(cgroup.dir, "cgroup.procs");
  try {
    child = spawnAttachedToCgroup(cgroupProcsPath, bwrapCommand, bwrapArgs, {
      shellCommand: process.env[FLOORPLAN_EXECUTOR_SHELL_COMMAND_ENV],
      env: minimalChildEnv(options.env),
    });
  } catch (err) {
    removeCgroupDirectory(cgroup.dir);
    return { ok: false, reason: "bwrap_unavailable", detail: `Failed to spawn bwrap: ${(err as Error).message}` };
  }

  const asyncSpawnError: { current: Error | null } = { current: null };
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
    child.once("error", (err) => {
      asyncSpawnError.current = err;
      resolve({ code: null, signal: null });
    });
  });

  try {
    if (child.pid) fs.writeFileSync(cgroupProcsPath, String(child.pid));
  } catch {
    child.kill("SIGKILL");
    return refuseCgroupAttachFailure(cgroup.dir);
  }

  const cpuPollIntervalMs = options.limits.cpuPollIntervalMs ?? 250;
  const cpuBudgetUsec = Math.max(1, Math.floor(options.limits.cpuSeconds * 1_000_000));
  let stopped = false;
  let cpuAccountingUnavailable = false;
  const stopMonitors = (): void => {
    stopped = true;
  };

  const wallClockTimer = setTimeout(() => {
    if (limitHit === null) limitHit = "wall_clock_ms";
    void killCgroupAndWait(cgroup.dir);
  }, options.limits.wallClockMs);
  wallClockTimer.unref?.();

  const cpuMonitor = (async () => {
    while (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, cpuPollIntervalMs));
      if (stopped) return;
      const usage = readCgroupCpuUsageUsec(cgroup.dir);
      if (usage === null) {
        cpuAccountingUnavailable = true;
        continue;
      }
      if (usage >= cpuBudgetUsec) {
        if (limitHit === null) limitHit = "cpu_seconds";
        void killCgroupAndWait(cgroup.dir);
        return;
      }
    }
  })();

  const memoryMonitor = (async () => {
    while (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, cpuPollIntervalMs));
      if (stopped) return;
      try {
        const events = fs.readFileSync(path.join(cgroup.dir, "memory.events"), "utf8");
        const match = /^oom_kill (\d+)$/m.exec(events);
        if (match && Number(match[1]) > 0 && limitHit === null) limitHit = "memory";
      } catch {
        // Best effort; the kernel's own OOM kill already happened regardless.
      }
    }
  })();
  void cpuMonitor;
  void memoryMonitor;

  const result = await exited;
  clearTimeout(wallClockTimer);
  stopMonitors();

  if (asyncSpawnError.current !== null) {
    const descendantsConfirmedStoppedAfterAsyncError = await killCgroupAndWait(cgroup.dir);
    if (!descendantsConfirmedStoppedAfterAsyncError) {
      return {
        ok: false,
        reason: "descendants_not_confirmed_stopped",
        detail: `Spawn failed asynchronously (${asyncSpawnError.current.message}) and the resulting kill did not leave the cgroup (${cgroup.dir}) confirmed empty within the confirmation window.`,
      };
    }
    removeCgroupDirectory(cgroup.dir);
    return { ok: false, reason: "bwrap_unavailable", detail: `Spawn failed asynchronously: ${asyncSpawnError.current.message}` };
  }

  if (limitHit === null) {
    try {
      const events = fs.readFileSync(path.join(cgroup.dir, "memory.events"), "utf8");
      const match = /^oom_kill (\d+)$/m.exec(events);
      if (match && Number(match[1]) > 0) limitHit = "memory";
    } catch {
      // The cgroup may already be gone; nothing more to classify from here.
    }
  }

  const descendantsConfirmedStopped = await killCgroupAndWait(cgroup.dir);
  if (descendantsConfirmedStopped) removeCgroupDirectory(cgroup.dir);

  return buildFinishedRunResult(
    descendantsConfirmedStopped,
    cgroup.dir,
    { exitCode: result.code, signal: result.signal, limitHit, wallClockMs: Date.now() - startedAt },
    cpuAccountingUnavailable,
  );
}

async function refuseCgroupAttachFailure(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<FloorplanExecutorRunResult> {
  const descendantsConfirmedStopped = await killCgroupAndWait(cgroupDir, confirmTimeoutMs);
  if (!descendantsConfirmedStopped) {
    return {
      ok: false,
      reason: "descendants_not_confirmed_stopped",
      detail: `Could not confirm the sandboxed process entered its cgroup, and the resulting SIGKILL did not leave the cgroup (${cgroupDir}) confirmed empty within the confirmation window.`,
    };
  }
  removeCgroupDirectory(cgroupDir);
  return { ok: false, reason: "cgroup_delegation_unavailable", detail: "Could not confirm the sandboxed process is in its cgroup." };
}

function buildFinishedRunResult(
  descendantsConfirmedStopped: boolean,
  cgroupDir: string,
  exitInfo: { exitCode: number | null; signal: NodeJS.Signals | null; limitHit: FloorplanExecutorLimitHit; wallClockMs: number },
  cpuAccountingUnavailable = false,
): FloorplanExecutorRunResult {
  if (!descendantsConfirmedStopped) {
    return {
      ok: false,
      reason: "descendants_not_confirmed_stopped",
      detail: `cgroup.kill did not leave the cgroup (${cgroupDir}) confirmed empty within the confirmation window; a descendant may still be running.`,
    };
  }
  return {
    ok: true,
    exitCode: exitInfo.exitCode,
    signal: exitInfo.signal,
    limitHit: exitInfo.limitHit,
    wallClockMs: exitInfo.wallClockMs,
    descendantsConfirmedStopped: true,
    cpuAccountingUnavailable,
  };
}

/** Test-only: exercises buildFinishedRunResult's ok:true/ok:false decision directly. */
export function buildFinishedRunResultForTests(
  descendantsConfirmedStopped: boolean,
  cgroupDir: string,
  exitInfo: { exitCode: number | null; signal: NodeJS.Signals | null; limitHit: FloorplanExecutorLimitHit; wallClockMs: number },
  cpuAccountingUnavailable = false,
): FloorplanExecutorRunResult {
  return buildFinishedRunResult(descendantsConfirmedStopped, cgroupDir, exitInfo, cpuAccountingUnavailable);
}

/** Stops and confirms every currently in-flight run's cgroup within timeoutMs, removing their nft handles too. Mirrors archify-executor.ts's drainActiveArchifyExecutorRuns. */
export async function drainActiveFloorplanExecutorRuns(timeoutMs = 5_000): Promise<boolean> {
  const dirs = [...activeCgroupDirectories];
  if (dirs.length === 0) return true;
  const results = await Promise.all(
    dirs.map(async (dir) => {
      const confirmed = await killCgroupAndWait(dir, timeoutMs);
      if (confirmed) {
        removeEgressAllowlistRule(activeNftHandles.get(dir));
        activeNftHandles.delete(dir);
        activeCgroupDirectories.delete(dir);
      }
      return confirmed;
    }),
  );
  return results.every(Boolean);
}

/** Non-destructive peek: true iff any floorplan-executor run is currently in flight with its cgroup not yet confirmed empty. */
export function hasActiveFloorplanExecutorRuns(): boolean {
  return activeCgroupDirectories.size > 0;
}

/** Test-only: direct visibility into which cgroups a drain would currently act on. */
export function getActiveFloorplanExecutorCgroupDirectoriesForTests(): string[] {
  return [...activeCgroupDirectories];
}

/**
 * Test-only: acquires a real, delegated child cgroup the same way a run
 * does, so nft fixture tests can install/remove an egress rule against an
 * actual cgroup v2 path at its real depth under CGROUP_ROOT — a plain
 * `/tmp` directory is not a cgroup and nft always refuses it regardless of
 * the `level` argument. Returns null exactly when
 * `checkFloorplanExecutorAvailability()` would already refuse
 * `cgroup_delegation_unavailable` on this host.
 */
export function acquireChildCgroupForTests(): AcquiredCgroup | null {
  const baseDir = resolveCgroupBaseDir();
  if (!baseDir) return null;
  return acquireChildCgroup(baseDir, REQUIRED_CONTROLLERS);
}

/** Test-only: releases a cgroup acquired via acquireChildCgroupForTests. */
export function removeCgroupDirectoryForTests(dir: string): void {
  removeCgroupDirectory(dir);
}

/** Test-only: clears the active-run registry between tests. */
export function resetFloorplanExecutorActiveCgroupsForTests(): void {
  activeCgroupDirectories.clear();
  activeNftHandles.clear();
}

export function waitForCgroupEmptyForTests(cgroupDir: string, timeoutMs: number, pollMs = 25): Promise<boolean> {
  return waitForCgroupEmpty(cgroupDir, timeoutMs, pollMs);
}

export function killCgroupAndWaitForTests(cgroupDir: string, confirmTimeoutMs = 5_000): Promise<boolean> {
  return killCgroupAndWait(cgroupDir, confirmTimeoutMs);
}
