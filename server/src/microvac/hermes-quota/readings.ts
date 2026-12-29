import { and, eq, ne, sql } from "drizzle-orm";
import { type Db, agents, budgetPolicies, hermesQuotaReadings, runQuotaShares } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { windowKindForDuration, type QuotaWindowKind } from "../../services/ai-connection-quota-collector.js";
import { hermesQuotaAdapter, type HermesQuotaAdapter, type HermesQuotaSnapshot } from "./adapter.js";

/**
 * Quota readings that come from Hermes itself (ADR 0041), for `hermes_local`
 * agents. Hermes logs in to the providers on its own, so these agents have no
 * AI connection for the MON-1659 collector to probe. Two writers keep one
 * current row per (company, Hermes profile, provider, account, window) in
 * `hermes_quota_readings`:
 *
 * - the poll (`pollHermesQuotaReadings`), every 5 minutes while some
 *   `hermes_local` agent has an effective `quota_percent` policy, runs
 *   `hermes microvac quota --json` once per provider account (profiles sharing
 *   an account get a copy) and writes it for every company with a concerned
 *   agent on that profile;
 * - the end of each run (`recordHermesRunQuota`) saves the start/end readings
 *   the guard plugin printed as `run_quota_shares`, and upserts the end one.
 *
 * A failed read writes nothing: rows go stale on their own and the quota
 * budget admission holds the agent (fail-closed, ADR 0031).
 */

export const HERMES_LOCAL_ADAPTER_TYPE = "hermes_local";

type QuotaReadFailure = "spawn_failed" | "timeout" | "output_too_large" | "command_failed" | "invalid_output" | "account_failed";
const recentReadFailures = new Map<string, { reason: QuotaReadFailure; at: number; providers?: Set<string> }>();
const failureKey = (companyId: string, home: string, command: string) => JSON.stringify([companyId, home, command]);

function recordAccountFailure(profile: { companyIds: Set<string>; hermesHome: string; hermesCommand: string }, accounts: HermesQuotaSnapshot["accounts"]) {
  const providers = new Set(accounts.filter((account) => account.error).map((account) => account.provider));
  for (const companyId of profile.companyIds) {
    const key = failureKey(companyId, profile.hermesHome, profile.hermesCommand);
    if (providers.size) recentReadFailures.set(key, { reason: "account_failed", at: Date.now(), providers });
    else recentReadFailures.delete(key);
  }
}

export function hermesQuotaReadFailure(agent: { companyId: string; adapterConfig: unknown }, adapter: HermesQuotaAdapter = hermesQuotaAdapter): QuotaReadFailure | null {
  const profile = adapter.profileForAgent((agent.adapterConfig ?? {}) as Record<string, unknown>);
  if (!profile) return null;
  const failure = recentReadFailures.get(failureKey(agent.companyId, profile.hermesHome, profile.hermesCommand));
  if (!failure || Date.now() - failure.at > hermesQuotaReadingStaleMs()) return null;
  const provider = hermesProviderForAgent((agent.adapterConfig ?? {}) as Record<string, unknown>, adapter);
  if (failure.providers && provider && !failure.providers.has(provider)) return null;
  return failure.reason;
}

function positiveMsEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** How often the poll reads every concerned Hermes profile. Config-only. */
export function hermesQuotaPollIntervalMs(): number {
  return positiveMsEnv("MICROVAC_HERMES_QUOTA_POLL_INTERVAL_MS", 5 * 60_000);
}

/** A Hermes reading older than this counts as missing (ADR 0041: 15 minutes). Config-only. */
export function hermesQuotaReadingStaleMs(): number {
  return positiveMsEnv("MICROVAC_HERMES_QUOTA_READING_STALE_MS", 15 * 60_000);
}

/**
 * Maps a Hermes window key to the window a `quota_percent` policy names.
 * The contract keys the nominal windows `5h` and `7d`; any other key falls
 * back to the window length (within 20 %, as the AI connection collector
 * does). A window that matches neither is stored but never checked.
 */
