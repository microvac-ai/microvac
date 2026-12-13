import { logger } from "../../middleware/logger.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  agentProviderQuotaKey,
  createProviderQuotaGate,
  createProviderQuotaSnapshotStore,
  DEFAULT_PROVIDER_QUOTA_METRIC,
  parsePrometheusProviderQuota,
  startProviderQuotaPolling,
} from "./provider-quota-prometheus.js";
import type { SecondaryRunQuotaAgent } from "./secondary-run-admission.js";
import {
  recordCessionCoordinatorTick,
  resetCessionCoordinatorTickForTests,
  withActivationLock,
} from "./secondary-run-activation-lock.js";

// MON-1601: the quota gate production wires in reads only an already
// out-of-transaction, Prometheus-refreshed snapshot; absent configuration
// is fail-closed (no polling, no gate installed).

const now = new Date("2026-12-12T10:00:00Z");

describe("parsePrometheusProviderQuota", () => {
  it("reads provider/account/window series from standard exposition text", () => {
    const text = [
      "# HELP microvac_provider_quota_used_percent provider quota usage",
      "# TYPE microvac_provider_quota_used_percent gauge",
      'microvac_provider_quota_used_percent{provider="codex",account="default",window="5h"} 42.5',
      'microvac_provider_quota_used_percent{provider="codex",account="default",window="7d"} 12',
      'microvac_provider_quota_used_percent{provider="claude",account="team-a"} 5',
      "",
    ].join("\n");
    const byKey = parsePrometheusProviderQuota(text);
    expect(byKey.get(JSON.stringify(["codex", "default"]))).toEqual([{ usedPercent: 42.5 }, { usedPercent: 12 }]);
    expect(byKey.get(JSON.stringify(["claude", "team-a"]))).toEqual([{ usedPercent: 5 }]);
  });

  it("defaults the account label to \"default\" when absent", () => {
    const byKey = parsePrometheusProviderQuota('microvac_provider_quota_used_percent{provider="codex"} 1');
    expect(byKey.get(JSON.stringify(["codex", "default"]))).toEqual([{ usedPercent: 1 }]);
  });

  it("ignores unknown metrics and preserves an invalid reading as an unknown quota", () => {
    const text = [
      'microvac_provider_quota_used_percent{account="default"} 1',
      'microvac_provider_quota_used_percent{provider="codex"} not-a-number',
      'some_other_metric{provider="codex"} 50',
    ].join("\n");
    expect(parsePrometheusProviderQuota(text).get(JSON.stringify(["codex", "default"]))).toEqual([{ usedPercent: NaN }]);
  });

  it("rejects a response containing an unreadable quota series instead of admitting partial windows", () => {
    const text = [
      'microvac_provider_quota_used_percent{provider="codex",account="default",window="5h"} 10',
      'microvac_provider_quota_used_percent{provider="codex",account="default",window="7d"} 80 invalid extra',
    ].join("\n");
    expect(() => parsePrometheusProviderQuota(text)).toThrow();
  });

  it("matches the configured metric name literally, not as a regular expression", () => {
    const text = 'my_metric{provider="codex"} 7';
    expect(parsePrometheusProviderQuota(text, "my.metric").size).toBe(0);
    expect(parsePrometheusProviderQuota(text, "[").size).toBe(0);
  });

  it("honors a configured metric name", () => {
    const byKey = parsePrometheusProviderQuota('my_metric{provider="codex"} 7', "my_metric");
    expect(byKey.get(JSON.stringify(["codex", "default"]))).toEqual([{ usedPercent: 7 }]);
    expect(parsePrometheusProviderQuota('my_metric{provider="codex"} 7', DEFAULT_PROVIDER_QUOTA_METRIC).size).toBe(0);
  });

  it("drops an account missing an expected window instead of admitting on partial windows", () => {
    const text = [
      'microvac_provider_quota_used_percent{provider="codex",account="default",window="5h"} 10',
      'microvac_provider_quota_used_percent{provider="claude",account="default",window="5h"} 10',
      'microvac_provider_quota_used_percent{provider="claude",account="default",window="7d"} 20',
    ].join("\n");
    const byKey = parsePrometheusProviderQuota(text, DEFAULT_PROVIDER_QUOTA_METRIC, ["5h", "7d"]);
    expect(byKey.get(JSON.stringify(["codex", "default"]))).toEqual([]);
    expect(byKey.get(JSON.stringify(["claude", "default"]))).toEqual([{ usedPercent: 10 }, { usedPercent: 20 }]);
  });

  it("does not require expected windows when none are configured", () => {
    const byKey = parsePrometheusProviderQuota('microvac_provider_quota_used_percent{provider="codex",account="default",window="5h"} 10');
    expect(byKey.get(JSON.stringify(["codex", "default"]))).toEqual([{ usedPercent: 10 }]);
  });
});

