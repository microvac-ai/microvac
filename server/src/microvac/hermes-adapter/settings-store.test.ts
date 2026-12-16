import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HermesAdapterSettingsStore } from "./settings-store.js";

describe("HermesAdapterSettingsStore", () => {
  let dir: string;
  let filename: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "hermes-adapter-store-"));
    filename = path.join(dir, "hermes-adapter.json");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("defaults to enabled when no file exists yet", () => {
    const store = new HermesAdapterSettingsStore(filename);
    expect(store.isEnabled()).toBe(true);
    expect(store.changedAt()).toBeNull();
    expect(store.changedBy()).toBeNull();
  });

  it("persists a change and is a no-op when already in that state", async () => {
    const store = new HermesAdapterSettingsStore(filename);
    const actor = { type: "user", id: "u1" };
    const first = await store.setEnabled(false, actor);
    expect(first.changed).toBe(true);
    expect(store.isEnabled()).toBe(false);
    expect(store.changedBy()).toEqual(actor);
    expect(store.changedAt()).not.toBeNull();

    const second = await store.setEnabled(false, { type: "user", id: "u2" });
    expect(second.changed).toBe(false);
    // The no-op does not overwrite who last actually changed it.
    expect(store.changedBy()).toEqual(actor);
  });

  it("reloads the persisted state from a fresh instance (data survives a restart)", async () => {
    const store = new HermesAdapterSettingsStore(filename);
    await store.setEnabled(false, { type: "user", id: "u1" });

    const reloaded = new HermesAdapterSettingsStore(filename);
    expect(reloaded.isEnabled()).toBe(false);
    expect(reloaded.changedBy()).toEqual({ type: "user", id: "u1" });
  });

  it("falls back to enabled on an unreadable or corrupt file instead of throwing", () => {
    rmSync(filename, { force: true });
    writeFileSync(filename, "not json");
    const store = new HermesAdapterSettingsStore(filename);
    expect(store.isEnabled()).toBe(true);
  });
});