export function quotaWindowKindForHermesWindow(key: string, windowSec: number | null): QuotaWindowKind | null {
  if (key === "5h") return "quota_5h";
  if (key === "7d") return "quota_weekly";
  return windowKindForDuration(windowSec);
}

/**
 * The provider account a `hermes_local` agent's runs use, named as Hermes
 * names providers (`openai-codex`, `anthropic`, ...). The adapter config uses
 * the same names (`VALID_PROVIDERS` of the Hermes adapter), so an explicit
 * provider maps to itself; without one, the provider the adapter would infer
 * from the model. `null` means unknown (`auto` and no hint): every account of
 * the profile then counts, the strictest one deciding.
 */
export function hermesProviderForAgent(adapterConfig: Record<string, unknown>, adapter: HermesQuotaAdapter = hermesQuotaAdapter): string | null {
  const explicit = typeof adapterConfig.provider === "string" ? adapterConfig.provider.trim() : "";
  if (explicit && explicit !== "auto") return explicit;
  const model = typeof adapterConfig.model === "string" ? adapterConfig.model.trim() : "";
  if (!model) return null;
  const inferred = adapter.inferProviderFromModel(model);
  return inferred && inferred !== "auto" ? inferred : null;
}

type SnapshotWindow = {
  provider: string;
  identity: string | null;
  key: string;
  windowSec: number | null;
  usedPercent: number;
  resetsAt: Date | null;
  fetchedAt: Date | null;
};

function validDate(value: unknown): Date | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Every readable account window of a snapshot; accounts with an `error` carry none. */
function snapshotWindows(snapshot: HermesQuotaSnapshot): SnapshotWindow[] {
  const out: SnapshotWindow[] = [];
  for (const account of snapshot.accounts ?? []) {
    if (!account || account.error || typeof account.provider !== "string" || !account.provider) continue;
    if (account.fetchedAt !== undefined && !validDate(account.fetchedAt)) continue;
    for (const window of account.windows ?? []) {
      if (!window || typeof window.key !== "string" || !window.key) continue;
      if (typeof window.usedPercent !== "number" || !Number.isFinite(window.usedPercent)) continue;
      out.push({
        provider: account.provider,
        identity: typeof account.identity === "string" && account.identity ? account.identity : null,
        key: window.key,
        windowSec: typeof window.windowSec === "number" && Number.isFinite(window.windowSec) ? Math.round(window.windowSec) : null,
        usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
        resetsAt: validDate(window.resetsAt),
        fetchedAt: validDate(account.fetchedAt),
      });
    }
  }
  return out;
}

/**
 * Upserts one snapshot as the company's current readings for that profile.
 * An older snapshot never overwrites a newer reading (a run's end reading can
 * land after a later poll). Returns the number of windows written.
 */
export async function upsertHermesQuotaSnapshot(db: Db, input: {
  companyId: string;
  hermesHome: string;
  snapshot: HermesQuotaSnapshot;
  source: "poll" | "run";
  now?: Date;
}): Promise<number> {
  const now = input.now ?? new Date();
  let written = 0;
  for (const window of snapshotWindows(input.snapshot)) {
    const fetchedAt = window.fetchedAt ?? validDate(input.snapshot.fetchedAt);
    if (!fetchedAt || fetchedAt.getTime() > Date.now()) continue;
    await db
      .insert(hermesQuotaReadings)
      .values({
        companyId: input.companyId,
        hermesHome: input.hermesHome,
        provider: window.provider,
        identity: window.identity,
        windowKey: window.key,
        windowSec: window.windowSec,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt,
        fetchedAt,
        source: input.source,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          hermesQuotaReadings.companyId,
          hermesQuotaReadings.hermesHome,
          hermesQuotaReadings.provider,
          hermesQuotaReadings.identity,
          hermesQuotaReadings.windowKey,
        ],
        set: {
          windowSec: window.windowSec,
          usedPercent: window.usedPercent,
          resetsAt: window.resetsAt,
          fetchedAt,
          source: input.source,
          updatedAt: now,
        },
        setWhere: sql`excluded.fetched_at >= ${hermesQuotaReadings.fetchedAt} OR ${hermesQuotaReadings.fetchedAt} > ${new Date().toISOString()}`,
      });
    written += 1;
  }
  return written;
}

