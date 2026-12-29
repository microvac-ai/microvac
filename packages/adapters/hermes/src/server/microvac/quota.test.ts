import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: spawnMock,
}));

import {
  collectMicrovacQuota,
  createMicrovacQuotaLogFilter,
  hermesQuotaProfileForAgent,
  parseHermesQuotaSnapshot,
  readHermesQuotaSnapshot,
  readHermesQuotaSnapshotResult,
  readHermesQuotaIdentities,
  stripMicrovacQuotaLines,
} from "./quota.js";

// ADR 0041: the contract snapshot printed by `hermes microvac quota --json`
// and by the microvac-guard run hook.

const SNAPSHOT = {
  version: 1,
  fetchedAt: "2026-12-21T10:00:00Z",
  accounts: [
    {
      provider: "openai-codex",
      identity: "acct_123",
      plan: "plus",
      error: null,
      windows: [
        { key: "5h", label: "Session", windowSec: 18000, usedPercent: 42.5, resetsAt: "2026-12-21T13:00:00Z" },
        { key: "7d", label: "Weekly", windowSec: 604800, usedPercent: 61, resetsAt: "2026-12-25T00:00:00Z" },
      ],
    },
  ],
};

describe("parseHermesQuotaSnapshot", () => {
  test("accepts the contract example", () => {
    expect(parseHermesQuotaSnapshot(SNAPSHOT)).toEqual(SNAPSHOT);
  });

  test("preserves per-account measurement times and drops malformed ones", () => {
    const fetchedAt = "2026-12-21T09:59:00Z";
    const parsed = parseHermesQuotaSnapshot({ ...SNAPSHOT, accounts: [
      { ...SNAPSHOT.accounts[0], fetchedAt },
      { ...SNAPSHOT.accounts[0], fetchedAt: "invalid" },
    ] });
    expect(parsed?.accounts).toEqual([{ ...SNAPSHOT.accounts[0], fetchedAt }]);
  });

  test("rejects an envelope that is not the contract", () => {
    for (const value of [null, [], "x", { ...SNAPSHOT, version: 2 }, { ...SNAPSHOT, fetchedAt: "soon" }, { ...SNAPSHOT, accounts: {} }]) {
      expect(parseHermesQuotaSnapshot(value)).toBeNull();
    }
  });

  test("an account in error keeps no window; unknown length and reset are null", () => {
    const parsed = parseHermesQuotaSnapshot({
      ...SNAPSHOT,
      accounts: [
        { provider: "anthropic", identity: null, plan: null, error: "HTTPStatusError: HTTP 401 Unauthorized", windows: SNAPSHOT.accounts[0].windows },
        { provider: "openrouter", identity: "fp:1", plan: null, error: null, windows: [{ key: "api key quota", label: "API key quota", windowSec: null, usedPercent: 3, resetsAt: null }] },
      ],
    });
    expect(parsed?.accounts).toEqual([
      { provider: "anthropic", identity: null, plan: null, error: "HTTPStatusError: HTTP 401 Unauthorized", windows: [] },
      { provider: "openrouter", identity: "fp:1", plan: null, error: null, windows: [{ key: "api key quota", label: "API key quota", windowSec: null, usedPercent: 3, resetsAt: null }] },
    ]);
  });

  test("drops malformed accounts and windows", () => {
    const parsed = parseHermesQuotaSnapshot({
      ...SNAPSHOT,
      accounts: [
        { provider: "", identity: null, plan: null, error: null, windows: [] },
        { provider: "x", identity: 3, plan: null, error: null, windows: [] },
        { provider: "y", identity: null, plan: null, error: null, windows: [
          { key: "5h", label: "Session", windowSec: 18000, usedPercent: "42", resetsAt: null },
          { key: "5h", label: "Session", windowSec: -1, usedPercent: 1, resetsAt: null },
          { key: "5h", label: "Session", windowSec: 18000, usedPercent: 1, resetsAt: "later" },
          { key: "7d", label: "Weekly", windowSec: 604800, usedPercent: 7, resetsAt: null },
        ] },
      ],
    });
    expect(parsed?.accounts).toEqual([
      { provider: "y", identity: null, plan: null, error: null, windows: [{ key: "7d", label: "Weekly", windowSec: 604800, usedPercent: 7, resetsAt: null }] },
    ]);
  });
});

