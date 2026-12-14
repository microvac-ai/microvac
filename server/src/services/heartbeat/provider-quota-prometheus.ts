import { logger } from "../../middleware/logger.js";
import type { QuotaWindowReading, SecondaryRunQuotaAgent, SecondaryRunQuotaGate } from "./secondary-run-admission.js";
import { quotaSnapshotVerdict, quotaUnknownGate } from "./secondary-run-admission.js";

/**
 * Secondary-run quota source (MON-1601, MON-1574).
 *
 * `setSecondaryRunQuotaGate` must stay synchronous: it runs inside the
 * claim transaction, under the instance-slot lock, so it must never wait on
 * a network call. This module instead polls a Prometheus exporter on its
 * own schedule, outside any transaction, and keeps the latest reading per
 * provider/account in memory; the gate only ever reads that cache.
 *
 * Configuration (all via env, all optional — absent means the feature stays
 * off: no "prometheus" quota source is registered in
 * `secondary-run-quota-sources.ts`, so this source admits nothing):
 * - `MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL`: the exporter to poll.
 * - `MICROVAC_PROVIDER_QUOTA_METRIC`: metric name, default
 *   `microvac_provider_quota_used_percent`.
 * - `MICROVAC_PROVIDER_QUOTA_POLL_MS`: poll interval, default 60s.
 * - `MICROVAC_PROVIDER_QUOTA_EXPECTED_WINDOWS`: comma-separated window labels
 *   (e.g. `5h,7d`) that every account must report every poll. An account
 *   missing one of these windows in an otherwise successful response is
 *   dropped from the cache for that poll (fails closed through
 *   `quotaSnapshotVerdict`'s empty-windows check) instead of being admitted
 *   on the partial set it did report. Absent, no window is required, which
 *   preserves prior behavior for exporters that only ever expose a single
 *   window.
 *
 * Expected exposition (standard Prometheus text format, one series per
 * provider/account/window; `# HELP` / `# TYPE` lines and blank lines are
 * ignored):
 *
 *   microvac_provider_quota_used_percent{provider="codex",account="default",window="5h"} 42.5
 *   microvac_provider_quota_used_percent{provider="codex",account="default",window="7d"} 12
 *
 * Non-finite values invalidate their account snapshot through the quota gate.
 * An unreadable quota series invalidates the entire cache; a failed network
 * poll keeps the previous snapshot, which expires through the freshness check.
 *
 * Sleep-aware-background-work (rules/sleep-aware-background-work.mdc) narrow
 * exception: this is reconciliation of an external source (a third-party
 * Prometheus exporter) with no push/webhook/notification mechanism available
 * to this process, so a deadline-only or event-driven trigger cannot replace
 * polling. Scope: active only while `MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL`
 * is set — `startProviderQuotaPolling` returns `null` and never calls
 * `fetch` otherwise, so an unconfigured instance stays fully idle. Cadence:
 * fixed interval (`MICROVAC_PROVIDER_QUOTA_POLL_MS`, default 60s), no
 * backoff on failure — a failed poll logs and keeps the previous snapshot,
 * which the 5-minute freshness check expires on its own if failures persist,
 * so there is no growing retry storm. Stop condition: `handle.stop()`
 * (called on server shutdown) clears the interval; the `setInterval` is also
 * `.unref()`'d so it never keeps the process alive on its own. Sleep impact:
 * while configured, this keeps one network call in flight roughly once per
 * poll interval even with zero secondary-run activity; `.unref()` does not
 * make this idle under the rule, so this is disclosed as the accepted
 * exception rather than claimed as sleep-safe. The exporter contract itself
 * is operator-configured (self-hosted instance), not a Paperclip-controlled
 * notification source, which is why no replay/webhook alternative exists.
 */

export const DEFAULT_PROVIDER_QUOTA_METRIC = "microvac_provider_quota_used_percent";
export const DEFAULT_PROVIDER_QUOTA_POLL_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_048_576;

