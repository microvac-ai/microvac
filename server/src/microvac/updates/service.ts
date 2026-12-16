// Microvac core updates (ADR 0012, docs/microvac/core-updates.md): checks the
// channel, starts and follows the CLI update, rollback and version restore, and
// fires the auto-update inside its window.
//
// Durable truth is one private file next to microvac.yml (settings, last check,
// current run) plus the run's log and exit files. Every deadline is a real
// obligation: the next channel check (6 h, or sooner while the server package
// of a new version is not yet downloadable), the next update window while
// auto-update is on and a newer version exists, a drain in progress, a run in
// flight. Nothing is scheduled otherwise.

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  compareMicrovacVersions,
  crossesMinorOrMajorVersion,
  MICROVAC_DEFAULT_UPDATE_WINDOW,
  MICROVAC_DRAIN_TIMEOUT_MS,
  MICROVAC_UPDATE_CHECK_INTERVAL_MS,
  parsePreUpdateBackupFileName,
  preUpdateBackupStampToLocalIso,
  type MicrovacInstallMode,
  type MicrovacRestorableVersion,
  type MicrovacUpdateChannel,
  type MicrovacUpdateRun,
  type MicrovacUpdateRunKind,
  type MicrovacUpdateSettings,
  type MicrovacUpdateSettingsPatch,
  type MicrovacUpdateStatus,
} from "@paperclipai/shared";
import { conflict, unprocessable } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { createWorkScheduler } from "../../services/work-scheduler.js";
import {
  channelOfManifest,
  detectInstallMode,
  managedInstallLayout,
  MANUAL_UPDATE_PROCEDURE,
  readManagedInstallManifest,
  resolveCliEntry,
  type ManagedInstallLayout,
} from "./install.js";
import type { UpdateProcessHandle, UpdateProcessLauncher } from "./process.js";
import type { UpdateRegistry } from "./registry.js";

const execFileAsync = promisify(execFile);

export const PRE_UPDATE_BACKUP_SUBDIR = "pre-update";
const STATE_VERSION = 1;
/** Re-check while a new version's server package is not yet downloadable. */
const NOT_YET_INSTALLABLE_RECHECK_MS = 20 * 60 * 1000;
const DRAIN_POLL_MS = 15_000;
const RUN_POLL_MS = 5_000;
/** An auto-update fires at most this long after its window opens. */
const WINDOW_LENGTH_MS = 60 * 60 * 1000;
const LOG_LINES = 40;

interface CheckRecord {
  checkedAt: string;
  channel: MicrovacUpdateChannel;
  latestVersion: string | null;
  installable: boolean;
  /** Newer version of the channel still waiting for its server package. */
  pendingVersion?: string | null;
  error: string | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
}

interface StoredRun extends Omit<MicrovacUpdateRun, "log"> {
  handle: UpdateProcessHandle | null;
  /** End of the drain, ISO. */
  drainDeadline: string | null;
}

interface UpdateState {
  version: number;
  settings: MicrovacUpdateSettings;
  check: CheckRecord | null;
  /** Last version announced by push, so a version is announced once. */
  notifiedVersion: string | null;
  /** Local date (`YYYY-MM-DD`) of the last window an auto-update fired in. */
  lastAutoWindow: string | null;
  run: StoredRun | null;
  /** Version the server ran at its last start, to spot a change made outside the UI. */
  lastSeenVersion?: string | null;
}

export interface UpdateNotice {
  version: string;
  releaseUrl: string | null;
}

export interface CoreUpdatesOptions {
  stateFile: string;
  paperclipHome: string;
  instanceId: string;
  backupDir: string;
  currentVersion: string;
  registry: UpdateRegistry;
  launcher: UpdateProcessLauncher;
  /** Heartbeat runs still executing. */
  countActiveRuns: () => Promise<number>;
  notifyAdmins?: (notice: UpdateNotice) => Promise<void>;
  nodePath?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** Tests: the install mode instead of detecting it from this file's location. */
  installMode?: MicrovacInstallMode;
  /** Tests: replaces `node <cli> update --set-channel`. */
  setChannel?: (channel: MicrovacUpdateChannel) => Promise<void>;
}

