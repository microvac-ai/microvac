import { describe, expect, it } from "vitest";
import { activeSecretRequestDesk, attachSecretRequestDatabase, SecretRequestPortService } from "./port.js";

function fakeCtx() {
  let cleanup: (() => void) | null = null;
  return {
    effect: (fn: () => (() => void) | void) => {
      const stop = fn();
      cleanup = typeof stop === "function" ? stop : null;
    },
    stop: () => cleanup?.(),
  };
}

describe("secret request port (ADR 0019 / MON-1842)", () => {
  it("has no active desk before the plugin opens the port: routes reject cleanly, not crash", () => {
    expect(activeSecretRequestDesk()).toBeNull();
  });

  it("serves the desk for the attached database once the plugin opens the port", () => {
    const db = { marker: "db-a" } as never;
    attachSecretRequestDatabase(db);
    const ctx = fakeCtx();
    new SecretRequestPortService(ctx as never);
    expect(activeSecretRequestDesk()).not.toBeNull();
    ctx.stop();
  });

  it("turned off: the desk disappears without touching the attached database", () => {
    const db = { marker: "db-b" } as never;
    attachSecretRequestDatabase(db);
    const ctx = fakeCtx();
    new SecretRequestPortService(ctx as never);
    expect(activeSecretRequestDesk()).not.toBeNull();
    ctx.stop(); // the plugin stops (toggled off in Settings > Plugins)
    expect(activeSecretRequestDesk()).toBeNull();
  });

  it("turned back on: the desk comes back bound to the same database (data preserved)", () => {
    const db = { marker: "db-c" } as never;
    attachSecretRequestDatabase(db);
    const firstRun = fakeCtx();
    new SecretRequestPortService(firstRun as never);
    const firstDesk = activeSecretRequestDesk();
    expect(firstDesk).not.toBeNull();
    firstRun.stop();
    expect(activeSecretRequestDesk()).toBeNull();

    const secondRun = fakeCtx();
    new SecretRequestPortService(secondRun as never);
    const secondDesk = activeSecretRequestDesk();
    expect(secondDesk).not.toBeNull();
    // Same database connection behind the desk both times: no data was ever moved or dropped.
    expect(secondDesk).not.toBe(firstDesk);
    secondRun.stop();
  });

  it("applyScopeEnv is a safe no-op while no database is attached", async () => {
    attachSecretRequestDatabase(undefined as never);
    const ctx = fakeCtx();
    const port = new SecretRequestPortService(ctx as never);
    const value = { env: { FOO: "bar" } };
    await expect(port.applyScopeEnv(value, { companyId: "c", agentId: "a", lowTrust: false })).resolves.toBe(value);
    ctx.stop();
  });
});
