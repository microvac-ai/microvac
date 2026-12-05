import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as p from "@clack/prompts";
import pc from "picocolors";
import { assertManagedShimWritable, writeManagedShim, buildNextManifest, flipCurrentAtomic, isManagedExecutable, pruneInstallPayloads, readInstallManifest, resolveInstallStorePaths, withInstallStoreLock, writeInstallManifestAtomic, type InstallChannel, type InstallManifest, type InstallRecord, type InstallStorePaths } from "../install-store.js";
import { assertSupportedNodeVersion, installGitPayload, installNpmPayload, PUBLIC_NPM_REGISTRY, resolveGitHubRef, resolvePublishedVersion, type CommandRunner } from "./install.js";
import { resolvePaperclipInstanceId, resolvePaperclipInstanceRoot } from "../config/home.js";
import { resolveConfigPath } from "../config/store.js";
import { detectServiceManager } from "../services/service-manager.js";
import { restartManagedService, waitForHealth } from "./service.js";
import { packageVersion } from "../version.js";
import { distribution } from "../distribution.js";
import { assertPayloadPublished } from "../payload-published.js";
import { findRollbackBackup, listRestorableVersions, resolvePreUpdateBackupDir, restorePreUpdateBackup, takePreUpdateBackup, type PreUpdateLabel } from "../update-backups.js";

const execFileAsync = promisify(execFile);
export type InstallMode = "managed" | "global-npm" | "npx" | "source" | "unknown";
export type UpdateOptions = { canary?: boolean; latest?: boolean; version?: string; rollback?: boolean; restoreVersion?: string; adopt?: boolean; setChannel?: string; check?: boolean; dryRun?: boolean; json?: boolean; yes?: boolean; backup?: boolean; restore?: boolean };
type RestartOptions = { waitForDrain?: boolean };
type Dependencies = {
  executablePath: string; runCommand: CommandRunner; backup: (label: PreUpdateLabel) => Promise<string | void>; confirm: (message: string) => Promise<boolean>; now: () => Date; paths: InstallStorePaths;
  restartActiveService: (expectedVersion: string, options?: RestartOptions) => Promise<boolean>; hasInstanceData: () => boolean;
  // Microvac (ADR 0012): rollback with the pre-update backup.
  preUpdateBackupDir: () => string; restoreBackup: (backupFile: string) => Promise<void>; stopActiveService: () => Promise<boolean>; startStoppedService: (expectedVersion: string) => Promise<void>;
};

const DATABASE_UNREACHABLE_CODES = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT"]);

function hasPaperclipInstanceData(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim())
    || fs.existsSync(resolveConfigPath())
    || fs.existsSync(resolvePaperclipInstanceRoot());
}

function isDatabaseUnreachableError(error: unknown): boolean {
  const pending = [error];
  const seen = new Set<unknown>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === null || current === undefined || seen.has(current)) continue;
    seen.add(current);
    if (typeof current === "string") {
      if (/\b(?:ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT)\b|connection refused/i.test(current)) return true;
      continue;
    }
    if (typeof current !== "object") continue;
    const record = current as Record<string, unknown>;
    if (typeof record.code === "string" && DATABASE_UNREACHABLE_CODES.has(record.code)) return true;
    if (typeof record.message === "string" && /\b(?:ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT)\b|connection refused/i.test(record.message)) return true;
    if (record.cause !== undefined) pending.push(record.cause);
    if (Array.isArray(record.errors)) pending.push(...record.errors);
  }
  return false;
}

async function runPreUpdateBackup(options: UpdateOptions, backup: () => Promise<string | void>, hasInstanceData = hasPaperclipInstanceData): Promise<string | null> {
  if (!hasInstanceData()) {
    const message = "Skipping the pre-update backup because this Paperclip instance has not been onboarded and has no data to back up.";
    if (options.json) console.error(message); else console.log(pc.yellow(message));
    return null;
  }
  try {
    return (await backup()) ?? null;
  } catch (error) {
    if (isDatabaseUnreachableError(error)) {
      throw new Error(
        `The Paperclip database is not running or reachable, so the pre-update backup cannot be taken. Start the service with \`${distribution.binName} service start\` and retry, or skip the backup with \`${distribution.binName} update --no-backup\`.`,
        { cause: error },
      );
    }
    throw error;
  }
}

