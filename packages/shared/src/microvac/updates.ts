// Microvac core updates (ADR 0012, docs/microvac/core-updates.md): the contract
// shared by the CLI (which applies an update), the server (which checks, starts
// and follows it) and the UI (Settings > Instance).

/** Update channel offered to the admin; npm dist-tag `latest` / `beta`. */
export type MicrovacUpdateChannel = "stable" | "beta";

export const MICROVAC_UPDATE_CHANNELS: readonly MicrovacUpdateChannel[] = ["stable", "beta"];

/** Default auto-update window start, instance local time. */
export const MICROVAC_DEFAULT_UPDATE_WINDOW = "03:00";

/** How long an update waits for runs to finish when it crosses a minor or major version. */
export const MICROVAC_DRAIN_TIMEOUT_MS = 10 * 60 * 1000;

/** How often the server checks the dist-tag of its channel. */
export const MICROVAC_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Labelled pre-update backups:
//   <backup dir>/pre-update/pre-update-v<from>-to-v<to>-<YYYYMMDD-HHMMSS>.sql.gz
// ---------------------------------------------------------------------------

export interface PreUpdateBackupName {
  fromVersion: string;
  toVersion: string;
  /** Local time stamp from the file name, `YYYYMMDD-HHMMSS`. */
  stamp: string;
}

const PRE_UPDATE_BACKUP_PATTERN =
  /^pre-update-v(?<from>.+?)-to-v(?<to>.+)-(?<stamp>\d{8}-\d{6})(?:-[0-9a-f-]{36})?\.sql(?:\.gz)?$/;

export function preUpdateBackupPrefix(label: { fromVersion: string; toVersion: string }): string {
  return `pre-update-v${label.fromVersion}-to-v${label.toVersion}`;
}

/** Parses a pre-update backup file name (no directory); null for any other file. */
export function parsePreUpdateBackupFileName(fileName: string): PreUpdateBackupName | null {
  const match = PRE_UPDATE_BACKUP_PATTERN.exec(fileName);
  if (!match?.groups) return null;
  return { fromVersion: match.groups.from, toVersion: match.groups.to, stamp: match.groups.stamp };
}

/** `20261203-083014` → an ISO-like local date `2026-12-03T08:30:14`. */
export function preUpdateBackupStampToLocalIso(stamp: string): string {
  return `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}`;
}

// ---------------------------------------------------------------------------
// Admin API: /api/microvac/updates
// ---------------------------------------------------------------------------

/** How this instance was installed; only a managed install updates from the UI. */
export type MicrovacInstallMode = "managed" | "source" | "unknown";

export type MicrovacUpdateRunKind = "update" | "rollback" | "restore";

export type MicrovacUpdateRunState =
  /** Waiting for active runs to finish before a minor/major update. */
  | "draining"
  /** The drain timed out: the admin chooses Force or Cancel. */
  | "drain_timeout"
  /** The CLI is running (backup, install, switch, restart). */
  | "running"
  | "succeeded"
  /** The new version failed its health check and the CLI went back to the previous one. */
  | "rolled_back"
  | "failed"
  | "cancelled";

export interface MicrovacUpdateRun {
  id: string;
  kind: MicrovacUpdateRunKind;
  state: MicrovacUpdateRunState;
  /** `external`: the version changed outside the UI (CLI, script), seen at server start. */
  trigger: "manual" | "auto" | "external";
  fromVersion: string | null;
  targetVersion: string | null;
  startedAt: string;
  finishedAt: string | null;
  /** Runs still active while draining. */
  activeRuns: number | null;
  /** Last lines of the CLI output. */
  log: string[];
  error: string | null;
}

export interface MicrovacRestorableVersion {
  version: string;
  /** When the backup of that version was taken (local time, ISO-like). */
  backupTakenAt: string;
  backupFile: string;
}

export interface MicrovacUpdateSettings {
  autoUpdate: boolean;
  /** `HH:MM`, instance local time. */
  window: string;
  /** Push notification to admins when a new version is found. */
  notifyPush: boolean;
}

export interface MicrovacUpdateStatus {
  installMode: MicrovacInstallMode;
  /** Version the server runs. */
  currentVersion: string;
  /** Null when the install is not managed. */
  channel: MicrovacUpdateChannel | null;
  latestVersion: string | null;
  updateAvailable: boolean;
  checkedAt: string | null;
  checkError: string | null;
  /** Markdown body of the GitHub release of `latestVersion`. */
  releaseNotes: string | null;
  releaseUrl: string | null;
  /** Version a rollback goes back to. */
  previousVersion: string | null;
  restorableVersions: MicrovacRestorableVersion[];
  settings: MicrovacUpdateSettings;
  run: MicrovacUpdateRun | null;
  /** Shown instead of the update controls when the install is not managed. */
  manualProcedure: string | null;
}

export interface MicrovacUpdateSettingsPatch {
  channel?: MicrovacUpdateChannel;
  autoUpdate?: boolean;
  window?: string;
  notifyPush?: boolean;
}

/** Same `major.minor`? Otherwise the update drains runs instead of adopting them. */
export function crossesMinorOrMajorVersion(fromVersion: string | null | undefined, toVersion: string): boolean {
  if (!fromVersion) return false;
  const core = (value: string) => value.replace(/^v/, "").split("-", 1)[0]!.split(".").map((part) => Number(part) || 0);
  const [fromMajor = 0, fromMinor = 0] = core(fromVersion);
  const [toMajor = 0, toMinor = 0] = core(toVersion);
  return fromMajor !== toMajor || fromMinor !== toMinor;
}

/** SemVer order with numeric prerelease identifiers. */
export function compareMicrovacVersions(left: string, right: string): number {
  const parse = (value: string) => {
    const [core, prerelease = ""] = value.replace(/^v/, "").split("-", 2);
    return { numbers: core!.split(".").map((part) => Number(part) || 0), prerelease };
  };
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.numbers.length, b.numbers.length); index += 1) {
    const delta = (a.numbers[index] ?? 0) - (b.numbers[index] ?? 0);
    if (delta !== 0) return Math.sign(delta);
  }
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