const concernedHermesAgentPredicate = and(
  eq(agents.adapterType, HERMES_LOCAL_ADAPTER_TYPE),
  ne(agents.status, "terminated"),
  sql`exists (
    select 1 from ${budgetPolicies} bp
    where bp.metric = 'quota_percent' and bp.is_active
      and ((bp.scope_type = 'agent' and bp.scope_id = ${agents.id})
        or (bp.scope_type = 'company' and bp.scope_id = ${agents.companyId}))
  )`,
);

/**
 * Next poll deadline. Like the AI connection collector (MON-1719), the poll
 * sleeps while no `hermes_local` agent has an effective `quota_percent`
 * policy. Two producers wake it: a quota policy write (`budgets.ts`) and a
 * quota budget admission that finds a Hermes reading missing or stale.
 */
export async function nextHermesQuotaPollAt(db: Db, now: number = Date.now()): Promise<number | null> {
  const [agent] = await db.select({ id: agents.id }).from(agents).where(concernedHermesAgentPredicate).limit(1);
  return agent ? now + hermesQuotaPollIntervalMs() : null;
}

export type HermesQuotaPollResult = { profiles: number; read: number; failed: number; written: number };

export async function reconcileHermesFleetProfiles(db: Db, adapter: HermesQuotaAdapter = hermesQuotaAdapter): Promise<void> {
  if (!adapter.ensureProfile) return;
  const rows = await db.select({ adapterConfig: agents.adapterConfig }).from(agents)
    .where(and(eq(agents.adapterType, HERMES_LOCAL_ADAPTER_TYPE), ne(agents.status, "terminated")));
  const profiles = new Map<string, { profile: NonNullable<ReturnType<HermesQuotaAdapter["profileForAgent"]>>; optedOut: boolean }>();
  for (const row of rows) {
    const config = (row.adapterConfig ?? {}) as Record<string, unknown>;
    const profile = adapter.profileForAgent(config);
    if (!profile) continue;
    const previous = profiles.get(profile.hermesHome);
    profiles.set(profile.hermesHome, { profile, optedOut: Boolean(previous?.optedOut || config.fleetSkills === false) });
  }
  for (const { profile, optedOut } of profiles.values()) {
    if (optedOut) continue;
    try {
      await adapter.ensureProfile({}, profile);
    } catch (error) {
      logger.warn({ err: error, hermesHome: profile.hermesHome }, "hermes fleet profile reconciliation failed");
    }
  }
}

/** When each profile was last read directly, for the rotation. Process memory: a restart only resets the order. */
const defaultLastDirectReadAt = new Map<string, number>();

function accountKey(provider: string, identity: string | null): string | null {
  return identity ? `${provider}\u0000${identity}` : null;
}

async function currentAccountKeys(adapter: HermesQuotaAdapter, profile: { hermesHome: string; hermesCommand: string }): Promise<Set<string> | null> {
  if (!adapter.readIdentities) return null;
  try {
    const identities = await adapter.readIdentities(profile);
    if (!identities?.length) return null;
    const keys = new Set<string>();
    for (const { provider, identity } of identities) {
      const key = accountKey(provider, identity);
      if (!key) return null;
      keys.add(key);
    }
    return keys;
  } catch {
    return null;
  }
}