async function restartActiveManagedService(expectedVersion: string, options: RestartOptions = {}): Promise<boolean> {
  const instanceId = resolvePaperclipInstanceId();
  const detection = await detectServiceManager({ instanceId });
  if (!detection.supported || !(await detection.manager.status()).active) return false;
  await restartManagedService({ instanceId, expectedVersion, waitForDrain: options.waitForDrain });
  return true;
}

async function stopActiveManagedService(): Promise<boolean> {
  const detection = await detectServiceManager({ instanceId: resolvePaperclipInstanceId() });
  if (!detection.supported || !(await detection.manager.status()).active) return false;
  await detection.manager.stop();
  return true;
}

async function startStoppedManagedService(expectedVersion: string): Promise<void> {
  const instanceId = resolvePaperclipInstanceId();
  const detection = await detectServiceManager({ instanceId });
  if (!detection.supported) throw new Error(detection.reason);
  await detection.manager.start();
  await waitForHealth(instanceId, expectedVersion);
}

/**
 * Microvac (ADR 0012): runs are drained (finish first) when the update crosses a
 * minor or major version, and adopted by the new server otherwise.
 */
export function crossesMinorOrMajor(fromVersion: string | undefined, toVersion: string): boolean {
  if (!fromVersion) return false;
  const core = (value: string) => value.replace(/^v/, "").split("-", 1)[0].split(".").map((part) => Number(part) || 0);
  const [fromMajor = 0, fromMinor = 0] = core(fromVersion);
  const [toMajor = 0, toMinor = 0] = core(toVersion);
  return fromMajor !== toMajor || fromMinor !== toMinor;
}

/** `adopt` forces adoption: the admin chose not to wait for runs to finish (Force). */
function restartWithMode(restart: Dependencies["restartActiveService"], fromVersion: string | undefined, toVersion: string, adopt = false): Promise<boolean> {
  return !adopt && crossesMinorOrMajor(fromVersion, toVersion) ? restart(toVersion, { waitForDrain: true }) : restart(toVersion);
}

export function detectInstallMode(executablePath = process.argv[1] ?? "", paths = resolveInstallStorePaths()): InstallMode {
  const resolved = path.resolve(executablePath || ".");
  const manifest = readInstallManifest(paths);
  if (manifest && isManagedExecutable(resolved, manifest, paths)) return "managed";
  const normalized = resolved.split(path.sep).join("/");
  if (normalized.includes("/.npm/_npx/") || normalized.includes("/node_modules/.cache/npx/")) return "npx";
  if (normalized.includes("/node_modules/paperclipai/") || normalized.includes(`/node_modules/${distribution.packageName}/`)) return "global-npm";
  let cursor = path.dirname(resolved);
  while (cursor !== path.dirname(cursor)) {
    if (fs.existsSync(path.join(cursor, ".git"))) return "source";
    cursor = path.dirname(cursor);
  }
  return "unknown";
}

