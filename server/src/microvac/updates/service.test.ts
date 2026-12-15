import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MicrovacUpdateChannel } from "@paperclipai/shared";
import { channelOfManifest, readManagedInstallManifest, managedInstallLayout } from "./install.js";
import { tailOfLog, type UpdateProcessHandle, type UpdateProcessLauncher, type UpdateProcessOutcome } from "./process.js";
import type { PublishedVersion, UpdateRegistry } from "./registry.js";
import { MicrovacCoreUpdates, nextWindowAt, type CoreUpdatesOptions } from "./service.js";

let root: string;
let home: string;
let backupDir: string;

function writeManifest(manifest: { version: string; channel: string; previous?: Array<{ version: string }> }) {
  const cliRoot = path.join(home, "cli");
  fs.mkdirSync(path.join(cliRoot, "current", "node_modules", "@microvac", "cli", "dist"), { recursive: true });
  fs.writeFileSync(path.join(cliRoot, "current", "node_modules", "@microvac", "cli", "dist", "index.js"), "");
  fs.writeFileSync(
    path.join(cliRoot, "install.json"),
    JSON.stringify({
      schemaVersion: 1,
      source: "npm",
      version: manifest.version,
      channel: manifest.channel,
      payloadPath: path.join(cliRoot, "installs", "npm", manifest.version),
      installedAt: "2026-12-03T00:00:00.000Z",
      previous: (manifest.previous ?? []).map((entry) => ({ ...entry, source: "npm", channel: "pinned", payloadPath: path.join(cliRoot, "installs", "npm", entry.version) })),
    }),
  );
}