describe("run readings", () => {
  const line = (phase: string, used: number) =>
    `MICROVAC_QUOTA ${JSON.stringify({ phase, snapshot: { ...SNAPSHOT, accounts: [{ ...SNAPSHOT.accounts[0], windows: [{ ...SNAPSHOT.accounts[0].windows[0], usedPercent: used }] }] } })}`;

  test("keeps the first start and the last end", () => {
    const quota = collectMicrovacQuota([line("start", 1), line("start", 2), "noise", line("end", 3), `${line("end", 4)}\r`, "MICROVAC_QUOTA {"]);
    expect(quota.start?.accounts[0].windows[0].usedPercent).toBe(1);
    expect(quota.end?.accounts[0].windows[0].usedPercent).toBe(4);
  });

  test("ignores unknown phases and invalid snapshots", () => {
    expect(collectMicrovacQuota(['MICROVAC_QUOTA {"phase":"middle","snapshot":{}}', `MICROVAC_QUOTA ${JSON.stringify({ phase: "start", snapshot: { version: 1 } })}`])).toEqual({});
  });

  test("stripMicrovacQuotaLines keeps every other line", () => {
    expect(stripMicrovacQuotaLines(`a\n${line("start", 1)}\nb\n`)).toBe("a\nb\n");
  });

  test("the log filter removes quota lines split across chunks and remembers them", () => {
    const filter = createMicrovacQuotaLogFilter();
    const full = line("end", 9);
    let shown = "";
    shown += filter.push("before\nMICRO");
    shown += filter.push(`${full.slice(5, 40)}`);
    shown += filter.push(`${full.slice(40)}\nafter`);
    shown += filter.push("\nMICROSOFT is not a reading\n");
    shown += filter.push("MICROVAC_QUOTA tail-without-newline");
    shown += filter.flush();
    expect(shown).toBe("before\nafter\nMICROSOFT is not a reading\n");
    expect(filter.lines()).toEqual([full, "MICROVAC_QUOTA tail-without-newline"]);
  });

  test("the log filter passes ordinary chunks through untouched", () => {
    const filter = createMicrovacQuotaLogFilter();
    expect(filter.push("plain stderr line\n")).toBe("plain stderr line\n");
    expect(filter.push("partial")).toBe("partial");
    expect(filter.flush()).toBe("");
  });
});

describe("hermesQuotaProfileForAgent", () => {
  const original = process.env.HERMES_HOME;
  afterEach(() => {
    if (original === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = original;
  });

  test("uses the run's HERMES_HOME and the Hermes command the adapter runs", () => {
    expect(hermesQuotaProfileForAgent({
      hermesCommand: "/opt/hermes/bin/hermes",
      env: { HERMES_HOME: { type: "plain", value: "/srv/hermes/profiles/takumi" } },
    })).toEqual({ hermesHome: "/srv/hermes/profiles/takumi", hermesCommand: "/opt/hermes/bin/hermes" });
    expect(hermesQuotaProfileForAgent({ command: "hermes-wrapper", env: { HERMES_HOME: "/p" } }))
      .toEqual({ hermesHome: "/p", hermesCommand: "hermes-wrapper" });
  });

  test("falls back to the install root and the hermes binary", () => {
    process.env.HERMES_HOME = "/srv/hermes";
    expect(hermesQuotaProfileForAgent({})).toEqual({ hermesHome: "/srv/hermes", hermesCommand: "hermes" });
  });

  test("returns null for a config that is not an object", () => {
    expect(hermesQuotaProfileForAgent(null as unknown as Record<string, unknown>)).toBeNull();
  });
});

type FakeChild = EventEmitter & { stdout: PassThrough; kill: ReturnType<typeof vi.fn> };

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new PassThrough();
  child.kill = vi.fn(() => {
    queueMicrotask(() => child.emit("close", null));
    return true;
  });
  return child;
}