describe("agentProviderQuotaKey", () => {
  const base: SecondaryRunQuotaAgent = { id: "a", companyId: "c", adapterType: "codex_local", adapterConfig: {} };

  it("derives the provider from adapterType, stripping a _local suffix", () => {
    expect(agentProviderQuotaKey(base)).toEqual({ provider: "codex", account: "default" });
  });

  it("prefers an explicit adapterConfig.provider over the adapterType", () => {
    expect(agentProviderQuotaKey({ ...base, adapterConfig: { provider: "openai" } }))
      .toEqual({ provider: "openai", account: "default" });
  });

  it("prefers adapterConfig.account, then accountId, over the default", () => {
    expect(agentProviderQuotaKey({ ...base, adapterConfig: { account: "team-a" } })?.account).toBe("team-a");
    expect(agentProviderQuotaKey({ ...base, adapterConfig: { accountId: "team-b" } })?.account).toBe("team-b");
  });
});

describe("createProviderQuotaGate", () => {
  const agent: SecondaryRunQuotaAgent = { id: "a", companyId: "c", adapterType: "codex_local", adapterConfig: {} };

  it("fails closed when the store has no snapshot for the agent's provider/account", () => {
    const store = createProviderQuotaSnapshotStore();
    expect(createProviderQuotaGate(store)(agent, now)).toEqual({ admissible: false, reason: "quota_unknown" });
  });

  it("does not admit an agent using a different provider/account with a colliding separator", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "a", account: "b::c" }, { fetchedAt: now, windows: [{ usedPercent: 10 }] });
    const other = { ...agent, adapterConfig: { provider: "a::b", account: "c" } };
    expect(createProviderQuotaGate(store)(other, now)).toEqual({ admissible: false, reason: "quota_unknown" });
  });

  it("admits once a fresh, under-threshold snapshot is cached for the key", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "codex", account: "default" }, { fetchedAt: now, windows: [{ usedPercent: 10 }] });
    expect(createProviderQuotaGate(store)(agent, now)).toEqual({ admissible: true });
  });

  it("refuses once the cached snapshot is at or over the threshold", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "codex", account: "default" }, { fetchedAt: now, windows: [{ usedPercent: 70 }] });
    expect(createProviderQuotaGate(store)(agent, now)).toEqual({ admissible: false, reason: "quota_at_or_over_threshold" });
  });

  it("refuses once the cached snapshot has gone stale", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "codex", account: "default" }, { fetchedAt: new Date(now.getTime() - 10 * 60_000), windows: [{ usedPercent: 10 }] });
    expect(createProviderQuotaGate(store)(agent, now)).toEqual({ admissible: false, reason: "quota_stale" });
  });
});