class FakeLauncher implements UpdateProcessLauncher {
  started: Array<{ runId: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
  result: UpdateProcessOutcome = { exitCode: null, lost: false };
  log = "";
  async start(input: { runId: string; args: string[]; env: NodeJS.ProcessEnv }): Promise<UpdateProcessHandle> {
    this.started.push(input);
    return { unit: `microvac-update-${input.runId}`, pid: null, logFile: "unused.log", exitFile: "unused.exit" };
  }
  async outcome(): Promise<UpdateProcessOutcome> {
    return this.result;
  }
  logTail(_handle: UpdateProcessHandle, lines: number): string[] {
    return tailOfLog(this.log, lines);
  }
}

function fakeRegistry(versions: Partial<Record<MicrovacUpdateChannel, PublishedVersion | null>>): UpdateRegistry & { calls: number } {
  const registry = {
    calls: 0,
    async latest(channel: MicrovacUpdateChannel) {
      registry.calls += 1;
      return versions[channel] ?? null;
    },
    async releaseNotes(version: string) {
      return { body: `Notes of ${version}`, url: `https://github.com/microvac-ai/microvac/releases/tag/microvac-v${version}` };
    },
  };
  return registry;
}

function makeUpdates(overrides: Partial<CoreUpdatesOptions> = {}) {
  const launcher = (overrides.launcher as FakeLauncher | undefined) ?? new FakeLauncher();
  const updates = new MicrovacCoreUpdates({
    stateFile: path.join(root, "instance", "microvac-updates.json"),
    paperclipHome: home,
    instanceId: "default",
    backupDir,
    currentVersion: "0.1.0-rc.20",
    registry: fakeRegistry({ beta: { version: "0.1.0-rc.21", installable: true } }),
    launcher,
    countActiveRuns: async () => 0,
    installMode: "managed",
    nodePath: "/usr/bin/node",
    env: { PATH: "/usr/bin" },
    now: () => new Date(Date.now()),
    ...overrides,
  });
  return { updates, launcher };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-03T10:00:00"), toFake: ["setTimeout", "clearTimeout", "Date"] });
  root = fs.mkdtempSync(path.join(os.tmpdir(), "microvac-core-updates-"));
  home = path.join(root, "paperclip");
  backupDir = path.join(root, "backups");
  writeManifest({ version: "0.1.0-rc.20", channel: "canary", previous: [{ version: "0.1.0-rc.19" }] });
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("Microvac core updates", () => {

  describe("a version change made outside the UI", () => {
    function writeState(state: Record<string, unknown>) {
      const file = path.join(root, "instance", "microvac-updates.json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ version: 1, settings: { autoUpdate: false, window: "03:00", notifyPush: false }, check: null, notifiedVersion: null, lastAutoWindow: null, ...state }));
    }
    const staleRun = {
      id: "old", kind: "update", state: "rolled_back", trigger: "manual", fromVersion: "0.1.0-rc.17", targetVersion: "0.1.0-rc.18",
      startedAt: "2026-12-01T10:00:00.000Z", finishedAt: "2026-12-01T10:05:00.000Z", activeRuns: null,
      error: "Updated payload failed service validation and was rolled back to 0.1.0-rc.17.", handle: null, drainDeadline: null,
    };

    it("replaces a stale failed run with the update that actually happened", async () => {
      writeState({ run: staleRun });
      const { updates } = makeUpdates();
      updates.start();
      const run = (await updates.status()).run;
      expect(run).toMatchObject({ kind: "update", state: "succeeded", trigger: "external", fromVersion: "0.1.0-rc.17", targetVersion: "0.1.0-rc.20", error: null, log: [] });
      expect(run!.finishedAt).toBe("2026-12-03T00:00:00.000Z");
      // Recorded once: the next start finds nothing new.
      const again = makeUpdates();
      again.updates.start();
      expect((await again.updates.status()).run).toMatchObject({ id: run!.id, trigger: "external" });
    });

    it("records a downgrade made outside the UI as a rollback", async () => {
      writeState({ run: null, lastSeenVersion: "0.1.0-rc.22" });
      const { updates } = makeUpdates();
      updates.start();
      expect((await updates.status()).run).toMatchObject({ kind: "rollback", state: "succeeded", trigger: "external", fromVersion: "0.1.0-rc.22", targetVersion: "0.1.0-rc.20" });
    });

    it("keeps the last run when the version did not change", async () => {
      writeState({ run: { ...staleRun, state: "succeeded", error: null, targetVersion: "0.1.0-rc.20" } });
      const { updates } = makeUpdates();
      updates.start();
      expect((await updates.status()).run).toMatchObject({ id: "old", trigger: "manual" });
    });

    it("records nothing on a first start", async () => {
      const { updates } = makeUpdates();
      updates.start();
      expect((await updates.status()).run).toBeNull();
    });
  });
  it("shows the manual procedure and checks nothing on a source install", async () => {
    const registry = fakeRegistry({ beta: { version: "0.1.0-rc.21", installable: true } });
    const { updates } = makeUpdates({ installMode: "source", registry });
    updates.start();
    const status = await updates.check();
    expect(status).toMatchObject({ installMode: "source", channel: null, updateAvailable: false });
    expect(status.manualProcedure).toContain("managed install");
    expect(registry.calls).toBe(0);
    expect(updates.nextWakeAt()).toBeNull();
    await expect(updates.apply()).rejects.toThrow("managed install");
  });

  it("offers the newest version of the channel with its release notes, and checks again in 6 hours", async () => {
    const { updates } = makeUpdates();
    const status = await updates.check();
    expect(status).toMatchObject({
      channel: "beta",
      latestVersion: "0.1.0-rc.21",
      updateAvailable: true,
      previousVersion: "0.1.0-rc.19",
      releaseNotes: "Notes of 0.1.0-rc.21",
    });
    updates.start();
    expect(updates.nextWakeAt()).toBe(new Date("2026-12-03T16:00:00").getTime());
  });

  it("fetches the release notes again while it has only the link", async () => {
    let answers = 0;
    const registry = {
      ...fakeRegistry({ beta: { version: "0.1.0-rc.21", installable: true } }),
      async releaseNotes(version: string) {
        answers += 1;
        const url = `https://github.com/microvac-ai/microvac/releases/tag/microvac-v${version}`;
        return answers === 1 ? { body: null, url } : { body: `Notes of ${version}`, url };
      },
    };
    const { updates } = makeUpdates({ registry });
    expect(await updates.check()).toMatchObject({ releaseNotes: null, releaseUrl: expect.stringContaining("microvac-v0.1.0-rc.21") });
    expect(await updates.check()).toMatchObject({ releaseNotes: "Notes of 0.1.0-rc.21" });
    await updates.check();
    expect(answers).toBe(2);
  });

  it("does not offer a version whose server package is not downloadable yet, and checks again sooner", async () => {
    const { updates } = makeUpdates({ registry: fakeRegistry({ beta: { version: "0.1.0-rc.21", installable: false } }) });
    updates.start();
    const status = await updates.check();
    expect(status).toMatchObject({ latestVersion: "0.1.0-rc.21", updateAvailable: false });
    expect(updates.nextWakeAt()).toBe(new Date("2026-12-03T10:20:00").getTime());
  });

  it("offers the newest downloadable version while a newer one waits for its server package, and checks again sooner", async () => {
    const registry = fakeRegistry({ beta: { version: "0.1.0-rc.21", installable: true, pendingVersion: "0.1.0-rc.22" } });
    const { updates } = makeUpdates({ registry });
    updates.start();
    const status = await updates.check();
    expect(status).toMatchObject({ latestVersion: "0.1.0-rc.21", updateAvailable: true });
    expect(updates.nextWakeAt()).toBe(new Date("2026-12-03T10:20:00").getTime());
  });

  it("never offers an older version", async () => {
    const { updates } = makeUpdates({ registry: fakeRegistry({ beta: { version: "0.1.0-rc.19", installable: true } }) });
    expect((await updates.check()).updateAvailable).toBe(false);
  });

  it("follows a pinned install's version kind for its channel", () => {
    expect(channelOfManifest({ version: "0.2.0", channel: "pinned", payloadPath: "", previous: [] })).toBe("stable");
    expect(channelOfManifest({ version: "0.2.0-rc.1", channel: "pinned", payloadPath: "", previous: [] })).toBe("beta");
    expect(channelOfManifest({ version: "0.2.0-rc.1", channel: "latest", payloadPath: "", previous: [] })).toBe("stable");
  });

  it("starts the CLI update in its own process, adopting runs within a minor version", async () => {
    const { updates, launcher } = makeUpdates();
    await updates.check();
    const status = await updates.apply();
    expect(status.run).toMatchObject({ kind: "update", state: "running", fromVersion: "0.1.0-rc.20", targetVersion: "0.1.0-rc.21" });
    expect(launcher.started[0]!.args).toEqual([
      "/usr/bin/node",
      path.join(home, "cli", "current", "node_modules", "@microvac", "cli", "dist", "index.js"),
      "update",
      "--version",
      "0.1.0-rc.21",
      "--beta",
      "--yes",
      "--adopt",
    ]);
    expect(launcher.started[0]!.env).toMatchObject({ PAPERCLIP_HOME: home, PAPERCLIP_INSTANCE_ID: "default" });
    await expect(updates.apply()).rejects.toThrow("already in progress");

    launcher.log = "Updated paperclipai 0.1.0-rc.20 → 0.1.0-rc.21 and restarted the active service.\n";
    launcher.result = { exitCode: 0, lost: false };
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await updates.status()).run).toMatchObject({ state: "succeeded", error: null });
  });

  it("finishes the run the previous server started, after the restart", async () => {
    const first = makeUpdates();
    await first.updates.check();
    await first.updates.apply();
    first.updates.stop();

    const launcher = new FakeLauncher();
    launcher.result = { exitCode: 1, lost: false };
    launcher.log = "\u001b[36m◒\u001b[39m  Installing\n◐\nError: Updated payload failed service validation and was rolled back to 0.1.0-rc.20.\n";
    const { updates } = makeUpdates({ launcher });
    updates.start();
    await vi.advanceTimersByTimeAsync(0);
    const run = (await updates.status()).run;
    expect(run).toMatchObject({ state: "rolled_back", targetVersion: "0.1.0-rc.21" });
    expect(run?.error).toContain("rolled back to 0.1.0-rc.20");
    expect(run?.log).toEqual(["◒  Installing", "Error: Updated payload failed service validation and was rolled back to 0.1.0-rc.20."]);
  });

  it("reports an update process that vanished", async () => {
    const { updates, launcher } = makeUpdates();
    await updates.check();
    await updates.apply();
    launcher.result = { exitCode: null, lost: true };
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await updates.status()).run).toMatchObject({ state: "failed", error: "The update process stopped without reporting its result." });
  });

