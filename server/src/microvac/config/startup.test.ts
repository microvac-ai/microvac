import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConfigJournal } from "./journal.js";
import { policyKeys } from "./catalog.js";
import { DEFAULT_CONFIG_POLICY, POLICY_FIELDS } from "./policy.js";
import { ConfigService, type InstanceSettingsAccess } from "./service.js";
import { StartupConfigFile, startupFileIssues, startupKeys } from "./startup-file.js";
import { readGuardState, runStartupGuard, type GuardDeps, type StartupGuardState } from "./startup-guard.js";
import { detectRestartMode, healthUrlFor, StartupRestarter, systemdUnitOf } from "./startup-restart.js";

const now = "2026-12-03T08:00:00.000Z";

function configFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    $meta: { version: 1, updatedAt: now, source: "onboard" },
    database: { mode: "embedded-postgres", embeddedPostgresDataDir: "/tmp/db", embeddedPostgresPort: 54329 },
    logging: { mode: "file", logDir: "/tmp/logs" },
    server: { deploymentMode: "local_trusted", exposure: "private", host: "127.0.0.1", port: 3291, allowedHostnames: [], serveUi: true },
    llm: { provider: "claude", apiKey: "sk-secret" },
    ...overrides,
  };
}

describe("startup keys", () => {
  it("lists the schema leaves with the file's values, secrets as set or unset, all risky", () => {
    const keys = startupKeys(configFile());
    const byKey = new Map(keys.map((key) => [key.key, key]));
    expect(byKey.get("startup.server.port")).toMatchObject({ type: "number", value: 3291, default: 3100, risk: "risky", scope: "startup" });
    expect(byKey.get("startup.server.deploymentMode")).toMatchObject({
      type: "choice",
      options: ["local_trusted", "authenticated"],
      value: "local_trusted",
      title: "Deployment mode",
    });
    expect(byKey.get("startup.llm.apiKey")).toMatchObject({ secret: true, value: "set" });
    expect(byKey.get("startup.telemetry.enabled")).toMatchObject({ type: "boolean", value: null });
    expect([...byKey.keys()].some((key) => key.startsWith("startup.$meta"))).toBe(false);
    expect(keys.every((key) => key.risk === "risky")).toBe(true);
  });

  it("lists keys the schema does not know as json", () => {
    const keys = startupKeys(configFile({ custom: { flag: true } }));
    expect(keys.find((key) => key.key === "startup.custom")).toMatchObject({ type: "json", value: { flag: true } });
  });

  it("validates a whole file", () => {
    expect(startupFileIssues(configFile())).toEqual([]);
    expect(startupFileIssues(configFile({ server: { deploymentMode: "nope" } })).join("\n")).toContain("server.deploymentMode");
  });
});

describe("the confirmation window policy", () => {
  it("defaults to 15 minutes, accepts 0 to 1440 whole minutes", () => {
    expect(DEFAULT_CONFIG_POLICY.confirmWindowMinutes).toBe(15);
    expect(POLICY_FIELDS.confirmWindowMinutes.parse(0)).toBe(0);
    expect(POLICY_FIELDS.confirmWindowMinutes.parse(1440)).toBe(1440);
    expect(POLICY_FIELDS.confirmWindowMinutes.parse(1441)).toBeNull();
    expect(POLICY_FIELDS.confirmWindowMinutes.parse(2.5)).toBeNull();
    expect(POLICY_FIELDS.confirmWindowMinutes.parse("15")).toBeNull();
    expect(policyKeys(DEFAULT_CONFIG_POLICY).find((key) => key.key === "microvac.confirmWindowMinutes")).toMatchObject({
      type: "number",
      value: 15,
      default: 15,
      risk: "risky",
    });
  });
});

describe("restart mode and health URL", () => {
  it("reads the systemd unit from the cgroup", () => {
    expect(systemdUnitOf("0::/user.slice/user-1000.slice/user@1000.service/app.slice/microvac.service\n")).toBe("microvac.service");
    expect(systemdUnitOf("0::/user.slice/user-1000.slice/session-3.scope\n")).toBeNull();
  });

  it("picks systemd, signal or respawn", () => {
    const cgroup = "0::/user.slice/user@1000.service/app.slice/microvac.service";
    expect(detectRestartMode({ env: { INVOCATION_ID: "x" }, cgroup, systemdRunAvailable: true })).toEqual({
      mode: "systemd",
      unit: "microvac.service",
    });
    expect(detectRestartMode({ env: { INVOCATION_ID: "x" }, cgroup, systemdRunAvailable: false }).mode).toBe("respawn");
    expect(detectRestartMode({ env: { XPC_SERVICE_NAME: "ai.microvac" }, cgroup: null, systemdRunAvailable: false }).mode).toBe("signal");
    expect(detectRestartMode({ env: {}, cgroup: null, systemdRunAvailable: true }).mode).toBe("respawn");
    expect(detectRestartMode({ env: { MICROVAC_RESTART_MODE: "signal" }, cgroup, systemdRunAvailable: true }).mode).toBe("signal");
  });

  it("builds the health URL from the file, PORT first", () => {
    expect(healthUrlFor(configFile(), {})).toBe("http://127.0.0.1:3291/api/health");
    expect(healthUrlFor(configFile(), { PORT: "4000" })).toBe("http://127.0.0.1:4000/api/health");
    expect(healthUrlFor({ server: { host: "0.0.0.0" } }, {})).toBe("http://127.0.0.1:3100/api/health");
  });
});

