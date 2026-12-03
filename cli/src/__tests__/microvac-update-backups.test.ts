import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flipCurrentAtomic, initializeInstallStore, payloadPathFor, readInstallManifest, resolveInstallStorePaths, writeInstallManifestAtomic, type InstallRecord } from "../install-store.js";
import { crossesMinorOrMajor, updateCommand } from "../commands/update.js";
import {
  findRollbackBackup,
  listPreUpdateBackups,
  listRestorableVersions,
  parsePreUpdateBackupName,
  preUpdateBackupPrefix,
  prunePreUpdateBackups,
  retainedPreUpdateBackups,
} from "../update-backups.js";

let root: string;
let backupDir: string;
let previousHome: string | undefined;
let previousPaperclipHome: string | undefined;

function record(payloadPath: string, version: string): InstallRecord {
  return { source: "npm", version, channel: "canary", payloadPath, installedAt: "2026-12-02T00:00:00.000Z" };
}
function createPayload(payloadPath: string): string {
  const entrypoint = path.join(payloadPath, "node_modules", "paperclipai", "dist", "index.js");
  fs.mkdirSync(path.dirname(entrypoint), { recursive: true });
  fs.writeFileSync(entrypoint, "");
  return entrypoint;
}
function touchBackup(from: string, to: string, stamp: string): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const file = path.join(backupDir, `${preUpdateBackupPrefix({ fromVersion: from, toVersion: to })}-${stamp}.sql.gz`);
  fs.writeFileSync(file, "");
  return file;
}
/** A managed install on `current` whose previous payload is `previous`. */
function managedInstall(previous: string, current: string) {
  const paths = resolveInstallStorePaths(); initializeInstallStore(paths);
  const oldPayload = payloadPathFor(paths, "npm", previous); createPayload(oldPayload);
  const payload = payloadPathFor(paths, "npm", current); const executablePath = createPayload(payload);
  flipCurrentAtomic(payload, paths);
  writeInstallManifestAtomic({ schemaVersion: 1, ...record(payload, current), previous: [record(oldPayload, previous)] }, paths);
  return { paths, executablePath, oldPayload, payload };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "microvac-update-backups-"));
  backupDir = path.join(root, "backups", "pre-update");
  previousHome = process.env.HOME;
  previousPaperclipHome = process.env.PAPERCLIP_HOME;
  process.env.HOME = path.join(root, "home");
  process.env.PAPERCLIP_HOME = path.join(root, "paperclip");
});
afterEach(() => {
  vi.restoreAllMocks();
  if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
  if (previousPaperclipHome === undefined) delete process.env.PAPERCLIP_HOME; else process.env.PAPERCLIP_HOME = previousPaperclipHome;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("labelled pre-update backups", () => {
  it("names a backup after the update it protects and parses it back", () => {
    const file = touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261202-230000");
    expect(path.basename(file)).toBe("pre-update-v0.1.0-rc.14-to-v0.1.0-rc.15-20261202-230000.sql.gz");
    expect(parsePreUpdateBackupName(file)).toEqual({ file, fromVersion: "0.1.0-rc.14", toVersion: "0.1.0-rc.15", stamp: "20261202-230000" });
    expect(parsePreUpdateBackupName(path.join(backupDir, "paperclip-20261202-230000.sql.gz"))).toBeNull();
  });

  it("keeps the last 5 plus the last one taken on each stable version", () => {
    const stableOld = touchBackup("1.0.0", "1.1.0-rc.1", "20261101-000000");
    touchBackup("1.0.0", "1.1.0-rc.1", "20261001-000000");
    const stableOther = touchBackup("0.9.0", "1.0.0", "20260901-000000");
    for (let index = 1; index <= 6; index += 1) touchBackup(`1.1.0-rc.${index}`, `1.1.0-rc.${index + 1}`, `202612${String(index).padStart(2, "0")}-000000`);
    const kept = retainedPreUpdateBackups(listPreUpdateBackups(backupDir));
    expect(kept.size).toBe(7);
    expect(kept.has(stableOld)).toBe(true);
    expect(kept.has(stableOther)).toBe(true);
    const removed = prunePreUpdateBackups(backupDir).map((file) => path.basename(file)).sort();
    expect(removed).toEqual([
      "pre-update-v1.0.0-to-v1.1.0-rc.1-20261001-000000.sql.gz",
      "pre-update-v1.1.0-rc.1-to-v1.1.0-rc.2-20261201-000000.sql.gz",
    ]);
  });

  it("finds the newest backup of the update a rollback undoes", () => {
    touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261201-000000");
    const newest = touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261202-000000");
    touchBackup("0.1.0-rc.15", "0.1.0-rc.16", "20261203-000000");
    expect(findRollbackBackup(backupDir, { fromVersion: "0.1.0-rc.14", toVersion: "0.1.0-rc.15" })?.file).toBe(newest);
    expect(findRollbackBackup(backupDir, { fromVersion: "0.1.0-rc.13", toVersion: "0.1.0-rc.14" })).toBeNull();
  });
});

describe("restart mode", () => {
  it("drains when a minor or major version is crossed, adopts otherwise", () => {
    expect(crossesMinorOrMajor("0.1.0-rc.14", "0.1.0-rc.15")).toBe(false);
    expect(crossesMinorOrMajor("0.1.0-rc.15", "0.1.0")).toBe(false);
    expect(crossesMinorOrMajor("0.1.0", "0.1.1")).toBe(false);
    expect(crossesMinorOrMajor("0.1.3", "0.2.0-rc.1")).toBe(true);
    expect(crossesMinorOrMajor("1.4.0", "2.0.0")).toBe(true);
    expect(crossesMinorOrMajor(undefined, "2.0.0")).toBe(false);
  });

  it("labels the pre-update backup and adopts runs within a minor version", async () => {
    const paths = resolveInstallStorePaths(); initializeInstallStore(paths);
    const oldPayload = payloadPathFor(paths, "npm", "0.1.0-rc.14"); const executablePath = createPayload(oldPayload); flipCurrentAtomic(oldPayload, paths);
    writeInstallManifestAtomic({ schemaVersion: 1, ...record(oldPayload, "0.1.0-rc.14"), previous: [] }, paths);
    const backup = vi.fn(async () => undefined);
    const restartActiveService = vi.fn(async () => true);
    const runCommand = vi.fn(async (file: string, args: string[]) => {
      if (args[0] === "view") return { stdout: '"0.1.0-rc.15"\n', stderr: "" };
      if (file === "npm" && args[0] === "install") { createPayload(args[args.indexOf("--prefix") + 1]); return { stdout: "", stderr: "" }; }
      return { stdout: "0.1.0-rc.15\n", stderr: "" };
    });
    await updateCommand({}, { paths, executablePath, runCommand, backup, restartActiveService, hasInstanceData: () => true });
    expect(backup).toHaveBeenCalledWith({ fromVersion: "0.1.0-rc.14", toVersion: "0.1.0-rc.15" });
    expect(restartActiveService).toHaveBeenCalledWith("0.1.0-rc.15");
  });
});

describe("rollback with the pre-update backup", () => {
  it("backs up, stops, restores, flips, then starts the previous version", async () => {
    const { paths, executablePath, oldPayload } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    const preUpdate = touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261202-230000");
    const calls: string[] = [];
    const backup = vi.fn(async (label: { fromVersion: string; toVersion: string }) => { calls.push(`backup ${label.fromVersion}->${label.toVersion}`); return "/safety.sql.gz"; });
    const stopActiveService = vi.fn(async () => { calls.push("stop"); return true; });
    const restoreBackup = vi.fn(async (file: string) => { calls.push(`restore ${path.basename(file)} on ${readInstallManifest(paths)?.version}`); });
    const startStoppedService = vi.fn(async (version: string) => { calls.push(`start ${version}`); });
    const restartActiveService = vi.fn(async () => true);
    await updateCommand({ rollback: true, yes: true }, { paths, executablePath, backup, stopActiveService, restoreBackup, startStoppedService, restartActiveService, hasInstanceData: () => true, preUpdateBackupDir: () => backupDir });
    expect(calls).toEqual([
      "backup 0.1.0-rc.15->0.1.0-rc.14",
      "stop",
      `restore ${path.basename(preUpdate)} on 0.1.0-rc.15`,
      "start 0.1.0-rc.14",
    ]);
    expect(restartActiveService).not.toHaveBeenCalled();
    expect(readInstallManifest(paths)?.version).toBe("0.1.0-rc.14");
    expect(fs.realpathSync(paths.currentPath)).toBe(fs.realpathSync(oldPayload));
  });

  it("asks before losing data and keeps everything when declined", async () => {
    const { paths, executablePath } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261202-230000");
    const confirm = vi.fn(async () => false);
    const restoreBackup = vi.fn();
    await expect(updateCommand({ rollback: true }, { paths, executablePath, confirm, restoreBackup, preUpdateBackupDir: () => backupDir })).rejects.toThrow("--no-restore");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Data created since that backup is lost"));
    expect(restoreBackup).not.toHaveBeenCalled();
    expect(readInstallManifest(paths)?.version).toBe("0.1.0-rc.15");
  });

  it("keeps the database with --no-restore", async () => {
    const { paths, executablePath } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261202-230000");
    const restoreBackup = vi.fn();
    const restartActiveService = vi.fn(async () => true);
    await updateCommand({ rollback: true, restore: false }, { paths, executablePath, restoreBackup, restartActiveService, preUpdateBackupDir: () => backupDir });
    expect(restoreBackup).not.toHaveBeenCalled();
    expect(restartActiveService).toHaveBeenCalledWith("0.1.0-rc.14");
    expect(readInstallManifest(paths)?.version).toBe("0.1.0-rc.14");
  });

  it("puts the database back and keeps the current version when the restore fails", async () => {
    const { paths, executablePath } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261202-230000");
    const restoreBackup = vi.fn(async (file: string) => { if (file !== "/safety.sql.gz") throw new Error("psql failed"); });
    const startStoppedService = vi.fn(async () => undefined);
    await expect(updateCommand({ rollback: true, yes: true }, {
      paths, executablePath, restoreBackup, startStoppedService,
      backup: async () => "/safety.sql.gz", stopActiveService: async () => true, hasInstanceData: () => true, preUpdateBackupDir: () => backupDir,
    })).rejects.toThrow("the database was put back from safety.sql.gz and 0.1.0-rc.15 is still active");
    expect(restoreBackup).toHaveBeenLastCalledWith("/safety.sql.gz");
    expect(startStoppedService).toHaveBeenCalledWith("0.1.0-rc.15");
    expect(readInstallManifest(paths)?.version).toBe("0.1.0-rc.15");
  });
});

describe("forced adoption", () => {
  it("adopts runs across a minor version with --adopt, drains without it", async () => {
    const npmFor = (version: string) => vi.fn(async (file: string, args: string[]) => {
      if (args[0] === "view") return { stdout: `"${version}"\n`, stderr: "" };
      if (file === "npm" && args[0] === "install") { createPayload(args[args.indexOf("--prefix") + 1]); return { stdout: "", stderr: "" }; }
      return { stdout: `${version}\n`, stderr: "" };
    });
    const { paths, executablePath } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    const drained = vi.fn(async () => true);
    await updateCommand({ version: "0.2.0-rc.1" }, { paths, executablePath, runCommand: npmFor("0.2.0-rc.1"), backup: async () => undefined, restartActiveService: drained, hasInstanceData: () => true });
    expect(drained).toHaveBeenCalledWith("0.2.0-rc.1", { waitForDrain: true });
    const adopted = vi.fn(async () => true);
    const updatedExecutable = path.join(payloadPathFor(paths, "npm", "0.2.0-rc.1"), "node_modules", "paperclipai", "dist", "index.js");
    await updateCommand({ version: "0.3.0-rc.1", adopt: true }, { paths, executablePath: updatedExecutable, runCommand: npmFor("0.3.0-rc.1"), backup: async () => undefined, restartActiveService: adopted, hasInstanceData: () => true });
    expect(adopted).toHaveBeenCalledWith("0.3.0-rc.1");
  });
});

describe("version restore", () => {
  const npmInstalls = () => vi.fn(async (file: string, args: string[]) => {
    if (file === "npm" && args[0] === "install") { createPayload(args[args.indexOf("--prefix") + 1]); return { stdout: "", stderr: "" }; }
    return { stdout: "0.1.0-rc.13\n", stderr: "" };
  });

  it("lists each version that still has a backup taken when leaving it, newest backup first", () => {
    touchBackup("0.1.0-rc.13", "0.1.0-rc.14", "20261201-000000");
    const newest = touchBackup("0.1.0-rc.13", "0.1.0-rc.14", "20261202-000000");
    const rc14 = touchBackup("0.1.0-rc.14", "0.1.0-rc.15", "20261203-000000");
    expect(listRestorableVersions(backupDir)).toEqual([
      { version: "0.1.0-rc.14", backup: expect.objectContaining({ file: rc14 }) },
      { version: "0.1.0-rc.13", backup: expect.objectContaining({ file: newest }) },
    ]);
  });

  it("backs up, installs the version, stops, restores its backup, switches, then starts it", async () => {
    const { paths, executablePath } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    const rc13 = touchBackup("0.1.0-rc.13", "0.1.0-rc.14", "20261201-000000");
    const calls: string[] = [];
    const runCommand = npmInstalls();
    await updateCommand({ restoreVersion: "0.1.0-rc.13", yes: true }, {
      paths, executablePath, runCommand, hasInstanceData: () => true, preUpdateBackupDir: () => backupDir,
      backup: async (label) => { calls.push(`backup ${label.fromVersion}->${label.toVersion}`); return "/safety.sql.gz"; },
      stopActiveService: async () => { calls.push("stop"); return true; },
      restoreBackup: async (file) => { calls.push(`restore ${path.basename(file)} on ${readInstallManifest(paths)?.version}`); },
      startStoppedService: async (version) => { calls.push(`start ${version}`); },
    });
    expect(calls).toEqual([
      "backup 0.1.0-rc.15->0.1.0-rc.13",
      "stop",
      `restore ${path.basename(rc13)} on 0.1.0-rc.15`,
      "start 0.1.0-rc.13",
    ]);
    expect(runCommand).toHaveBeenCalledWith("npm", expect.arrayContaining(["install"]), expect.anything());
    const manifest = readInstallManifest(paths);
    expect(manifest?.version).toBe("0.1.0-rc.13");
    expect(manifest?.channel).toBe("pinned");
    expect(manifest?.previous[0]?.version).toBe("0.1.0-rc.15");
    expect(fs.realpathSync(paths.currentPath)).toBe(fs.realpathSync(payloadPathFor(paths, "npm", "0.1.0-rc.13")));
  });

  it("refuses a version without a backup and asks before losing data", async () => {
    const { paths, executablePath } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    await expect(updateCommand({ restoreVersion: "0.1.0-rc.12", yes: true }, { paths, executablePath, preUpdateBackupDir: () => backupDir }))
      .rejects.toThrow("No pre-update backup of 0.1.0-rc.12");
    touchBackup("0.1.0-rc.13", "0.1.0-rc.14", "20261201-000000");
    const confirm = vi.fn(async () => false);
    const restoreBackup = vi.fn();
    await expect(updateCommand({ restoreVersion: "0.1.0-rc.13" }, { paths, executablePath, confirm, restoreBackup, preUpdateBackupDir: () => backupDir }))
      .rejects.toThrow("Version restore cancelled");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Data created since that backup is lost"));
    expect(restoreBackup).not.toHaveBeenCalled();
    expect(readInstallManifest(paths)?.version).toBe("0.1.0-rc.15");
  });

  it("puts the database and the version back when the restored version does not start", async () => {
    const { paths, executablePath, payload } = managedInstall("0.1.0-rc.14", "0.1.0-rc.15");
    touchBackup("0.1.0-rc.13", "0.1.0-rc.14", "20261201-000000");
    const restored: string[] = [];
    const started: string[] = [];
    await expect(updateCommand({ restoreVersion: "0.1.0-rc.13", yes: true }, {
      paths, executablePath, runCommand: npmInstalls(), hasInstanceData: () => true, preUpdateBackupDir: () => backupDir,
      backup: async () => "/safety.sql.gz", stopActiveService: async () => true,
      restoreBackup: async (file) => { restored.push(path.basename(file)); },
      startStoppedService: async (version) => { started.push(version); if (version === "0.1.0-rc.13") throw new Error("health timeout"); },
    })).rejects.toThrow("0.1.0-rc.13 did not start; the database was put back from safety.sql.gz and 0.1.0-rc.15 is active again");
    expect(restored.at(-1)).toBe("safety.sql.gz");
    expect(started).toEqual(["0.1.0-rc.13", "0.1.0-rc.15"]);
    expect(readInstallManifest(paths)?.version).toBe("0.1.0-rc.15");
    expect(fs.realpathSync(paths.currentPath)).toBe(fs.realpathSync(payload));
  });
});