const DEFAULT_SETTINGS: MicrovacUpdateSettings = { autoUpdate: false, window: MICROVAC_DEFAULT_UPDATE_WINDOW, notifyPush: false };

function emptyState(): UpdateState {
  return { version: STATE_VERSION, settings: { ...DEFAULT_SETTINGS }, check: null, notifiedVersion: null, lastAutoWindow: null, run: null };
}

export function isValidWindow(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function localDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Start of the window on the day of `now` (local time). */
export function windowStartOn(now: Date, window: string): Date {
  const [hours, minutes] = window.split(":").map(Number);
  const start = new Date(now);
  start.setHours(hours ?? 3, minutes ?? 0, 0, 0);
  return start;
}

/** Next time an auto-update may fire: inside today's window, else tomorrow's start. */
export function nextWindowAt(now: Date, window: string, lastAutoWindow: string | null): Date {
  const today = windowStartOn(now, window);
  const alreadyFiredToday = lastAutoWindow === localDate(today);
  if (!alreadyFiredToday && now.getTime() >= today.getTime() && now.getTime() < today.getTime() + WINDOW_LENGTH_MS) return now;
  if (!alreadyFiredToday && now.getTime() < today.getTime()) return today;
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow;
}

function isLive(run: StoredRun | null): boolean {
  return run !== null && (run.state === "draining" || run.state === "drain_timeout" || run.state === "running");
}

export class MicrovacCoreUpdates {
  private readonly layout: ManagedInstallLayout;
  private readonly scheduler = createWorkScheduler();
  private readonly now: () => Date;
  private state: UpdateState;
  private stopped = false;
  private checking: Promise<void> | null = null;

  constructor(private readonly options: CoreUpdatesOptions) {
    this.layout = managedInstallLayout(options.paperclipHome);
    this.now = options.now ?? (() => new Date());
    this.state = this.load();
  }

  // ---------------------------------------------------------------- lifecycle

  /** Restores the deadlines from the state file and finishes a run the previous server started. */
  start(): void {
    this.stopped = false;
    this.recordExternalChange();
    const run = this.state.run;
    if (run?.state === "running") this.scheduleRunPoll(0);
    else if (run?.state === "draining") this.scheduleDrainPoll(0);
    this.scheduleCheck();
    this.scheduleAutoUpdate();
  }

  stop(): void {
    this.stopped = true;
    this.scheduler.stop();
  }

  /** Next registered deadline, for tests and idle inspection. */
  nextWakeAt(): number | null {
    return this.scheduler.nextWakeAt();
  }

  // ------------------------------------------------------------------- status

  installMode(): MicrovacInstallMode {
    return this.options.installMode ?? detectInstallMode(this.layout);
  }

  async status(): Promise<MicrovacUpdateStatus> {
    const mode = this.installMode();
    const manifest = mode === "managed" ? readManagedInstallManifest(this.layout) : null;
    const current = this.options.currentVersion;
    const check = this.state.check;
    const latest = check?.latestVersion ?? null;
    const run = this.state.run;
    return {
      installMode: mode,
      currentVersion: current,
      channel: manifest ? channelOfManifest(manifest) : null,
      latestVersion: latest,
      updateAvailable: this.updateTarget() !== null,
      checkedAt: check?.checkedAt ?? null,
      checkError: check?.error ?? null,
      releaseNotes: check?.releaseNotes ?? null,
      releaseUrl: check?.releaseUrl ?? null,
      previousVersion: manifest?.previous[0]?.version ?? null,
      restorableVersions: mode === "managed" ? this.restorableVersions() : [],
      settings: { ...this.state.settings },
      run: run ? this.publicRun(run) : null,
      manualProcedure: mode === "managed" ? null : MANUAL_UPDATE_PROCEDURE,
    };
  }

  /** The version an update would install, if any: newer, downloadable, of the current channel. */
  private updateTarget(): string | null {
    if (this.installMode() !== "managed") return null;
    const manifest = readManagedInstallManifest(this.layout);
    const check = this.state.check;
    if (!manifest || !check?.latestVersion || !check.installable) return null;
    if (check.channel !== channelOfManifest(manifest)) return null;
    return compareMicrovacVersions(check.latestVersion, this.options.currentVersion) > 0 ? check.latestVersion : null;
  }

  private publicRun(run: StoredRun): MicrovacUpdateRun {
    const { handle, drainDeadline: _drainDeadline, ...rest } = run;
    return { ...rest, log: handle ? this.options.launcher.logTail(handle, LOG_LINES) : [] };
  }

  private restorableVersions(): MicrovacRestorableVersion[] {
    const dir = path.join(this.options.backupDir, PRE_UPDATE_BACKUP_SUBDIR);
    let files: string[];
    try {
      files = fs.readdirSync(dir);
    } catch {
      return [];
    }
    const newest = new Map<string, MicrovacRestorableVersion>();
    for (const file of files) {
      const name = parsePreUpdateBackupFileName(file);
      // A backup is taken when leaving `fromVersion`: it restores that version.
      if (!name || name.fromVersion === this.options.currentVersion) continue;
      const entry = { version: name.fromVersion, backupTakenAt: preUpdateBackupStampToLocalIso(name.stamp), backupFile: file };
      const known = newest.get(name.fromVersion);
      if (!known || known.backupTakenAt < entry.backupTakenAt) newest.set(name.fromVersion, entry);
    }
    return [...newest.values()].sort((left, right) => compareMicrovacVersions(right.version, left.version));
  }

  /**
   * The version changed since the last known one without a run of this server
   * (CLI update, script): record it as the last run, so a stale failure does
   * not stay on screen.
   */
  private recordExternalChange(): void {
    const current = this.options.currentVersion;
    if (this.state.lastSeenVersion === current) return;
    const run = this.state.run;
    const settled = run && !isLive(run) ? (run.state === "succeeded" ? run.targetVersion : run.fromVersion) : null;
    const known = this.state.lastSeenVersion ?? settled;
    if (known && known !== current && !isLive(run) && this.installMode() === "managed") {
      const manifest = readManagedInstallManifest(this.layout);
      const at = (manifest?.version === current ? manifest.installedAt : null) ?? this.now().toISOString();
      const kind: MicrovacUpdateRunKind = compareMicrovacVersions(current, known) >= 0 ? "update" : "rollback";
      this.state.run = {
        ...this.newRun(kind, "external", current),
        state: "succeeded",
        fromVersion: known,
        startedAt: at,
        finishedAt: at,
      };
      logger.info({ from: known, to: current }, "microvac core version changed outside the UI");
    }
    this.state.lastSeenVersion = current;
    this.save();
  }

  // -------------------------------------------------------------------- check

  /** Reads the channel's dist-tag now; concurrent callers share one request. */
  async check(): Promise<MicrovacUpdateStatus> {
    if (!this.checking) {
      this.checking = this.runCheck().finally(() => {
        this.checking = null;
      });
    }
    await this.checking;
    return this.status();
  }

  private async runCheck(): Promise<void> {
    if (this.installMode() !== "managed") return;
    const manifest = readManagedInstallManifest(this.layout);
    if (!manifest) return;
    const channel = channelOfManifest(manifest);
    const checkedAt = this.now().toISOString();
    try {
      const published = await this.options.registry.latest(channel);
      const previous = this.state.check;
      const sameVersion = previous?.latestVersion === published?.version && previous?.channel === channel;
      const notes = published && !(sameVersion && previous?.releaseNotes)
        ? await this.options.registry.releaseNotes(published.version)
        : { body: previous?.releaseNotes ?? null, url: previous?.releaseUrl ?? null };
      this.state.check = {
        checkedAt,
        channel,
        latestVersion: published?.version ?? null,
        installable: published?.installable ?? false,
        pendingVersion: published?.pendingVersion ?? null,
        error: null,
        releaseNotes: notes.body,
        releaseUrl: notes.url,
      };
    } catch (error) {
      this.state.check = {
        ...(this.state.check ?? { latestVersion: null, installable: false, releaseNotes: null, releaseUrl: null }),
        checkedAt,
        channel,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    this.save();
    await this.announce();
    this.scheduleCheck();
    this.scheduleAutoUpdate();
  }

  private async announce(): Promise<void> {
    const target = this.updateTarget();
    if (!target || !this.state.settings.notifyPush || this.state.notifiedVersion === target || !this.options.notifyAdmins) return;
    this.state.notifiedVersion = target;
    this.save();
    await this.options.notifyAdmins({ version: target, releaseUrl: this.state.check?.releaseUrl ?? null }).catch((error) => {
      logger.warn({ err: error }, "microvac core update push failed");
    });
  }

  // ------------------------------------------------------------------ actions

  async apply(input: { trigger: "manual" | "auto" } = { trigger: "manual" }): Promise<MicrovacUpdateStatus> {
    this.assertManagedAndIdle();
    const target = this.updateTarget();
    if (!target) throw conflict("No newer version of this channel is available to install.");
    const run = this.newRun("update", input.trigger, target);
    if (crossesMinorOrMajorVersion(this.options.currentVersion, target)) {
      const active = await this.options.countActiveRuns();
      if (active > 0) {
        run.state = "draining";
        run.activeRuns = active;
        run.drainDeadline = new Date(this.now().getTime() + MICROVAC_DRAIN_TIMEOUT_MS).toISOString();
        this.state.run = run;
        this.save();
        this.scheduleDrainPoll(DRAIN_POLL_MS);
        return this.status();
      }
    }
    this.state.run = run;
    await this.launch(run);
    return this.status();
  }

  /** Force: stop waiting for runs; the new server adopts them. */
  async force(): Promise<MicrovacUpdateStatus> {
    const run = this.state.run;
    if (!run || (run.state !== "draining" && run.state !== "drain_timeout")) throw conflict("No update is waiting for runs to finish.");
    this.scheduler.cancel("drain");
    await this.launch(run);
    return this.status();
  }

  async cancel(): Promise<MicrovacUpdateStatus> {
    const run = this.state.run;
    if (!run || (run.state !== "draining" && run.state !== "drain_timeout")) throw conflict("Only an update waiting for runs to finish can be cancelled.");
    this.scheduler.cancel("drain");
    this.finish(run, "cancelled", null);
    return this.status();
  }

  async rollback(): Promise<MicrovacUpdateStatus> {
    this.assertManagedAndIdle();
    const previous = readManagedInstallManifest(this.layout)?.previous[0]?.version;
    if (!previous) throw conflict("No previous version is kept to roll back to.");
    const run = this.newRun("rollback", "manual", previous);
    this.state.run = run;
    await this.launch(run);
    return this.status();
  }

  async restore(version: string): Promise<MicrovacUpdateStatus> {
    this.assertManagedAndIdle();
    if (!this.restorableVersions().some((entry) => entry.version === version)) {
      throw unprocessable(`No pre-update backup of version ${version} is kept.`);
    }
    const run = this.newRun("restore", "manual", version);
    this.state.run = run;
    await this.launch(run);
    return this.status();
  }

  async updateSettings(patch: MicrovacUpdateSettingsPatch): Promise<MicrovacUpdateStatus> {
    if (patch.window !== undefined && !isValidWindow(patch.window)) throw unprocessable("The update window is a time `HH:MM`.");
    if (patch.channel !== undefined) {
      if (this.installMode() !== "managed") throw conflict("Only a managed install has an update channel.");
      if (isLive(this.state.run)) throw conflict("An update is in progress.");
      const manifest = readManagedInstallManifest(this.layout);
      if (!manifest || channelOfManifest(manifest) !== patch.channel || manifest.channel === "pinned") {
        await (this.options.setChannel ?? ((channel) => this.setChannelWithCli(channel)))(patch.channel);
      }
    }
    const { channel, ...settings } = patch;
    this.state.settings = { ...this.state.settings, ...settings };
    this.save();
    if (channel !== undefined) await this.check();
    this.scheduleAutoUpdate();
    return this.status();
  }

  private assertManagedAndIdle(): void {
    if (this.installMode() !== "managed") throw conflict("Only a managed install can update from the UI.");
    if (isLive(this.state.run)) throw conflict("An update is already in progress.");
  }

  private newRun(kind: MicrovacUpdateRunKind, trigger: MicrovacUpdateRun["trigger"], target: string): StoredRun {
    return {
      id: `${this.now().toISOString().replace(/[-:]/g, "").replace(/\..*/, "")}-${randomUUID().slice(0, 8)}`,
      kind,
      state: "running",
      trigger,
      fromVersion: this.options.currentVersion,
      targetVersion: target,
      startedAt: this.now().toISOString(),
      finishedAt: null,
      activeRuns: null,
      error: null,
      handle: null,
      drainDeadline: null,
    };
  }

  // ------------------------------------------------------------- the process

  private cliCommand(): string[] {
    const entry = resolveCliEntry(this.layout);
    if (!entry) throw conflict("The managed install has no CLI entry point.");
    return [this.options.nodePath ?? process.execPath, entry];
  }

  private cliEnv(): NodeJS.ProcessEnv {
    return { ...(this.options.env ?? process.env), PAPERCLIP_HOME: this.options.paperclipHome, PAPERCLIP_INSTANCE_ID: this.options.instanceId };
  }

  private argsOf(run: StoredRun): string[] {
    const target = run.targetVersion!;
    if (run.kind === "rollback") return ["update", "--rollback", "--yes"];
    if (run.kind === "restore") return ["update", "--restore-version", target, "--yes"];
    const manifest = readManagedInstallManifest(this.layout);
    const channelFlag = manifest && channelOfManifest(manifest) === "stable" ? "--latest" : "--beta";
    // The server drained runs already (or the admin forced): the restart adopts.
    return ["update", "--version", target, channelFlag, "--yes", "--adopt"];
  }

  private async launch(run: StoredRun): Promise<void> {
    run.state = "running";
    run.activeRuns = null;
    run.drainDeadline = null;
    try {
      run.handle = await this.options.launcher.start({ runId: run.id, args: [...this.cliCommand(), ...this.argsOf(run)], env: this.cliEnv() });
    } catch (error) {
      this.finish(run, "failed", error instanceof Error ? error.message : String(error));
      throw error;
    }
    this.state.run = run;
    this.save();
    this.scheduleRunPoll(RUN_POLL_MS);
  }

  private async setChannelWithCli(channel: MicrovacUpdateChannel): Promise<void> {
    const [node, entry] = this.cliCommand();
    await execFileAsync(node!, [entry!, "update", "--set-channel", channel, "--json"], { env: this.cliEnv(), timeout: 60_000 });
  }

  private finish(run: StoredRun, state: MicrovacUpdateRun["state"], error: string | null): void {
    run.state = state;
    run.error = error;
    run.finishedAt = this.now().toISOString();
    run.activeRuns = null;
    run.drainDeadline = null;
    this.state.run = run;
    this.save();
    this.scheduleAutoUpdate();
  }

  private async pollRun(): Promise<void> {
    const run = this.state.run;
    if (!run || run.state !== "running") return;
    if (!run.handle) {
      this.finish(run, "failed", "The update process was not started.");
      return;
    }
    const outcome = await this.options.launcher.outcome(run.handle);
    if (outcome.exitCode === null && !outcome.lost) {
      this.scheduleRunPoll(RUN_POLL_MS);
      return;
    }
    const log = this.options.launcher.logTail(run.handle, LOG_LINES);
    if (outcome.lost) {
      this.finish(run, "failed", "The update process stopped without reporting its result.");
    } else if (outcome.exitCode === 0) {
      this.finish(run, "succeeded", null);
      logger.info({ kind: run.kind, from: run.fromVersion, to: run.targetVersion }, "microvac core update finished");
    } else {
      const rolledBack = log.some((line) => /rolled back to/i.test(line));
      const lastError = [...log].reverse().find((line) => /error|fail|rolled back/i.test(line)) ?? log.at(-1) ?? `exit code ${outcome.exitCode}`;
      this.finish(run, rolledBack ? "rolled_back" : "failed", lastError);
      logger.warn({ kind: run.kind, from: run.fromVersion, to: run.targetVersion, error: lastError }, "microvac core update did not complete");
    }
  }

  private async pollDrain(): Promise<void> {
    const run = this.state.run;
    if (!run || run.state !== "draining") return;
    const active = await this.options.countActiveRuns();
    if (active === 0) {
      await this.launch(run).catch((error) => logger.warn({ err: error }, "microvac core update failed to start"));
      return;
    }
    run.activeRuns = active;
    const deadline = run.drainDeadline ? Date.parse(run.drainDeadline) : 0;
    if (this.now().getTime() < deadline) {
      this.save();
      this.scheduleDrainPoll(DRAIN_POLL_MS);
      return;
    }
    if (run.trigger === "auto") {
      // Postponed: the next window tries again.
      this.finish(run, "cancelled", `${active} runs were still active after the drain; the update waits for the next window.`);
      return;
    }
    run.state = "drain_timeout";
    this.save();
  }

  // ---------------------------------------------------------------- deadlines

  private schedule(key: string, at: number, work: () => Promise<void>): void {
    if (this.stopped) return;
    this.scheduler.schedule(key, at, () => {
      void work().catch((error) => logger.warn({ err: error, task: key }, "microvac core update task failed"));
    });
  }

  private scheduleRunPoll(delay: number): void {
    this.schedule("run", this.now().getTime() + delay, () => this.pollRun());
  }

  private scheduleDrainPoll(delay: number): void {
    this.schedule("drain", this.now().getTime() + delay, () => this.pollDrain());
  }

  private scheduleCheck(): void {
    if (this.installMode() !== "managed") {
      this.scheduler.cancel("check");
      return;
    }
    const check = this.state.check;
    const last = check ? Date.parse(check.checkedAt) : Number.NaN;
    const waiting = check?.pendingVersion ?? (check?.installable ? null : check?.latestVersion);
    const waitingForTarball = Boolean(waiting && compareMicrovacVersions(waiting, this.options.currentVersion) > 0);
    const interval = waitingForTarball ? NOT_YET_INSTALLABLE_RECHECK_MS : MICROVAC_UPDATE_CHECK_INTERVAL_MS;
    const at = Number.isFinite(last) ? last + interval : this.now().getTime();
    this.schedule("check", at, () => this.runCheck());
  }

  private scheduleAutoUpdate(): void {
    const settings = this.state.settings;
    if (!settings.autoUpdate || isLive(this.state.run) || this.updateTarget() === null) {
      this.scheduler.cancel("auto");
      return;
    }
    const at = nextWindowAt(this.now(), settings.window, this.state.lastAutoWindow);
    this.schedule("auto", at.getTime(), () => this.fireAutoUpdate());
  }

  private async fireAutoUpdate(): Promise<void> {
    const now = this.now();
    const start = windowStartOn(now, this.state.settings.window);
    if (now.getTime() < start.getTime() || now.getTime() >= start.getTime() + WINDOW_LENGTH_MS) {
      this.scheduleAutoUpdate();
      return;
    }
    this.state.lastAutoWindow = localDate(start);
    this.save();
    await this.runCheck();
    if (!this.state.settings.autoUpdate || isLive(this.state.run) || this.updateTarget() === null) return;
    await this.apply({ trigger: "auto" });
  }

  // -------------------------------------------------------------- the file

  private load(): UpdateState {
    try {
      const raw = JSON.parse(fs.readFileSync(this.options.stateFile, "utf8")) as Partial<UpdateState>;
      if (raw.version !== STATE_VERSION) return emptyState();
      return { ...emptyState(), ...raw, settings: { ...DEFAULT_SETTINGS, ...raw.settings } };
    } catch {
      return emptyState();
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.options.stateFile), { recursive: true });
    const temporary = `${this.options.stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, this.options.stateFile);
  }
}

let active: MicrovacCoreUpdates | null = null;

export function setActiveCoreUpdates(updates: MicrovacCoreUpdates | null): void {
  active = updates;
}

export function activeCoreUpdates(): MicrovacCoreUpdates | null {
  return active;
}