/** A fake server for the guard: healthy or not per config file content. */
function fakeServer(configPath: string, healthyWhen: (file: Record<string, unknown>) => boolean) {
  let clock = 0;
  let pid = 100;
  const alive = new Set([pid]);
  const events: string[] = [];
  let decide: (() => Promise<void>) | null = null;
  const deps: GuardDeps = {
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      if (decide) {
        const pending = decide;
        decide = null;
        await pending();
      }
    },
    healthy: async () => healthyWhen(JSON.parse(await readFile(configPath, "utf8"))),
    alive: (candidate) => alive.has(candidate),
    kill: (candidate) => {
      events.push(`kill ${candidate}`);
      alive.delete(candidate);
    },
    restartUnit: async (unit) => {
      events.push(`restart ${unit}`);
    },
    respawn: () => {
      pid += 1;
      alive.add(pid);
      events.push(`respawn ${pid}`);
      return pid;
    },
    restoreFile: async (state) => {
      events.push("restore");
      await writeFile(state.configPath, await readFile(state.backupPath, "utf8"));
    },
    log: () => undefined,
  };
  return { deps, events, onNextSleep: (fn: () => Promise<void>) => (decide = fn) };
}

const timings = { startDelayMs: 0, stopTimeoutMs: 10_000, healthTimeoutMs: 10_000, pollMs: 1000 };