/**
 * One poll pass. Profiles usually share provider accounts (one Claude
 * subscription behind fifteen Hermes profiles), and the providers' usage
 * endpoints rate-limit per account: reading every profile every 5 minutes got
 * Anthropic answering "Rate limited", which left half the profiles stale and
 * held their agents (fail-closed). So each account is read once per pass:
 *
 * - profiles are visited least recently read first, so the direct read
 *   rotates and every profile is read in turn (a changed login shows up);
 * - current identity probes determine whether this pass has already read every
 *   account; an absent or failed probe forces a direct read;
 * - otherwise it gets a copy of this pass's windows for its accounts, with the
 *   fetch time of the read they come from. An account that answered with an
 *   error counts as read: it is not retried on the next profile.
 *
 * Accounts without an identity cannot be matched across profiles; a profile
 * with one is always read.
 */
export async function pollHermesQuotaReadings(
  db: Db,
  adapter: HermesQuotaAdapter = hermesQuotaAdapter,
  now: Date = new Date(),
  options: { lastDirectReadAt?: Map<string, number> } = {},
): Promise<HermesQuotaPollResult> {
  await reconcileHermesFleetProfiles(db, adapter);
  for (const [key, failure] of recentReadFailures) {
    if (Date.now() - failure.at > hermesQuotaReadingStaleMs()) recentReadFailures.delete(key);
  }
  const lastDirectReadAt = options.lastDirectReadAt ?? defaultLastDirectReadAt;
  const concerned = await db
    .select({ companyId: agents.companyId, adapterConfig: agents.adapterConfig })
    .from(agents)
    .where(concernedHermesAgentPredicate);
  const profiles = new Map<string, { hermesHome: string; hermesCommand: string; companyIds: Set<string> }>();
  for (const agent of concerned) {
    const profile = adapter.profileForAgent((agent.adapterConfig ?? {}) as Record<string, unknown>);
    if (!profile) continue;
    const key = `${profile.hermesHome}\u0000${profile.hermesCommand}`;
    const entry = profiles.get(key) ?? { ...profile, companyIds: new Set<string>() };
    entry.companyIds.add(agent.companyId);
    profiles.set(key, entry);
  }

  const ordered = [...profiles.values()].sort(
    (a, b) => (lastDirectReadAt.get(a.hermesHome) ?? 0) - (lastDirectReadAt.get(b.hermesHome) ?? 0),
  );
  /** Accounts read in this pass: the snapshot account and its fetch time. */
  const readThisPass = new Map<string, { account: HermesQuotaSnapshot["accounts"][number]; fetchedAt: string }>();
  const result: HermesQuotaPollResult = { profiles: profiles.size, read: 0, failed: 0, written: 0 };

  const write = async (companyIds: Set<string>, hermesHome: string, snapshot: HermesQuotaSnapshot) => {
    for (const companyId of companyIds) {
      try {
        result.written += await upsertHermesQuotaSnapshot(db, { companyId, hermesHome, snapshot, source: "poll", now });
      } catch (error) {
        logger.warn({ err: error, companyId, hermesHome }, "hermes quota poll write failed");
      }
    }
  };

  for (const profile of ordered) {
    const keys = await currentAccountKeys(adapter, profile);
    const covered = keys && keys.size > 0 && [...keys].every((key) => readThisPass.has(key));
    if (covered) {
      recordAccountFailure(profile, [...keys].map((account) => readThisPass.get(account)!.account));
      // Copied windows keep the time of the read they come from, one snapshot per fetch.
      const byFetch = new Map<string, HermesQuotaSnapshot["accounts"]>();
      for (const key of keys) {
        const shared = readThisPass.get(key)!;
        if (shared.account.error) continue;
        byFetch.set(shared.fetchedAt, [...(byFetch.get(shared.fetchedAt) ?? []), shared.account]);
      }
      for (const [fetchedAt, accounts] of byFetch) {
        await write(profile.companyIds, profile.hermesHome, { version: 1, fetchedAt, accounts });
      }
      continue;
    }

    let snapshot: HermesQuotaSnapshot | null = null;
    try {
      if (adapter.readSnapshotResult) {
        const reading = await adapter.readSnapshotResult(profile);
        for (const companyId of profile.companyIds) {
          const key = failureKey(companyId, profile.hermesHome, profile.hermesCommand);
          if (reading.ok) recentReadFailures.delete(key);
          else recentReadFailures.set(key, { reason: reading.reason, at: Date.now() });
        }
        snapshot = reading.ok ? reading.snapshot : null;
      } else {
        snapshot = await adapter.readSnapshot({ hermesHome: profile.hermesHome, hermesCommand: profile.hermesCommand });
      }
    } catch (error) {
      logger.warn({ err: error, hermesHome: profile.hermesHome }, "hermes quota poll read threw");
    }
    lastDirectReadAt.set(profile.hermesHome, now.getTime());
    if (!snapshot) {
      result.failed += 1;
      continue;
    }
    result.read += 1;
    recordAccountFailure(profile, snapshot.accounts);
    for (const account of snapshot.accounts ?? []) {
      const key = account && typeof account.provider === "string"
        ? accountKey(account.provider, typeof account.identity === "string" && account.identity ? account.identity : null)
        : null;
      if (key) {
        if (!account.error) {
          const fetchedAt = validDate(account.fetchedAt ?? snapshot.fetchedAt);
          const age = fetchedAt ? Date.now() - fetchedAt.getTime() : Number.POSITIVE_INFINITY;
          if (age < 0 || age > hermesQuotaReadingStaleMs() || snapshotWindows({ ...snapshot, accounts: [account] }).length === 0) continue;
        }
        const previous = readThisPass.get(key);
        if (!previous || (previous.account.error && !account.error && account.windows.length > 0)) {
          readThisPass.set(key, { account, fetchedAt: account.fetchedAt ?? snapshot.fetchedAt });
        }
      }
    }
    await write(profile.companyIds, profile.hermesHome, snapshot);
  }
  return result;
}