describe("startProviderQuotaPolling", () => {
  it("stays off (returns null, never fetches) when the exporter URL is unset", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const store = createProviderQuotaSnapshotStore();
      expect(startProviderQuotaPolling(store, {})).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("polls immediately and fills the store when the exporter URL is configured", async () => {
    const fetchSpy = vi.fn(async () => new Response('microvac_provider_quota_used_percent{provider="codex",account="default"} 11'));
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const store = createProviderQuotaSnapshotStore();
      const handle = startProviderQuotaPolling(store, { MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics" });
      expect(handle).not.toBeNull();
      await vi.waitFor(() => expect(store.get({ provider: "codex", account: "default" })).not.toBeNull());
      expect(store.get({ provider: "codex", account: "default" })?.windows).toEqual([{ usedPercent: 11 }]);
      handle!.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses an account omitted by a successful subsequent exporter response", async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(new Response('microvac_provider_quota_used_percent{provider="codex",account="default"} 11'))
      .mockImplementation(async () => new Response("# no quota series"));
    vi.stubGlobal("fetch", fetchSpy);
    const store = createProviderQuotaSnapshotStore();
    const handle = startProviderQuotaPolling(store, {
      MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics",
      MICROVAC_PROVIDER_QUOTA_POLL_MS: "100",
    });
    try {
      const key = { provider: "codex", account: "default" };
      await vi.waitFor(() => expect(store.get(key)).not.toBeNull(), { interval: 10 });
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2), { interval: 10 });
      await vi.waitFor(() => expect(store.get(key)).toBeNull(), { interval: 10 });
    } finally {
      handle?.stop();
      vi.unstubAllGlobals();
    }
  });

  it("invalidates previous snapshots when a successful response has an unreadable quota series", async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(new Response('microvac_provider_quota_used_percent{provider="codex"} 11'))
      .mockImplementation(async () => new Response('microvac_provider_quota_used_percent{provider="codex"} 80 invalid extra'));
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetchSpy);
    const store = createProviderQuotaSnapshotStore();
    const handle = startProviderQuotaPolling(store, {
      MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics",
      MICROVAC_PROVIDER_QUOTA_POLL_MS: "100",
    });
    try {
      const key = { provider: "codex", account: "default" };
      await vi.waitFor(() => expect(store.get(key)).not.toBeNull(), { interval: 10 });
      await vi.waitFor(() => expect(error).toHaveBeenCalled(), { interval: 10 });
      expect(store.get(key)).toBeNull();
    } finally {
      handle?.stop();
      vi.unstubAllGlobals();
      error.mockRestore();
    }
  });

  it("keeps distinct provider/account pairs distinct through polling", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response([
      'microvac_provider_quota_used_percent{provider="a",account="b::c"} 10',
      'microvac_provider_quota_used_percent{provider="a::b",account="c"} 80',
    ].join("\n"))));
    const store = createProviderQuotaSnapshotStore();
    const handle = startProviderQuotaPolling(store, { MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics" });
    try {
      await vi.waitFor(() => expect(store.get({ provider: "a::b", account: "c" })).not.toBeNull());
      expect(store.get({ provider: "a", account: "b::c" })?.windows).toEqual([{ usedPercent: 10 }]);
      expect(store.get({ provider: "a::b", account: "c" })?.windows).toEqual([{ usedPercent: 80 }]);
    } finally {
      handle?.stop();
      vi.unstubAllGlobals();
    }
  });

  it("does not start another poll while the previous exporter request is pending", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchSpy);
    const handle = startProviderQuotaPolling(createProviderQuotaSnapshotStore(), {
      MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics",
      MICROVAC_PROVIDER_QUOTA_POLL_MS: "5",
    });
    try {
      await vi.advanceTimersByTimeAsync(20);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      handle?.stop();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("does not log exporter credentials or network error details", async () => {
    const secret = "test-secret-not-a-real-credential";
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error(`request failed: ${secret}`); }));
    const handle = startProviderQuotaPolling(createProviderQuotaSnapshotStore(), {
      MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: `http://exporter.invalid/metrics?token=${secret}`,
    });
    try {
      await vi.waitFor(() => expect(error).toHaveBeenCalled());
      expect(error).toHaveBeenCalledWith("provider quota exporter poll failed");
    } finally {
      handle?.stop();
      vi.unstubAllGlobals();
      error.mockRestore();
    }
  });

  it("rejects an oversized exporter response without caching its valid prefix", async () => {
    const text = 'microvac_provider_quota_used_percent{provider="codex",account="default"} 11\n' + "#".repeat(1_048_576);
    const response = new Response(text);
    const error = vi.spyOn(logger, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => response));
    const store = createProviderQuotaSnapshotStore();
    const handle = startProviderQuotaPolling(store, { MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics" });
    try {
      await vi.waitFor(() => expect(error).toHaveBeenCalled());
      expect(store.get({ provider: "codex", account: "default" })).toBeNull();
    } finally {
      error.mockRestore();
      handle?.stop();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the previous snapshot (fails closed via staleness) when a poll errors", async () => {
    let call = 0;
    const fetchSpy = vi.fn(async () => {
      call += 1;
      if (call === 1) return new Response('microvac_provider_quota_used_percent{provider="codex",account="default"} 11');
      throw new Error("network down");
    });
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const store = createProviderQuotaSnapshotStore();
      const handle = startProviderQuotaPolling(store, {
        MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://exporter.invalid/metrics",
        MICROVAC_PROVIDER_QUOTA_POLL_MS: "5",
      });
      await vi.waitFor(() => expect(store.get({ provider: "codex", account: "default" })).not.toBeNull());
      const before = store.get({ provider: "codex", account: "default" });
      await vi.waitFor(() => expect(call).toBeGreaterThanOrEqual(2));
      expect(store.get({ provider: "codex", account: "default" })).toEqual(before);
      handle!.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("real admission end to end (gate + activation lock composed)", () => {
  const agent: SecondaryRunQuotaAgent = { id: "a", companyId: "c", adapterType: "codex_local", adapterConfig: {} };

  afterEach(() => {
    resetCessionCoordinatorTickForTests();
    delete process.env.PAPERCLIP_RUN_SLOTS;
    delete process.env.MICROVAC_MAX_CONCURRENT_RUNS;
  });

  it("admits a secondary run once the quota snapshot, cession coordinator, and wrapper relay are all proven", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "codex", account: "default" }, { fetchedAt: now, windows: [{ usedPercent: 10 }] });
    recordCessionCoordinatorTick(now);
    process.env.PAPERCLIP_RUN_SLOTS = "4";
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "4";
    const gate = withActivationLock(createProviderQuotaGate(store));
    expect(gate(agent, now)).toEqual({ admissible: true });
  });

  it("still refuses once the lock is open if the quota is over threshold (admission is not merely the lock)", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "codex", account: "default" }, { fetchedAt: now, windows: [{ usedPercent: 90 }] });
    recordCessionCoordinatorTick(now);
    process.env.PAPERCLIP_RUN_SLOTS = "4";
    process.env.MICROVAC_MAX_CONCURRENT_RUNS = "4";
    const gate = withActivationLock(createProviderQuotaGate(store));
    expect(gate(agent, now)).toEqual({ admissible: false, reason: "quota_at_or_over_threshold" });
  });

  it("refuses when the lock prerequisites are unproven even with a perfect quota snapshot", () => {
    const store = createProviderQuotaSnapshotStore();
    store.set({ provider: "codex", account: "default" }, { fetchedAt: now, windows: [{ usedPercent: 10 }] });
    const gate = withActivationLock(createProviderQuotaGate(store));
    expect(gate(agent, now)).toEqual({ admissible: false, reason: "quota_activation_locked" });
  });
});