export function compareVersions(left: string, right: string): number {
  const parse = (value: string) => { const [core, prerelease = ""] = value.replace(/^v/, "").split("-", 2); return { numbers: core.split(".").map((part) => Number(part) || 0), prerelease }; };
  const a = parse(left); const b = parse(right);
  for (let index = 0; index < Math.max(a.numbers.length, b.numbers.length); index += 1) { const delta = (a.numbers[index] ?? 0) - (b.numbers[index] ?? 0); if (delta !== 0) return Math.sign(delta); }
  if (a.prerelease === b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  const aParts = a.prerelease.split(".");
  const bParts = b.prerelease.split(".");
  for (let index = 0; index < Math.max(aParts.length, bParts.length); index += 1) {
    const leftPart = aParts[index];
    const rightPart = bParts[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumeric = /^\d+$/.test(leftPart);
    const rightNumeric = /^\d+$/.test(rightPart);
    if (leftNumeric && rightNumeric) return Math.sign(Number(leftPart) - Number(rightPart));
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

export function resolveUpdateRequest(manifest: InstallManifest | null, options: Pick<UpdateOptions, "canary" | "latest" | "version">): { spec: string; channel: InstallChannel; explicit: boolean } {
  const selected = Number(Boolean(options.canary)) + Number(Boolean(options.latest));
  if (selected > 1) throw new Error("Choose only one of --latest, --canary, or --version.");
  // Microvac (ADR 0012): `--beta --version X` installs X and stays on the channel,
  // so the server installs the exact version it checked without pinning.
  if (options.version) return { spec: options.version.trim(), channel: options.canary ? "canary" : options.latest ? "latest" : "pinned", explicit: true };
  if (options.canary) return { spec: "canary", channel: "canary", explicit: true };
  if (options.latest) return { spec: "latest", channel: "latest", explicit: true };
  if (manifest?.channel === "pinned") return { spec: manifest.version, channel: "pinned", explicit: false };
  const channel = manifest?.channel === "canary" ? "canary" : "latest";
  return { spec: channel, channel, explicit: false };
}

export function rollbackManagedInstall(paths = resolveInstallStorePaths()): InstallManifest {
  const manifest = readInstallManifest(paths);
  if (!manifest) throw new Error("No managed install was found to roll back.");
  const target = manifest.previous[0];
  if (!target) throw new Error("No previous managed payload is available for rollback.");
  if (!fs.existsSync(target.payloadPath)) throw new Error(`Previous payload is missing: ${target.payloadPath}`);
  const current: InstallRecord = { source: manifest.source, version: manifest.version, channel: manifest.channel, payloadPath: manifest.payloadPath, repo: manifest.repo, ref: manifest.ref, sha: manifest.sha, installedAt: manifest.installedAt };
  const next: InstallManifest = { schemaVersion: manifest.schemaVersion, ...target, previous: [current, ...manifest.previous.slice(1)].slice(0, 2) };
  const oldTarget = fs.readlinkSync(paths.currentPath);
  flipCurrentAtomic(target.payloadPath, paths);
  try { writeInstallManifestAtomic(next, paths); } catch (error) { flipCurrentAtomic(path.resolve(paths.cliRoot, oldTarget), paths); throw error; }
  return next;
}

async function defaultConfirm(message: string): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const answer = await p.confirm({ message, initialValue: false });
  return !p.isCancel(answer) && answer === true;
}
function emit(options: UpdateOptions, value: Record<string, unknown>, message: string): void { if (options.json) console.log(JSON.stringify(value, null, 2)); else console.log(message); }

async function rollbackAfterServiceValidationFailure(
  paths: InstallStorePaths,
  restartActiveService: (expectedVersion: string) => Promise<boolean>,
  validationError: unknown,
  payloadLabel: string,
): Promise<never> {
  const rolledBack = await withInstallStoreLock(async () => rollbackManagedInstall(paths), paths);
  try {
    await restartActiveService(rolledBack.version);
  } catch (restartError) {
    throw new Error(
      `${payloadLabel} failed service validation and was rolled back to ${rolledBack.version}, but the rolled-back service also failed to restart.`,
      { cause: new AggregateError([validationError, restartError]) },
    );
  }
  throw new Error(`${payloadLabel} failed service validation and was rolled back to ${rolledBack.version}.`, { cause: validationError });
}

export async function updateCommand(options: UpdateOptions, overrides: Partial<Dependencies> = {}): Promise<void> {
  const paths = overrides.paths ?? resolveInstallStorePaths();
  const executablePath = overrides.executablePath ?? process.argv[1] ?? "";
  const runCommand = overrides.runCommand ?? execFileAsync;
  const mode = detectInstallMode(executablePath, paths);
  const manifest = readInstallManifest(paths);
  if (options.rollback) {
    if (mode !== "managed") throw new Error("--rollback is only available for managed installs.");
    return rollbackCommand(options, overrides, paths, manifest);
  }
  if (options.setChannel !== undefined) {
    if (mode !== "managed" || !manifest) throw new Error("--set-channel is only available for managed installs.");
    return setChannelCommand(options.setChannel, options, paths);
  }
  if (options.restoreVersion) {
    if (mode !== "managed" || !manifest) throw new Error("--restore-version is only available for managed installs.");
    return restoreVersionCommand(options.restoreVersion, options, overrides, paths, manifest);
  }
  if (mode === "npx") { emit(options, { mode, action: "install" }, "This is an ephemeral npx install. Run `paperclipai install`, then use `paperclipai update` from the managed shim."); return; }
  if (mode === "source" || mode === "unknown") { emit(options, { mode, action: "manual" }, "This appears to be a source checkout. Update it with `git pull` followed by `pnpm install`; Paperclip will not mutate the repository."); return; }
  if (!options.check && !options.dryRun) assertSupportedNodeVersion();
  const request = resolveUpdateRequest(mode === "managed" ? manifest : null, options);
  if (mode === "managed" && manifest?.source === "git") {
    if (!manifest.repo || !manifest.ref || !manifest.sha) throw new Error("Managed git install metadata is incomplete.");
    if (/^[0-9a-f]{7,40}$/i.test(manifest.ref)) { emit(options, { mode, source: "git", pinned: true, sha: manifest.sha }, `Git install is pinned at ${manifest.sha.slice(0, 12)}.`); return; }
    const targetSha = await resolveGitHubRef(manifest.repo, manifest.ref, runCommand);
    if (targetSha === manifest.sha) { emit(options, { mode, source: "git", changed: false, sha: targetSha, ref: manifest.ref }, `${manifest.repo}@${manifest.ref} is already at ${targetSha.slice(0, 12)}.`); return; }
    if (options.check || options.dryRun) { emit(options, { mode, source: "git", changed: true, currentSha: manifest.sha, targetSha, ref: manifest.ref, dryRun: Boolean(options.dryRun) }, `Git update available: ${manifest.sha.slice(0, 12)} → ${targetSha.slice(0, 12)}.`); if (options.check) process.exitCode = 10; return; }
    if (options.yes !== true) {
      const confirmed = await (overrides.confirm ?? defaultConfirm)(`Update from ${manifest.repo}@${manifest.ref} and execute build scripts from commit ${targetSha.slice(0, 12)}?`);
      if (!confirmed) throw new Error("Git update cancelled. Re-run with --yes to confirm executing build scripts from the updated commit.");
    }
    if (options.backup !== false) await runPreUpdateBackup(options, () => (overrides.backup ?? takePreUpdateBackup)({ fromVersion: manifest.version, toVersion: targetSha.slice(0, 12) }), overrides.hasInstanceData);
    const installed = await withInstallStoreLock(async () => {
      assertManagedShimWritable(paths);
      const payload = await installGitPayload(manifest.repo!, targetSha, runCommand, paths);
      writeManagedShim(paths);
      const record: InstallRecord = { source: "git", version: payload.version, channel: "pinned", repo: manifest.repo, ref: manifest.ref, sha: targetSha, payloadPath: payload.payloadPath, installedAt: (overrides.now?.() ?? new Date()).toISOString() };
      const next = buildNextManifest(record, manifest); const oldTarget = fs.readlinkSync(paths.currentPath); flipCurrentAtomic(payload.payloadPath, paths);
      try { writeInstallManifestAtomic(next, paths); } catch (error) { flipCurrentAtomic(path.resolve(paths.cliRoot, oldTarget), paths); throw error; }
      pruneInstallPayloads(next, paths); return payload;
    }, paths);
    let restarted: boolean;
    try {
      restarted = await (overrides.restartActiveService ?? restartActiveManagedService)(installed.version);
    } catch (error) {
      return rollbackAfterServiceValidationFailure(
        paths,
        overrides.restartActiveService ?? restartActiveManagedService,
        error,
        "Updated git payload",
      );
    }
    emit(options, { mode, source: "git", changed: true, currentSha: manifest.sha, targetSha, reused: installed.reused, restarted }, pc.yellow(`Updated unreleased git payload ${manifest.sha.slice(0, 12)} → ${targetSha.slice(0, 12)} from ${manifest.repo}@${manifest.ref}${restarted ? " and restarted the active service" : ""}.`));
    return;
  }
  const targetVersion = await resolvePublishedVersion(request.spec, runCommand);
  const currentVersion = manifest?.version ?? (mode === "global-npm" ? packageVersion : undefined);
  const comparison = currentVersion ? compareVersions(targetVersion, currentVersion) : 1;
  if (options.check) { emit(options, { mode, currentVersion: currentVersion ?? null, targetVersion, updateAvailable: comparison > 0, downgrade: comparison < 0, channel: request.channel }, comparison > 0 ? `Update available: ${targetVersion}` : comparison < 0 ? `Target ${targetVersion} is older than ${currentVersion}.` : `paperclipai ${targetVersion} is current.`); if (comparison > 0) process.exitCode = 10; return; }
  if (mode === "global-npm") {
    if (comparison < 0 && options.yes !== true) { const confirmed = await (overrides.confirm ?? defaultConfirm)(`Downgrade paperclipai from ${currentVersion} to ${targetVersion}?`); if (!confirmed) throw new Error("Downgrade cancelled. Re-run with --yes to confirm explicitly."); }
    const args = ["install", "-g", `${distribution.packageName}@${targetVersion}`, `--registry=${PUBLIC_NPM_REGISTRY}`, `--${distribution.npmScope}:registry=${PUBLIC_NPM_REGISTRY}`]; console.log(`Running: npm ${args.join(" ")}`);
    if (!options.dryRun) {
      await assertPayloadPublished(targetVersion, runCommand, { packageName: distribution.packageName, npmScope: distribution.npmScope, registry: PUBLIC_NPM_REGISTRY });
      const npmConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), "paperclip-npm-"));
      const npmUserConfigPath = path.join(npmConfigDir, "npmrc");
      try {
        fs.writeFileSync(npmUserConfigPath, `registry=${PUBLIC_NPM_REGISTRY}\n${distribution.npmScope}:registry=${PUBLIC_NPM_REGISTRY}\n`, { mode: 0o600 });
        await runCommand("npm", args, {
          env: {
            ...process.env,
            npm_config_registry: PUBLIC_NPM_REGISTRY,
            NPM_CONFIG_REGISTRY: PUBLIC_NPM_REGISTRY,
            npm_config_userconfig: npmUserConfigPath,
            NPM_CONFIG_USERCONFIG: npmUserConfigPath,
          },
          maxBuffer: 16 * 1024 * 1024,
        });
      } finally {
        fs.rmSync(npmConfigDir, { recursive: true, force: true });
      }
    }
    emit(options, { mode, action: "update", targetVersion, dryRun: Boolean(options.dryRun), command: ["npm", ...args] }, options.dryRun ? "Dry run complete." : pc.green(`Updated global npm install to ${targetVersion}.`)); return;
  }
  if (!manifest) throw new Error("Managed install metadata is missing.");
  if (comparison === 0) { emit(options, { mode, currentVersion, targetVersion, changed: false }, `paperclipai ${targetVersion} is already active.`); return; }
  if (comparison < 0 && options.yes !== true) { const confirmed = await (overrides.confirm ?? defaultConfirm)(`Downgrade paperclipai from ${currentVersion} to ${targetVersion}?`); if (!confirmed) throw new Error("Downgrade cancelled. Re-run with --yes to confirm explicitly."); }
  if (options.dryRun) { emit(options, { mode, currentVersion, targetVersion, action: comparison < 0 ? "downgrade" : "update", backup: options.backup !== false, dryRun: true }, `Would ${comparison < 0 ? "downgrade" : "update"} paperclipai ${currentVersion} → ${targetVersion}${options.backup === false ? " without a backup" : " after a database backup"}.`); return; }
  await assertPayloadPublished(targetVersion, runCommand, { packageName: distribution.packageName, npmScope: distribution.npmScope, registry: PUBLIC_NPM_REGISTRY });
  if (options.backup !== false) await runPreUpdateBackup(options, () => (overrides.backup ?? takePreUpdateBackup)({ fromVersion: manifest.version, toVersion: targetVersion }), overrides.hasInstanceData);
  const installed = await withInstallStoreLock(async () => {
    assertManagedShimWritable(paths);
    const payload = await installNpmPayload(targetVersion, runCommand, paths);
    writeManagedShim(paths);
    const record: InstallRecord = { source: "npm", version: targetVersion, channel: request.channel, payloadPath: payload.payloadPath, installedAt: (overrides.now?.() ?? new Date()).toISOString() };
    const next = buildNextManifest(record, manifest); const oldTarget = fs.readlinkSync(paths.currentPath); flipCurrentAtomic(payload.payloadPath, paths);
    try { writeInstallManifestAtomic(next, paths); } catch (error) { flipCurrentAtomic(path.resolve(paths.cliRoot, oldTarget), paths); throw error; }
    pruneInstallPayloads(next, paths); return payload;
  }, paths);
  let restarted: boolean;
  try {
    restarted = await restartWithMode(overrides.restartActiveService ?? restartActiveManagedService, currentVersion, targetVersion, options.adopt === true);
  } catch (error) {
    return rollbackAfterServiceValidationFailure(
      paths,
      overrides.restartActiveService ?? restartActiveManagedService,
      error,
      "Updated payload",
    );
  }
  emit(options, { mode, currentVersion, targetVersion, changed: true, reused: installed.reused, restarted }, pc.green(`Updated ${distribution.productName} ${currentVersion} → ${targetVersion}${restarted ? " and restarted the active service" : ""}. Run \`${distribution.binName} update --rollback\` to go back with the pre-update backup.`));
}