export type HermesAgentQuotaReading = {
  windowKind: QuotaWindowKind;
  usedPercent: number;
  observedAt: Date;
  resetsAt: Date | null;
};

/**
 * The readings the quota budget admission checks for one `hermes_local`
 * agent: its company's rows for the agent's profile and provider (every
 * provider of the profile when unknown), per policy window. When several
 * accounts report one window, the strictest fresh reading wins; a window
 * with only stale readings reports the latest one, so the verdict says stale.
 */
export async function hermesAgentQuotaReadings(
  db: Db,
  agent: { companyId: string; adapterConfig: unknown },
  now: Date = new Date(),
  options: { adapter?: HermesQuotaAdapter; staleMs?: number } = {},
): Promise<HermesAgentQuotaReading[]> {
  const adapter = options.adapter ?? hermesQuotaAdapter;
  const staleMs = options.staleMs ?? hermesQuotaReadingStaleMs();
  const adapterConfig = (agent.adapterConfig ?? {}) as Record<string, unknown>;
  const profile = adapter.profileForAgent(adapterConfig);
  if (!profile) return [];
  const provider = hermesProviderForAgent(adapterConfig, adapter);
  const rows = await db
    .select()
    .from(hermesQuotaReadings)
    .where(and(
      eq(hermesQuotaReadings.companyId, agent.companyId),
      eq(hermesQuotaReadings.hermesHome, profile.hermesHome),
      sql`${hermesQuotaReadings.fetchedAt} <= ${now.toISOString()}`,
      ...(provider ? [eq(hermesQuotaReadings.provider, provider)] : []),
    ));
  const fresh = new Map<QuotaWindowKind, HermesAgentQuotaReading>();
  const stale = new Map<QuotaWindowKind, HermesAgentQuotaReading>();
  for (const row of rows) {
    const windowKind = quotaWindowKindForHermesWindow(row.windowKey, row.windowSec);
    if (!windowKind) continue;
    const reading: HermesAgentQuotaReading = { windowKind, usedPercent: row.usedPercent, observedAt: row.fetchedAt, resetsAt: row.resetsAt };
    if (now.getTime() - row.fetchedAt.getTime() > staleMs) {
      const existing = stale.get(windowKind);
      if (!existing || reading.observedAt.getTime() > existing.observedAt.getTime()) stale.set(windowKind, reading);
      continue;
    }
    const existing = fresh.get(windowKind);
    if (!existing || reading.usedPercent > existing.usedPercent) fresh.set(windowKind, reading);
  }
  for (const [windowKind, reading] of stale) if (!fresh.has(windowKind)) fresh.set(windowKind, reading);
  return [...fresh.values()];
}

