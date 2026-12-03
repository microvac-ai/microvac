// Microvac hook point (ADR 0012): labelled pre-update database backups.
//
// A core update takes a database backup before it flips the managed payload.
// Upstream drops that backup in the instance's rotating backup pool, unlabelled.
// Microvac keeps it apart, named after the update it protects, so a rollback can
// put back the database that matches the previous version:
//
//   <backup dir>/pre-update/pre-update-v<from>-to-v<to>-<YYYYMMDD-HHMMSS>.sql.gz
//
// Retention: the last 5 pre-update backups, plus the last one taken on each
// stable version (docs/microvac/core-updates.md, "Going back").

import fs from "node:fs";
import path from "node:path";
import { resetPostgresDatabase, runDatabaseRestore } from "@paperclipai/db";
import { parsePreUpdateBackupFileName, preUpdateBackupPrefix as sharedPreUpdateBackupPrefix } from "@paperclipai/shared";
import { expandHomePrefix } from "./config/home.js";
import { readConfig } from "./config/store.js";
import { dbBackupCommand, resolveConnectionString, resolveInstanceBackupDir } from "./commands/db-backup.js";

export const PRE_UPDATE_BACKUP_SUBDIR = "pre-update";
export const PRE_UPDATE_BACKUPS_KEPT = 5;
// The pre-update pool has its own retention; the backup library's age-based
// pruning must never remove a kept backup.
const NO_LIBRARY_PRUNING_DAYS = 36_500;


export type PreUpdateBackup = {
  file: string;
  fromVersion: string;
  toVersion: string;
  /** Local time stamp from the file name, `YYYYMMDD-HHMMSS`. */
  stamp: string;
};

export type PreUpdateLabel = { fromVersion: string; toVersion: string };

export function preUpdateBackupPrefix(label: PreUpdateLabel): string {
  return sharedPreUpdateBackupPrefix(label);
}

export function parsePreUpdateBackupName(file: string): PreUpdateBackup | null {
  const parsed = parsePreUpdateBackupFileName(path.basename(file));
  return parsed ? { file, ...parsed } : null;
}

/** Pre-update backups in `dir`, newest first. */
export function listPreUpdateBackups(dir: string): PreUpdateBackup[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .map((name) => parsePreUpdateBackupName(path.join(dir, name)))
    .filter((backup): backup is PreUpdateBackup => backup !== null)
    .sort((left, right) => (left.stamp === right.stamp ? right.file.localeCompare(left.file) : right.stamp.localeCompare(left.stamp)));
}

/** A version that can be restored: the newest backup taken when leaving it. */
export type RestorableVersion = { version: string; backup: PreUpdateBackup };

/** Versions that still have a pre-update backup taken when leaving them, newest backup first. */
export function listRestorableVersions(dir: string): RestorableVersion[] {
  const seen = new Set<string>();
  const versions: RestorableVersion[] = [];
  for (const backup of listPreUpdateBackups(dir)) {
    if (seen.has(backup.fromVersion)) continue;
    seen.add(backup.fromVersion);
    versions.push({ version: backup.fromVersion, backup });
  }
  return versions;
}

function isStableVersion(version: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(version.replace(/^v/, ""));
}

/** Backups to keep: the newest `kept`, plus the newest one taken on each stable version. */
export function retainedPreUpdateBackups(backups: PreUpdateBackup[], kept = PRE_UPDATE_BACKUPS_KEPT): Set<string> {
  const newestFirst = [...backups].sort((left, right) => right.stamp.localeCompare(left.stamp));
  const retained = new Set(newestFirst.slice(0, kept).map((backup) => backup.file));
  const stableSeen = new Set<string>();
  for (const backup of newestFirst) {
    if (!isStableVersion(backup.fromVersion) || stableSeen.has(backup.fromVersion)) continue;
    stableSeen.add(backup.fromVersion);
    retained.add(backup.file);
  }
  return retained;
}

/** Deletes the pre-update backups outside the retention; returns the deleted files. */
export function prunePreUpdateBackups(dir: string, kept = PRE_UPDATE_BACKUPS_KEPT): string[] {
  const backups = listPreUpdateBackups(dir);
  const retained = retainedPreUpdateBackups(backups, kept);
  const removed: string[] = [];
  for (const backup of backups) {
    if (retained.has(backup.file)) continue;
    fs.rmSync(backup.file, { force: true });
    removed.push(backup.file);
  }
  return removed;
}

/** The newest backup taken by the update `fromVersion` → `toVersion`, which a rollback to `fromVersion` restores. */
export function findRollbackBackup(dir: string, label: PreUpdateLabel): PreUpdateBackup | null {
  return listPreUpdateBackups(dir).find((backup) => backup.fromVersion === label.fromVersion && backup.toVersion === label.toVersion) ?? null;
}

export function resolvePreUpdateBackupDir(): string {
  return resolveInstanceBackupDir({ subdir: PRE_UPDATE_BACKUP_SUBDIR });
}

/** Takes the labelled pre-update backup, then applies the pre-update retention. */
export async function takePreUpdateBackup(label: PreUpdateLabel): Promise<string> {
  const result = await dbBackupCommand({
    subdir: PRE_UPDATE_BACKUP_SUBDIR,
    filenamePrefix: preUpdateBackupPrefix(label),
    retentionDays: NO_LIBRARY_PRUNING_DAYS,
  });
  prunePreUpdateBackups(path.dirname(result.backupFile));
  return result.backupFile;
}

function withDatabase(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

/**
 * Replaces the instance database with `backupFile`. The service must be stopped:
 * an embedded database is started for the restore only, an external one is used
 * as configured.
 */
export async function restorePreUpdateBackup(backupFile: string): Promise<void> {
  const config = readConfig();
  const connection = resolveConnectionString();
  if (connection.source !== "DATABASE_URL" && config?.database.mode !== "postgres") {
    const { ensureEmbeddedPostgres } = await import("./commands/worktree.js");
    const dataDir = path.resolve(expandHomePrefix(config?.database.embeddedPostgresDataDir ?? ""));
    if (!config || !fs.existsSync(path.join(dataDir, "PG_VERSION"))) {
      throw new Error(`No embedded database was found at ${dataDir}; nothing to restore into.`);
    }
    const handle = await ensureEmbeddedPostgres(dataDir, config.database.embeddedPostgresPort, { allowExisting: false });
    try {
      const target = `postgres://paperclip:paperclip@127.0.0.1:${handle.port}/paperclip`;
      await resetPostgresDatabase(withDatabase(target, "postgres"), "paperclip");
      await runDatabaseRestore({ connectionString: target, backupFile });
    } finally {
      await handle.stop();
    }
    return;
  }
  const url = new URL(connection.value);
  const database = decodeURIComponent(url.pathname.replace(/^\//, "")) || "paperclip";
  await resetPostgresDatabase(withDatabase(connection.value, "postgres"), database);
  await runDatabaseRestore({ connectionString: connection.value, backupFile });
}