// MON-1575: the instance runs no exporter speaking the default metric. It
// points the gate at the Hermes quota exporter, whose exposition is pinned
// here as served on 2026-12-13 (other series trimmed to one per metric).
describe("Hermes quota exporter wiring (MON-1575)", () => {
  const hermesEnv = {
    MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL: "http://127.0.0.1:9830/metrics",
    MICROVAC_PROVIDER_QUOTA_METRIC: "hermes_quota_used_percent",
  };
  const exposition = (claudeWeekUsed: number) => [
    "# HELP hermes_quota_used_percent Percentage of the quota window used.",
    "# TYPE hermes_quota_used_percent gauge",
    'hermes_quota_scrape_success 1',
    'hermes_quota_remaining_percent{provider="anthropic",account="claude",window="Current session"} 91.000',
    'hermes_quota_used_percent{provider="anthropic",account="claude",window="Current session"} 9.000',
    `hermes_quota_used_percent{provider="anthropic",account="claude",window="Current week"} ${claudeWeekUsed.toFixed(3)}`,
    'hermes_quota_used_percent{provider="anthropic",account="claude-fable",window="Current week"} 0.000',
    'hermes_quota_scoped_share_percent{provider="anthropic",account="claude-fable",kind="allowance"} 50.000',
    'hermes_quota_used_percent{provider="openai-codex",account="codex-team",window="Session"} 0.000',
    'hermes_quota_used_percent{provider="openai-codex",account="codex-team",window="Weekly"} 55.000',
    "",
  ].join("\n");
  const takumi = (adapterConfig: Record<string, unknown>): SecondaryRunQuotaAgent =>
    ({ id: "takumi", companyId: "c", adapterType: "hermes_local", adapterConfig });

  async function pollOnce(text: string) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(text)));
    const store = createProviderQuotaSnapshotStore();
    const handle = startProviderQuotaPolling(store, hermesEnv);
    await vi.waitFor(() => expect(store.get({ provider: "anthropic", account: "claude" })).not.toBeNull());
    handle!.stop();
    return store;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetCessionCoordinatorTickForTests();
  });

  it("admits a hermes_local agent bound to adapterConfig provider anthropic and account claude", async () => {
    const store = await pollOnce(exposition(17));
    recordCessionCoordinatorTick(new Date());
    vi.stubEnv("PAPERCLIP_RUN_SLOTS", "4");
    vi.stubEnv("MICROVAC_MAX_CONCURRENT_RUNS", "4");
    const gate = withActivationLock(createProviderQuotaGate(store));
    expect(store.get({ provider: "anthropic", account: "claude" })?.windows).toEqual([{ usedPercent: 9 }, { usedPercent: 17 }]);
    expect(gate(takumi({ provider: "anthropic", account: "claude" }), new Date())).toEqual({ admissible: true });
  });

  it("refuses the same agent once its Claude week window reaches 70 %", async () => {
    const store = await pollOnce(exposition(70));
    recordCessionCoordinatorTick(new Date());
    vi.stubEnv("PAPERCLIP_RUN_SLOTS", "4");
    vi.stubEnv("MICROVAC_MAX_CONCURRENT_RUNS", "4");
    const gate = withActivationLock(createProviderQuotaGate(store));
    expect(gate(takumi({ provider: "anthropic", account: "claude" }), new Date()))
      .toEqual({ admissible: false, reason: "quota_at_or_over_threshold" });
  });

  it("keeps an agent without adapterConfig.account fail-closed: the exporter has no default account", async () => {
    const store = await pollOnce(exposition(17));
    recordCessionCoordinatorTick(new Date());
    vi.stubEnv("PAPERCLIP_RUN_SLOTS", "4");
    vi.stubEnv("MICROVAC_MAX_CONCURRENT_RUNS", "4");
    const gate = withActivationLock(createProviderQuotaGate(store));
    expect(gate(takumi({ provider: "anthropic" }), new Date())).toEqual({ admissible: false, reason: "quota_unknown" });
  });
});