  describe("across a minor version", () => {
    const minor = () => fakeRegistry({ beta: { version: "0.2.0-rc.1", installable: true } });

    it("waits for active runs, then updates", async () => {
      let active = 2;
      const { updates, launcher } = makeUpdates({ registry: minor(), countActiveRuns: async () => active });
      await updates.check();
      expect((await updates.apply()).run).toMatchObject({ state: "draining", activeRuns: 2 });
      expect(launcher.started).toHaveLength(0);
      active = 0;
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await updates.status()).run?.state).toBe("running");
      expect(launcher.started).toHaveLength(1);
    });

    it("asks the admin to force or cancel after 10 minutes", async () => {
      const { updates, launcher } = makeUpdates({ registry: minor(), countActiveRuns: async () => 1 });
      await updates.check();
      await updates.apply();
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 15_000);
      expect((await updates.status()).run).toMatchObject({ state: "drain_timeout", activeRuns: 1 });
      expect((await updates.force()).run?.state).toBe("running");
      expect(launcher.started[0]!.args).toContain("--adopt");
    });

    it("cancels a waiting update", async () => {
      const { updates, launcher } = makeUpdates({ registry: minor(), countActiveRuns: async () => 1 });
      await updates.check();
      await updates.apply();
      expect((await updates.cancel()).run?.state).toBe("cancelled");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(launcher.started).toHaveLength(0);
      await expect(updates.force()).rejects.toThrow("waiting");
    });
  });

  it("rolls back and restores a version through the CLI", async () => {
    const { updates, launcher } = makeUpdates();
    expect((await updates.rollback()).run).toMatchObject({ kind: "rollback", targetVersion: "0.1.0-rc.19" });
    expect(launcher.started[0]!.args.slice(2)).toEqual(["update", "--rollback", "--yes"]);
    launcher.result = { exitCode: 0, lost: false };
    await vi.advanceTimersByTimeAsync(5_000);

    await expect(updates.restore("0.1.0-rc.18")).rejects.toThrow("No pre-update backup");
    fs.mkdirSync(path.join(backupDir, "pre-update"), { recursive: true });
    for (const file of [
      "pre-update-v0.1.0-rc.18-to-v0.1.0-rc.19-20261202-090000.sql.gz",
      "pre-update-v0.1.0-rc.18-to-v0.1.0-rc.19-20261202-100000.sql.gz",
      "pre-update-v0.1.0-rc.20-to-v0.1.0-rc.21-20261203-090000.sql.gz",
      "unrelated.sql.gz",
    ]) fs.writeFileSync(path.join(backupDir, "pre-update", file), "");
    expect((await updates.status()).restorableVersions).toEqual([
      { version: "0.1.0-rc.18", backupTakenAt: "2026-12-02T10:00:00", backupFile: "pre-update-v0.1.0-rc.18-to-v0.1.0-rc.19-20261202-100000.sql.gz" },
    ]);
    launcher.result = { exitCode: null, lost: false };
    expect((await updates.restore("0.1.0-rc.18")).run).toMatchObject({ kind: "restore", targetVersion: "0.1.0-rc.18" });
    expect(launcher.started[1]!.args.slice(2)).toEqual(["update", "--restore-version", "0.1.0-rc.18", "--yes"]);
  });

  it("changes the channel through the CLI, then checks the new channel", async () => {
    const setChannel = vi.fn(async (channel: MicrovacUpdateChannel) => writeManifest({ version: "0.1.0-rc.20", channel: channel === "beta" ? "canary" : "latest" }));
    const { updates } = makeUpdates({ setChannel, registry: fakeRegistry({ stable: { version: "0.1.0", installable: true } }) });
    const status = await updates.updateSettings({ channel: "stable" });
    expect(setChannel).toHaveBeenCalledWith("stable");
    expect(status).toMatchObject({ channel: "stable", latestVersion: "0.1.0", updateAvailable: true });
    expect(readManagedInstallManifest(managedInstallLayout(home))?.channel).toBe("latest");
    await expect(updates.updateSettings({ window: "25:00" })).rejects.toThrow("HH:MM");
  });

  it("auto-updates inside the window only, and announces a version once by push", async () => {
    const notifyAdmins = vi.fn(async () => {});
    const { updates, launcher } = makeUpdates({ notifyAdmins });
    updates.start();
    await updates.updateSettings({ autoUpdate: true, window: "03:00", notifyPush: true });
    await updates.check();
    await updates.check();
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifyAdmins).toHaveBeenCalledWith({ version: "0.1.0-rc.21", releaseUrl: expect.stringContaining("microvac-v0.1.0-rc.21") });
    expect(launcher.started).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(new Date("2026-12-04T03:00:00").getTime() - Date.now() + 1);
    expect(launcher.started).toHaveLength(1);
    expect((await updates.status()).run).toMatchObject({ trigger: "auto", targetVersion: "0.1.0-rc.21" });
  });

  it("computes the next update window", () => {
    expect(nextWindowAt(new Date("2026-12-03T02:00:00"), "03:00", null)).toEqual(new Date("2026-12-03T03:00:00"));
    expect(nextWindowAt(new Date("2026-12-03T03:20:00"), "03:00", null)).toEqual(new Date("2026-12-03T03:20:00"));
    expect(nextWindowAt(new Date("2026-12-03T03:20:00"), "03:00", "2026-12-03")).toEqual(new Date("2026-12-04T03:00:00"));
    expect(nextWindowAt(new Date("2026-12-03T05:00:00"), "03:00", null)).toEqual(new Date("2026-12-04T03:00:00"));
  });
});
