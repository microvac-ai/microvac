import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MICROVAC_CI_SCRIPT_MONITOR_POLICY_ID as CI } from "@paperclipai/shared";

const writes = vi.hoisted(() => ({ fail: false }));

vi.mock("../config/json-file.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config/json-file.js")>();
  return {
    ...actual,
    writePrivateJsonFile: async (filename: string, data: unknown) => {
      if (writes.fail) throw new Error("disk full");
      return actual.writePrivateJsonFile(filename, data);
    },
  };
});

const { GLOBAL_POLICIES_FILENAME, GlobalPolicyStore, isGlobalPolicyEnabled, mountGlobalPolicies } = await import("./store.js");

const admin = { type: "user" as const, id: "admin-1" };
const other = { type: "user" as const, id: "admin-2" };

describe("GlobalPolicyStore", () => {
  let directory: string;
  let filename: string;
  let clock: number;
  const now = () => new Date(Date.UTC(2026, 11, 13, 1, 0, clock++));

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "global-policies-"));
    filename = path.join(directory, GLOBAL_POLICIES_FILENAME);
    clock = 0;
    writes.fail = false;
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("keeps the CI policy on by default, enforced by the server, with no file written", async () => {
    const store = new GlobalPolicyStore(filename, now);
    expect(store.isEnabled(CI)).toBe(true);
    expect(store.list()).toEqual({
      revision: 0,
      policies: [
        expect.objectContaining({ id: CI, enabled: true, defaultEnabled: true, enforcement: "server", changedAt: null, changedBy: null }),
      ],
    });
    expect(store.list().policies[0]!.instructions).toMatch(/monitor-pr/);
    expect(store.changes()).toEqual([]);
    await expect(stat(filename)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("persists a switch and journals it with its actor and date in the same file", async () => {
    const store = new GlobalPolicyStore(filename, now);
    const result = await store.switch(CI, { enabled: false, actor: admin });
    expect(result).toMatchObject({ changed: true, revision: 1, policy: { enabled: false, changedAt: "2026-12-13T01:00:00.000Z", changedBy: admin } });
    expect(result.change).toEqual({
      number: 1,
      policyId: CI,
      enabled: false,
      previousEnabled: true,
      revision: 1,
      actor: admin,
      at: "2026-12-13T01:00:00.000Z",
    });
    expect(store.isEnabled(CI)).toBe(false);

    const reloaded = new GlobalPolicyStore(filename, now);
    expect(reloaded.isEnabled(CI)).toBe(false);
    expect(reloaded.list().revision).toBe(1);
    expect(reloaded.changes()).toEqual([result.change]);
    const file = JSON.parse(await readFile(filename, "utf8"));
    expect(file.policies[CI].enabled).toBe(false);
    expect(file.changes).toHaveLength(1);
    expect((await stat(filename)).mode & 0o777).toBe(0o600);
  });

  it("journals nothing when the policy already has the requested state", async () => {
    const store = new GlobalPolicyStore(filename, now);
    const result = await store.switch(CI, { enabled: true, actor: admin });
    expect(result).toMatchObject({ changed: false, revision: 0, change: null, policy: { enabled: true } });
    expect(store.changes()).toEqual([]);
    await expect(stat(filename)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a switch decided on a stale revision with 409", async () => {
    const store = new GlobalPolicyStore(filename, now);
    await store.switch(CI, { enabled: false, expectedRevision: 0, actor: admin });
    await expect(store.switch(CI, { enabled: true, expectedRevision: 0, actor: other })).rejects.toMatchObject({
      status: 409,
      details: { code: "global_policies_revision_mismatch", revision: 1 },
    });
    expect(store.isEnabled(CI)).toBe(false);
    expect(store.changes()).toHaveLength(1);
  });

  it("serializes concurrent switches: one journal entry each, in order, and the file agrees", async () => {
    const store = new GlobalPolicyStore(filename, now);
    const results = await Promise.all([
      store.switch(CI, { enabled: false, actor: admin }),
      store.switch(CI, { enabled: true, actor: other }),
      store.switch(CI, { enabled: false, actor: admin }),
      store.switch(CI, { enabled: true, actor: other }),
    ]);
    expect(results.map((result) => result.revision)).toEqual([1, 2, 3, 4]);
    const changes = store.changes();
    expect(changes.map((change) => [change.number, change.enabled, change.previousEnabled, change.actor.id])).toEqual([
      [4, true, false, "admin-2"],
      [3, false, true, "admin-1"],
      [2, true, false, "admin-2"],
      [1, false, true, "admin-1"],
    ]);
    const reloaded = new GlobalPolicyStore(filename, now);
    expect(reloaded.isEnabled(CI)).toBe(true);
    expect(reloaded.changes()).toEqual(changes);
  });

  it("lets exactly one of two concurrent switches on the same revision through", async () => {
    const store = new GlobalPolicyStore(filename, now);
    const results = await Promise.allSettled([
      store.switch(CI, { enabled: false, expectedRevision: 0, actor: admin }),
      store.switch(CI, { enabled: false, expectedRevision: 0, actor: other }),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    expect(store.changes()).toHaveLength(1);
  });

  it("changes neither state nor journal when the write fails", async () => {
    const store = new GlobalPolicyStore(filename, now);
    await store.switch(CI, { enabled: false, actor: admin });
    writes.fail = true;
    await expect(store.switch(CI, { enabled: true, actor: other })).rejects.toThrow("disk full");
    expect(store.isEnabled(CI)).toBe(false);
    expect(store.list().revision).toBe(1);
    expect(store.changes()).toHaveLength(1);
    writes.fail = false;
    const next = await store.switch(CI, { enabled: true, actor: other });
    expect(next.change).toMatchObject({ number: 2, revision: 2 });
  });

  it("keeps the defaults and refuses switches over an unreadable file", async () => {
    await writeFile(filename, "{not json", { mode: 0o600 });
    const store = new GlobalPolicyStore(filename, now);
    expect(store.isEnabled(CI)).toBe(true);
    await expect(store.switch(CI, { enabled: false, actor: admin })).rejects.toMatchObject({
      status: 409,
      details: { code: "global_policies_unreadable" },
    });
    expect(await readFile(filename, "utf8")).toBe("{not json");
  });

  it("answers 404 for an unknown policy", async () => {
    const store = new GlobalPolicyStore(filename, now);
    await expect(store.switch("nope", { enabled: false, actor: admin })).rejects.toMatchObject({ status: 404 });
  });

  it("pages the journal newest first", async () => {
    const store = new GlobalPolicyStore(filename, now);
    for (const enabled of [false, true, false]) await store.switch(CI, { enabled, actor: admin });
    expect(store.changes({ limit: 2 }).map((change) => change.number)).toEqual([3, 2]);
    expect(store.changes({ before: 2 }).map((change) => change.number)).toEqual([1]);
  });

  it("is the state guards read once mounted, and the default otherwise", async () => {
    expect(isGlobalPolicyEnabled(CI)).toBe(true);
    const store = new GlobalPolicyStore(filename, now);
    const unmount = mountGlobalPolicies(store);
    try {
      await store.switch(CI, { enabled: false, actor: admin });
      expect(isGlobalPolicyEnabled(CI)).toBe(false);
    } finally {
      unmount();
    }
    expect(isGlobalPolicyEnabled(CI)).toBe(true);
  });
});