/** Microvac (ADR 0012): the channel the admin chose in Settings > Instance, kept in the manifest so the CLI and the UI agree. */
async function setChannelCommand(requested: string, options: UpdateOptions, paths: InstallStorePaths): Promise<void> {
  const channel: InstallChannel | null = requested === "beta" || requested === "canary" ? "canary" : requested === "stable" || requested === "latest" ? "latest" : null;
  if (!channel) throw new Error(`Unknown channel ${JSON.stringify(requested)}: use stable or beta.`);
  const next = await withInstallStoreLock(async () => {
    const current = readInstallManifest(paths);
    if (!current) throw new Error("Managed install metadata is missing.");
    const updated: InstallManifest = { ...current, channel };
    writeInstallManifestAtomic(updated, paths);
    return updated;
  }, paths);
  emit(options, { mode: "managed", action: "set-channel", channel: next.channel, version: next.version }, `Update channel set to ${channel === "canary" ? "beta" : "stable"}; ${next.version} stays installed.`);
}

async function rollbackCommand(options: UpdateOptions, overrides: Partial<Dependencies>, paths: InstallStorePaths, manifest: InstallManifest | null): Promise<void> {
  const mode = "managed";
  const target = manifest?.previous[0];
  const restartActiveService = overrides.restartActiveService ?? restartActiveManagedService;
  const backupToRestore = options.restore === false || !manifest || !target
    ? null
    : findRollbackBackup((overrides.preUpdateBackupDir ?? resolvePreUpdateBackupDir)(), { fromVersion: target.version, toVersion: manifest.version });
  if (options.dryRun) {
    emit(options, { mode, action: "rollback", dryRun: true, target: target?.version ?? null, restore: backupToRestore?.file ?? null }, `Would roll back to ${target?.version ?? "the previous payload"}${backupToRestore ? ` and restore ${path.basename(backupToRestore.file)}` : ""}.`);
    return;
  }
  if (!backupToRestore) {
    const next = await withInstallStoreLock(async () => rollbackManagedInstall(paths), paths);
    const restarted = await restartWithMode(restartActiveService, manifest?.version, next.version);
    const databaseNote = options.restore === false
      ? "The database was kept as is; migrations are not reversed."
      : "No pre-update backup was found for this update, so the database was kept as is; migrations are not reversed.";
    emit(options, { mode, action: "rollback", version: next.version, restarted, restored: null }, pc.green(`Rolled back to ${distribution.packageName} ${next.version}${restarted ? " and restarted the active service" : ""}. ${databaseNote}`));
    return;
  }
  if (options.yes !== true) {
    const confirmed = await (overrides.confirm ?? defaultConfirm)(`Roll back to ${target!.version} and restore the database backup taken before the update to ${manifest!.version} (${path.basename(backupToRestore.file)})? Data created since that backup is lost.`);
    if (!confirmed) throw new Error("Rollback cancelled. Re-run with --yes to restore the pre-update backup, or with --no-restore to keep the current database.");
  }
  // A backup of the current database, so a failed restore can be undone.
  const safetyBackup = options.backup === false
    ? null
    : await runPreUpdateBackup(options, () => (overrides.backup ?? takePreUpdateBackup)({ fromVersion: manifest!.version, toVersion: target!.version }), overrides.hasInstanceData);
  const restore = overrides.restoreBackup ?? restorePreUpdateBackup;
  const startStoppedService = overrides.startStoppedService ?? startStoppedManagedService;
  const stopped = await (overrides.stopActiveService ?? stopActiveManagedService)();
  try {
    await restore(backupToRestore.file);
  } catch (restoreError) {
    const failures: unknown[] = [restoreError];
    if (safetyBackup) {
      try { await restore(safetyBackup); } catch (undoError) { failures.push(undoError); }
    }
    if (stopped) {
      try { await startStoppedService(manifest!.version); } catch (startError) { failures.push(startError); }
    }
    const state = failures.length === 1 && safetyBackup
      ? `the database was put back from ${path.basename(safetyBackup)} and ${manifest!.version} is still active`
      : `the database may be incomplete${safetyBackup ? `; restore ${safetyBackup} by hand` : ""}`;
    throw new Error(`Restoring ${path.basename(backupToRestore.file)} failed; ${state}.`, { cause: failures.length === 1 ? restoreError : new AggregateError(failures) });
  }
  const next = await withInstallStoreLock(async () => rollbackManagedInstall(paths), paths);
  if (stopped) await startStoppedService(next.version);
  emit(
    options,
    { mode, action: "rollback", version: next.version, restarted: stopped, restored: backupToRestore.file, safetyBackup },
    pc.green(`Rolled back to ${distribution.packageName} ${next.version} with the database from ${path.basename(backupToRestore.file)}${stopped ? " and restarted the service" : ""}.${safetyBackup ? ` The database as it was before the rollback is in ${safetyBackup}.` : ""}`),
  );
}