type RunQuotaInput = {
  id: string;
  companyId: string;
  agentId: string;
  resultJson: unknown;
};

function readRunQuota(resultJson: unknown, adapter: HermesQuotaAdapter): { start: HermesQuotaSnapshot | null; end: HermesQuotaSnapshot | null } | null {
  if (!resultJson || typeof resultJson !== "object") return null;
  const raw = (resultJson as Record<string, unknown>).microvacQuota;
  if (!raw || typeof raw !== "object") return null;
  const start = adapter.parseSnapshot((raw as Record<string, unknown>).start);
  const end = adapter.parseSnapshot((raw as Record<string, unknown>).end);
  return start || end ? { start, end } : null;
}

/**
 * Saves what Hermes read around one finished `hermes_local` run
 * (`resultJson.microvacQuota = { start?, end? }`): one `run_quota_shares` row
 * per account window present in either snapshot, and the end snapshot as the
 * company's current reading (`source = 'run'`). Idempotent: a repeated call
 * rewrites the same rows. Best effort: the share is an attribution signal,
 * not a ledger, so a lost write is not recovered.
 */
export async function recordHermesRunQuota(
  db: Db,
  run: RunQuotaInput,
  agent: { adapterType: string; adapterConfig: unknown },
  options: { adapter?: HermesQuotaAdapter; now?: Date } = {},
): Promise<{ shares: number; readings: number }> {
  if (agent.adapterType !== HERMES_LOCAL_ADAPTER_TYPE) return { shares: 0, readings: 0 };
  const adapter = options.adapter ?? hermesQuotaAdapter;
  const now = options.now ?? new Date();
  const quota = readRunQuota(run.resultJson, adapter);
  if (!quota) return { shares: 0, readings: 0 };

  const byWindow = new Map<string, { provider: string; identity: string | null; key: string; start: number | null; end: number | null }>();
  const collect = (snapshot: HermesQuotaSnapshot | null, phase: "start" | "end") => {
    if (!snapshot) return;
    for (const window of snapshotWindows(snapshot)) {
      const mapKey = `${window.provider}\u0000${window.identity ?? ""}\u0000${window.key}`;
      const entry = byWindow.get(mapKey) ?? { provider: window.provider, identity: window.identity, key: window.key, start: null, end: null };
      entry[phase] = window.usedPercent;
      byWindow.set(mapKey, entry);
    }
  };
  collect(quota.start, "start");
  collect(quota.end, "end");

  for (const entry of byWindow.values()) {
    await db
      .insert(runQuotaShares)
      .values({
        companyId: run.companyId,
        runId: run.id,
        agentId: run.agentId,
        provider: entry.provider,
        identity: entry.identity,
        windowKey: entry.key,
        startPercent: entry.start,
        endPercent: entry.end,
        recordedAt: now,
      })
      .onConflictDoUpdate({
        target: [runQuotaShares.runId, runQuotaShares.provider, runQuotaShares.identity, runQuotaShares.windowKey],
        set: { startPercent: entry.start, endPercent: entry.end },
      });
  }

  let readings = 0;
  if (quota.end) {
    const profile = adapter.profileForAgent((agent.adapterConfig ?? {}) as Record<string, unknown>);
    if (profile) {
      readings = await upsertHermesQuotaSnapshot(db, { companyId: run.companyId, hermesHome: profile.hermesHome, snapshot: quota.end, source: "run", now });
    }
  }
  return { shares: byWindow.size, readings };
}