async function readQuotaResponse(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("provider quota exporter response exceeds size limit");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export interface ProviderQuotaSnapshot {
  fetchedAt: Date;
  windows: QuotaWindowReading[];
}

export type ProviderQuotaKey = { provider: string; account: string };

function quotaKeyString(key: ProviderQuotaKey): string {
  return JSON.stringify([key.provider, key.account]);
}

/** In-memory cache of the latest provider/account snapshot, refreshed outside any transaction. */
export interface ProviderQuotaSnapshotStore {
  get(key: ProviderQuotaKey): ProviderQuotaSnapshot | null;
  set(key: ProviderQuotaKey, snapshot: ProviderQuotaSnapshot): void;
  clear(): void;
}

export function createProviderQuotaSnapshotStore(): ProviderQuotaSnapshotStore {
  const snapshots = new Map<string, ProviderQuotaSnapshot>();
  return {
    get: key => snapshots.get(quotaKeyString(key)) ?? null,
    set: (key, snapshot) => { snapshots.set(quotaKeyString(key), snapshot); },
    clear: () => { snapshots.clear(); },
  };
}

/**
 * Parses one exposed metric's series into readings keyed by provider/account.
 * Every series must carry a provider and a numeric value. Missing accounts
 * default to `default`; invalid values invalidate the account snapshot.
 */
export function parsePrometheusProviderQuota(
  text: string,
  metricName: string = DEFAULT_PROVIDER_QUOTA_METRIC,
  expectedWindows?: string[],
): Map<string, QuotaWindowReading[]> {
  const byKey = new Map<string, QuotaWindowReading[]>();
  const windowsSeenByKey = new Map<string, Set<string>>();
  const linePattern = /^\{([^}]*)\}\s+([^\s]+)\s*$/;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || !line.startsWith(metricName)) continue;
    const rest = line.slice(metricName.length);
    if (rest && !/^[{\s]/.test(rest)) continue;
    const match = linePattern.exec(rest);
    if (!match) throw new Error("invalid provider quota series");
    const [, labelsRaw, valueRaw] = match;
    const value = Number(valueRaw);
    const labels = new Map<string, string>();
    const labelPattern = /(\w+)\s*=\s*"((?:[^"\\]|\\.)*)"/g;
    let labelMatch: RegExpExecArray | null;
    while ((labelMatch = labelPattern.exec(labelsRaw))) {
      labels.set(labelMatch[1], labelMatch[2].replace(/\\"/g, "\""));
    }
    const provider = labels.get("provider");
    const account = labels.get("account") ?? "default";
    if (!provider) continue;
    const key = quotaKeyString({ provider, account });
    const windows = byKey.get(key) ?? [];
    windows.push({ usedPercent: value });
    byKey.set(key, windows);
    if (expectedWindows && expectedWindows.length > 0) {
      const window = labels.get("window");
      const seen = windowsSeenByKey.get(key) ?? new Set<string>();
      if (window) seen.add(window);
      windowsSeenByKey.set(key, seen);
    }
  }
  if (expectedWindows && expectedWindows.length > 0) {
    for (const key of byKey.keys()) {
      const seen = windowsSeenByKey.get(key) ?? new Set<string>();
      const complete = expectedWindows.every(window => seen.has(window));
      if (!complete) byKey.set(key, []);
    }
  }
  return byKey;
}

/** The provider/account a secondary-run quota reading is looked up under for `agent`. */
export function agentProviderQuotaKey(agent: SecondaryRunQuotaAgent): ProviderQuotaKey | null {
  const config = (agent.adapterConfig ?? {}) as Record<string, unknown>;
  const configuredProvider = typeof config.provider === "string" && config.provider.trim() ? config.provider.trim() : null;
  const provider = configuredProvider ?? agent.adapterType.replace(/_local$/, "");
  if (!provider) return null;
  const account = typeof config.account === "string" && config.account.trim()
    ? config.account.trim()
    : typeof config.accountId === "string" && config.accountId.trim()
      ? config.accountId.trim()
      : "default";
  return { provider, account };
}

/** The gate production wires in: reads only the already-refreshed in-memory snapshot, never the network. */
export function createProviderQuotaGate(store: ProviderQuotaSnapshotStore): SecondaryRunQuotaGate {
  return (agent, now) => {
    const key = agentProviderQuotaKey(agent);
    if (!key) return { admissible: false, reason: "quota_unknown" };
    return quotaSnapshotVerdict(store.get(key), now);
  };
}

export interface ProviderQuotaPollingHandle {
  stop(): void;
}

/**
 * Polls the configured Prometheus exporter on an interval, outside any
 * transaction, and keeps `store` current. Returns null when
 * `MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL` is unset: the feature stays off
 * and the caller should keep the default fail-closed gate.
 */
export function startProviderQuotaPolling(
  store: ProviderQuotaSnapshotStore,
  env: NodeJS.ProcessEnv = process.env,
): ProviderQuotaPollingHandle | null {
  const url = env.MICROVAC_PROVIDER_QUOTA_PROMETHEUS_URL?.trim();
  if (!url) return null;
  const metric = env.MICROVAC_PROVIDER_QUOTA_METRIC?.trim() || DEFAULT_PROVIDER_QUOTA_METRIC;
  const expectedWindows = env.MICROVAC_PROVIDER_QUOTA_EXPECTED_WINDOWS?.trim()
    ? env.MICROVAC_PROVIDER_QUOTA_EXPECTED_WINDOWS.split(",").map(w => w.trim()).filter(Boolean)
    : undefined;
  const pollMs = (() => {
    const raw = Number.parseInt(env.MICROVAC_PROVIDER_QUOTA_POLL_MS ?? "", 10);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_PROVIDER_QUOTA_POLL_MS;
  })();

  let polling = false;
  async function poll(): Promise<void> {
    if (polling) return;
    polling = true;
    try {
      const response = await fetch(url!, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`provider quota exporter responded ${response.status}`);
      const text = await readQuotaResponse(response);
      let byKey: Map<string, QuotaWindowReading[]>;
      try {
        byKey = parsePrometheusProviderQuota(text, metric, expectedWindows);
      } catch (error) {
        store.clear();
        throw error;
      }
      const fetchedAt = new Date();
      store.clear();
      for (const [key, windows] of byKey) {
        const [provider, account] = JSON.parse(key) as [string, string];
        store.set({ provider, account }, { fetchedAt, windows });
      }
    } catch {
      logger.error("provider quota exporter poll failed");
    } finally {
      polling = false;
    }
  }

  void poll();
  const timer = setInterval(() => { void poll(); }, pollMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

export { quotaUnknownGate };