/** Points `current` and the manifest at `record`, keeping `manifest` as the previous install. */
function switchManagedInstall(record: InstallRecord, manifest: InstallManifest, paths: InstallStorePaths): InstallManifest {
  const next = buildNextManifest(record, manifest);
  const oldTarget = fs.readlinkSync(paths.currentPath);
  flipCurrentAtomic(record.payloadPath, paths);
  try { writeInstallManifestAtomic(next, paths); } catch (error) { flipCurrentAtomic(path.resolve(paths.cliRoot, oldTarget), paths); throw error; }
  return next;
}

/**
 * Microvac (ADR 0012), version restore: goes back to any version that still has
 * the backup taken when leaving it, with that backup. Troubleshooting only: the
 * data created since that backup is lost. The restored version is pinned, so an
 * auto-update does not undo it; choosing a channel again resumes updates.
 */
async function restoreVersionCommand(version: string, options: UpdateOptions, overrides: Partial<Dependencies>, paths: InstallStorePaths, manifest: InstallManifest): Promise<void> {
  const mode = "managed";
  const restorable = listRestorableVersions((overrides.preUpdateBackupDir ?? resolvePreUpdateBackupDir)()).find((entry) => entry.version === version);
  if (!restorable) throw new Error(`No pre-update backup of ${version} was found; only versions left by an update can be restored.`);
  const backupFile = restorable.backup.file;
  if (options.dryRun) {
    emit(options, { mode, action: "restore-version", dryRun: true, target: version, restore: backupFile }, `Would restore ${version} with ${path.basename(backupFile)}.`);
    return;
  }
  if (options.yes !== true) {
    const confirmed = await (overrides.confirm ?? defaultConfirm)(`Restore ${version} with the database backup taken when leaving it (${path.basename(backupFile)})? Data created since that backup is lost.`);
    if (!confirmed) throw new Error("Version restore cancelled. Re-run with --yes to confirm the data loss.");
  }
  assertSupportedNodeVersion();
  const runCommand = overrides.runCommand ?? execFileAsync;
  const safetyBackup = options.backup === false
    ? null
    : await runPreUpdateBackup(options, () => (overrides.backup ?? takePreUpdateBackup)({ fromVersion: manifest.version, toVersion: version }), overrides.hasInstanceData);
  const payload = await withInstallStoreLock(async () => {
    assertManagedShimWritable(paths);
    const installed = await installNpmPayload(version, runCommand, paths);
    writeManagedShim(paths);
    return installed;
  }, paths);
  const restore = overrides.restoreBackup ?? restorePreUpdateBackup;
  const startStoppedService = overrides.startStoppedService ?? startStoppedManagedService;
  const stopped = await (overrides.stopActiveService ?? stopActiveManagedService)();
  const putBack = async (cause: unknown, what: string, switched: boolean): Promise<never> => {
    const failures: unknown[] = [cause];
    if (switched) {
      try { await withInstallStoreLock(async () => rollbackManagedInstall(paths), paths); } catch (error) { failures.push(error); }
    }
    if (safetyBackup) {
      try { await restore(safetyBackup); } catch (undoError) { failures.push(undoError); }
    }
    if (stopped) {
      try { await startStoppedService(manifest.version); } catch (startError) { failures.push(startError); }
    }
    const state = failures.length === 1 && safetyBackup
      ? `the database was put back from ${path.basename(safetyBackup)} and ${manifest.version} is active again`
      : `the database may be incomplete${safetyBackup ? `; restore ${safetyBackup} by hand` : ""}`;
    throw new Error(`${what}; ${state}.`, { cause: failures.length === 1 ? cause : new AggregateError(failures) });
  };
  try {
    await restore(backupFile);
  } catch (restoreError) {
    return putBack(restoreError, `Restoring ${path.basename(backupFile)} failed`, false);
  }
  const record: InstallRecord = { source: "npm", version, channel: "pinned", payloadPath: payload.payloadPath, installedAt: (overrides.now?.() ?? new Date()).toISOString() };
  await withInstallStoreLock(async () => switchManagedInstall(record, manifest, paths), paths);
  if (stopped) {
    try {
      await startStoppedService(version);
    } catch (startError) {
      if (overrides.stopActiveService === undefined) await stopActiveManagedService().catch(() => false);
      else await overrides.stopActiveService().catch(() => false);
      return putBack(startError, `${version} did not start`, true);
    }
  }
  emit(
    options,
    { mode, action: "restore-version", version, restarted: stopped, restored: backupFile, safetyBackup },
    pc.green(`Restored ${distribution.packageName} ${version} with the database from ${path.basename(backupFile)}${stopped ? " and restarted the service" : ""}. It is pinned: choose a channel again to resume updates.${safetyBackup ? ` The database as it was before the restore is in ${safetyBackup}.` : ""}`),
  );
}