describe("readHermesQuotaSnapshot", () => {
  beforeEach(() => {
    spawnMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function respond(stdout: string, code: number | null) {
    const child = fakeChild();
    spawnMock.mockImplementation(() => {
      queueMicrotask(() => {
        child.stdout.end(stdout);
        child.stdout.on("end", () => child.emit("close", code));
        child.stdout.resume();
      });
      return child;
    });
    return child;
  }

  test("spawns `<hermes> microvac quota --json` on the profile and parses the snapshot", async () => {
    respond(`${JSON.stringify(SNAPSHOT)}\n`, 0);
    const snapshot = await readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "/bin/hermes", env: { EXTRA: "1" } });
    expect(snapshot).toEqual(SNAPSHOT);
    const [command, args, options] = spawnMock.mock.calls[0];
    expect(command).toBe("/bin/hermes");
    expect(args).toEqual(["microvac", "quota", "--json"]);
    expect(options.env.HERMES_HOME).toBe("/p");
    expect(options.env.EXTRA).toBe("1");
    expect(options.shell).toBe(false);
  });

  test("classifies a failed quota command without exposing its output", async () => {
    respond("sensitive-output", 2);
    expect(await readHermesQuotaSnapshotResult({ hermesHome: "/p", hermesCommand: "hermes" }))
      .toEqual({ ok: false, reason: "command_failed" });
    respond("sensitive-output", 0);
    expect(await readHermesQuotaSnapshotResult({ hermesHome: "/p", hermesCommand: "hermes" }))
      .toEqual({ ok: false, reason: "invalid_output" });
    spawnMock.mockImplementation(() => { throw new Error("sensitive-error"); });
    expect(await readHermesQuotaSnapshotResult({ hermesHome: "/p", hermesCommand: "hermes" }))
      .toEqual({ ok: false, reason: "spawn_failed" });
    vi.useFakeTimers();
    const child = fakeChild();
    spawnMock.mockImplementation(() => child);
    const pending = readHermesQuotaSnapshotResult({ hermesHome: "/p", hermesCommand: "hermes", timeoutMs: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, reason: "timeout" });
  });

  test("returns null on a non-zero exit, unparsable output or a non-contract snapshot", async () => {
    respond(JSON.stringify(SNAPSHOT), 3);
    expect(await readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
    respond("usage: hermes ...", 0);
    expect(await readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
    respond(JSON.stringify({ version: 2 }), 0);
    expect(await readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
  });

  test("reads a strict current identity inventory and rejects malformed output", async () => {
    const inventory = { version: 1, accounts: [{ provider: "anthropic", identity: "fp:one" }] };
    respond(JSON.stringify(inventory), 0);
    expect(await readHermesQuotaIdentities({ hermesHome: "/p", hermesCommand: "hermes" })).toEqual(inventory.accounts);
    expect(spawnMock.mock.calls[0][1]).toEqual(["microvac", "quota", "--json", "--identities"]);
    for (const invalid of [
      { version: 2, accounts: inventory.accounts },
      { version: 1, accounts: [{ provider: "anthropic", identity: null }] },
      { version: 1, accounts: [{ provider: "", identity: "fp:one" }] },
      { version: 1, accounts: [] },
    ]) {
      respond(JSON.stringify(invalid), 0);
      expect(await readHermesQuotaIdentities({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
    }
    respond(JSON.stringify(inventory), 1);
    expect(await readHermesQuotaIdentities({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
  });

  test("returns null when the command cannot start", async () => {
    const child = fakeChild();
    spawnMock.mockImplementation(() => {
      queueMicrotask(() => child.emit("error", Object.assign(new Error("spawn hermes ENOENT"), { code: "ENOENT" })));
      return child;
    });
    expect(await readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
    spawnMock.mockImplementation(() => {
      throw new Error("bad command");
    });
    expect(await readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "hermes" })).toBeNull();
  });

  test("kills the command and returns null after the timeout (30 s by default)", async () => {
    vi.useFakeTimers();
    const child = fakeChild();
    spawnMock.mockImplementation(() => child);
    const pending = readHermesQuotaSnapshot({ hermesHome: "/p", hermesCommand: "hermes" });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeNull();
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });
});