describe("the startup safety net", () => {
  let dir: string;
  let configPath: string;
  let journal: ConfigJournal;
  let restarter: StartupRestarter;
  let launched: StartupGuardState[];
  let policyWindow: number;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "microvac-startup-"));
    configPath = path.join(dir, "config.json");
    await writeFile(configPath, `${JSON.stringify(configFile(), null, 2)}\n`, { mode: 0o600 });
    journal = new ConfigJournal(path.join(dir, "journal.json"));
    launched = [];
    policyWindow = 15;
    restarter = new StartupRestarter({
      file: new StartupConfigFile(configPath),
      directory: dir,
      windowMinutes: async () => policyWindow,
      launch: async (state) => {
        launched.push(state);
      },
      environment: () => ({ env: {}, cgroup: null, systemdRunAvailable: false }),
    });
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function service() {
    const access: InstanceSettingsAccess = { get: async () => ({}), update: async () => ({}) };
    return new ConfigService({ instance: access, plugins: () => null, journal: () => journal, startup: () => restarter });
  }

  const user = { actor: { type: "user" as const, id: "admin-1" }, origin: "direct" as const };

  it("writes config.json, keeps a backup, journals the change and starts the guard", async () => {
    const result = await service().set("startup.server.port", 3292, user);
    expect(result.status).toBe("applied");
    expect(result.changes).toMatchObject([{ key: "startup.server.port", before: 3291, after: 3292, scope: "startup" }]);
    const written = JSON.parse(await readFile(configPath, "utf8"));
    expect(written.server.port).toBe(3292);
    expect(written.$meta.updatedAt).not.toBe(now);
    expect((await stat(configPath)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(`${configPath}.microvac-previous`, "utf8")).server.port).toBe(3291);
    expect(launched).toHaveLength(1);
    const state = await readGuardState(restarter.stateFile);
    expect(state).toMatchObject({
      phase: "restarting",
      mode: "respawn",
      windowMinutes: 15,
      keys: ["startup.server.port"],
      changeNumbers: [result.changes[0]!.number],
      healthUrls: { next: "http://127.0.0.1:3292/api/health", previous: "http://127.0.0.1:3291/api/health" },
    });
  });

  it("refuses an invalid file, a secret, and a second change while one is pending", async () => {
    await expect(service().set("startup.server.deploymentMode", "nope", user)).rejects.toMatchObject({ status: 422 });
    await expect(service().set("startup.llm.apiKey", "x", user)).rejects.toMatchObject({ status: 403 });
    await service().set("startup.server.port", 3292, user);
    await expect(service().set("startup.server.port", 3293, user)).rejects.toMatchObject({ status: 409 });
  });

  it("puts the previous file back when the guard cannot start", async () => {
    const failing = new StartupRestarter({
      file: new StartupConfigFile(configPath),
      directory: dir,
      windowMinutes: async () => 15,
      launch: async () => {
        throw new Error("no systemd-run");
      },
      environment: () => ({ env: {}, cgroup: null, systemdRunAvailable: false }),
    });
    const access: InstanceSettingsAccess = { get: async () => ({}), update: async () => ({}) };
    const svc = new ConfigService({ instance: access, plugins: () => null, journal: () => journal, startup: () => failing });
    await expect(svc.set("startup.server.port", 3292, user)).rejects.toMatchObject({ status: 500 });
    expect(JSON.parse(await readFile(configPath, "utf8")).server.port).toBe(3291);
    expect(await journal.list()).toEqual([]);
    expect((await failing.state())?.phase).toBe("failed");
  });

  it("keeps the change when a human answers within the window", async () => {
    await service().set("startup.server.port", 3292, user);
    await writeFile(
      restarter.stateFile,
      JSON.stringify({ ...(await readGuardState(restarter.stateFile))!, serverPid: 100 }),
    );
    const server = fakeServer(configPath, () => true);
    const run = runStartupGuard(restarter.stateFile, server.deps, timings);
    // The first poll of the window sees the decision.
    server.onNextSleep(async () => {
      await restarter.decide("keep", "admin-1");
    });
    expect(await run).toBe("kept");
    expect(JSON.parse(await readFile(configPath, "utf8")).server.port).toBe(3292);
    expect(server.events).toEqual(["kill 100", "respawn 101"]);
  });

  it("restores the previous file when nobody answers, then journals the restore", async () => {
    const first = await service().set("startup.server.port", 3292, user);
    await writeFile(
      restarter.stateFile,
      JSON.stringify({ ...(await readGuardState(restarter.stateFile))!, serverPid: 100 }),
    );
    const server = fakeServer(configPath, () => true);
    expect(await runStartupGuard(restarter.stateFile, server.deps, timings)).toBe("restored");
    expect(JSON.parse(await readFile(configPath, "utf8")).server.port).toBe(3291);
    expect(server.events).toEqual(["kill 100", "respawn 101", "restore", "kill 101", "respawn 102"]);
    expect(await restarter.reconcile(journal)).toBe(true);
    const [undo] = await journal.list();
    expect(undo).toMatchObject({
      key: "startup.server.port",
      before: 3292,
      after: 3291,
      undoOf: first.changes[0]!.number,
      actor: { type: "system", id: "startup-safety-net" },
    });
    await restarter.reconcile(journal);
    expect(await journal.list()).toHaveLength(2);
  });

  it("restores at once when the server does not come back healthy, even with no window", async () => {
    policyWindow = 0;
    await service().set("startup.server.port", 3292, user);
    await writeFile(
      restarter.stateFile,
      JSON.stringify({ ...(await readGuardState(restarter.stateFile))!, serverPid: 100 }),
    );
    const server = fakeServer(configPath, (file) => (file.server as { port: number }).port === 3291);
    expect(await runStartupGuard(restarter.stateFile, server.deps, timings)).toBe("restored");
    expect((await restarter.status()).change?.message).toContain("did not come back healthy");
  });

  it("is done without a window when the server comes back", async () => {
    policyWindow = 0;
    await service().set("startup.server.port", 3292, user);
    await writeFile(
      restarter.stateFile,
      JSON.stringify({ ...(await readGuardState(restarter.stateFile))!, serverPid: 100 }),
    );
    const server = fakeServer(configPath, () => true);
    expect(await runStartupGuard(restarter.stateFile, server.deps, timings)).toBe("done");
    await expect(restarter.decide("keep", "admin-1")).rejects.toMatchObject({ status: 409 });
  });

  it("restarts through systemd in the systemd mode", async () => {
    await service().set("startup.server.port", 3292, user);
    const state = (await readGuardState(restarter.stateFile))!;
    await writeFile(restarter.stateFile, JSON.stringify({ ...state, mode: "systemd", unit: "microvac.service", windowMinutes: 0 }));
    const server = fakeServer(configPath, () => true);
    expect(await runStartupGuard(restarter.stateFile, server.deps, timings)).toBe("done");
    expect(server.events).toEqual(["restart microvac.service"]);
  });
});
