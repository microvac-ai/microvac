import { and, eq, inArray, sql } from "drizzle-orm";
import {
  type Db,
  agents,
  aiAccountQuotaReadings,
  budgetPolicies,
  connectionGrants,
  toolConnectionInstalls,
  toolConnections,
} from "@paperclipai/db";
import {
  aiConnectionMetadataSchema,
  aiSubscriptionNeedsIsolatedLogin,
  supportsAiConnectionUsage,
} from "@paperclipai/shared";
import { logger } from "../middleware/logger.js";
import { probeAiConnectionUsage } from "./ai-connection-usage.js";
import { aiConnectionService } from "./ai-connections.js";
import {
  quotaSnapshotVerdict,
  type SecondaryRunQuotaAgent,
  type SecondaryRunQuotaGate,
} from "./heartbeat/secondary-run-admission.js";
import { setSecondaryRunQuotaSource } from "./heartbeat/secondary-run-quota-sources.js";

/**
 * The periodic quota-usage collector (MON-1659, part 2/4 of MON-1618).
 *
 * Every `quotaCollectorIntervalMs()` the job probes `probeUsage` for each AI
 * account linked to an agent that carries an effective `quota_percent`
 * threshold (its own policy, or its company's default — ADR 0031), and
 * persists the last account-scope (`scope = null`) reading per window. A
 * failed probe never refreshes `observedAt`, so staleness is derived purely
 * from the age of the last success. An in-memory snapshot refreshed on every
 * pass is registered as the "collector" quota source
 * (`heartbeat/secondary-run-quota-sources.ts`), which installs it behind the
 * MON-1601 activation lock, so the secondary-run admission gate stays
 * synchronous and never bypasses that lock (MON-1724). Full admission semantics — waiting, fail-closed and router
 * pools of accounts — are MON-1660 (ticket 3/4); this gate only reports what
 * the collector observed for one agent's directly linked account(s).
 */

export type QuotaWindowKind = "quota_5h" | "quota_weekly";

const QUOTA_WINDOW_SECONDS: Record<QuotaWindowKind, number> = {
  quota_5h: 5 * 60 * 60,
  quota_weekly: 7 * 24 * 60 * 60,
};

/** A reported window within 20% of the nominal duration counts as that quota window. */
export function windowKindForDuration(seconds: number | null): QuotaWindowKind | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  for (const [kind, nominal] of Object.entries(QUOTA_WINDOW_SECONDS) as [QuotaWindowKind, number][]) {
    if (Math.abs(seconds - nominal) <= nominal * 0.2) return kind;
  }
  return null;
}

function positiveMsEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** How often the collector probes every concerned AI account. Config-only, not exposed in the UI. */
export function quotaCollectorIntervalMs(): number {
  return positiveMsEnv("MICROVAC_QUOTA_COLLECTOR_INTERVAL_MS", 5 * 60_000);
}

/**
 * Next collector deadline (MON-1719). With no active `quota_percent` policy
 * anywhere, nothing reads a quota reading, so the collector goes dormant
 * instead of waking the database every interval on an idle instance; the
 * budget service notifies this queue when such a policy is written.
 */
export async function nextQuotaCollectionAt(db: Db, now: number = Date.now()): Promise<number | null> {
  const [policy] = await db
    .select({ id: budgetPolicies.id })
    .from(budgetPolicies)
    .where(and(eq(budgetPolicies.metric, "quota_percent"), eq(budgetPolicies.isActive, true)))
    .limit(1);
  return policy ? now + quotaCollectorIntervalMs() : null;
}

/** How long a reading stays usable after its last successful probe. Config-only, not exposed in the UI. */
export function quotaReadingStaleMs(): number {
  return positiveMsEnv("MICROVAC_QUOTA_READING_STALE_MS", 10 * 60_000);
}

export function quotaReadingIsStale(observedAt: Date, now: Date, staleMs: number = quotaReadingStaleMs()): boolean {
  return now.getTime() - observedAt.getTime() > staleMs;
}

export type QuotaAccountLink = { agentId: string; companyId: string; connectionId: string; grantId: string };

/**
 * Every AI connection grant linked to an agent carrying an effective
 * quota_percent threshold (its own policy, or its company's default),
 * supporting a usage probe and currently usable. "Linked to an agent" means
 * either a dedicated agent-kind grant, or a connection installed for that
 * agent or shared company-wide (MON-1659 AC4). The full account-pool/router
 * binding used at run dispatch is out of scope here (MON-1660).
 */
export async function linkedQuotaAccounts(db: Db): Promise<QuotaAccountLink[]> {
  const concernedAgents = await db
    .select({ id: agents.id, companyId: agents.companyId })
    .from(agents)
    .where(sql`exists (
      select 1 from ${budgetPolicies} bp
      where bp.metric = 'quota_percent' and bp.is_active
        and ((bp.scope_type = 'agent' and bp.scope_id = ${agents.id})
          or (bp.scope_type = 'company' and bp.scope_id = ${agents.companyId}))
    )`);
  if (concernedAgents.length === 0) return [];

  const companyIds = [...new Set(concernedAgents.map((a) => a.companyId))];
  const agentsByCompany = new Map<string, string[]>();
  for (const a of concernedAgents) {
    const list = agentsByCompany.get(a.companyId) ?? [];
    list.push(a.id);
    agentsByCompany.set(a.companyId, list);
  }

  const [connectionRows, installRows] = await Promise.all([
    db
      .select({ connection: toolConnections, grant: connectionGrants })
      .from(toolConnections)
      .innerJoin(
        connectionGrants,
        and(
          eq(connectionGrants.companyId, toolConnections.companyId),
          eq(connectionGrants.connectionId, toolConnections.id),
        ),
      )
      .where(
        and(
          inArray(toolConnections.companyId, companyIds),
          eq(toolConnections.connectionPurpose, "ai"),
          eq(toolConnections.enabled, true),
          eq(toolConnections.status, "active"),
          eq(toolConnections.healthStatus, "ok"),
          eq(connectionGrants.status, "active"),
        ),
      ),
    db
      .select({
        companyId: toolConnectionInstalls.companyId,
        connectionId: toolConnectionInstalls.connectionId,
        targetType: toolConnectionInstalls.targetType,
        targetId: toolConnectionInstalls.targetId,
      })
      .from(toolConnectionInstalls)
      .where(inArray(toolConnectionInstalls.companyId, companyIds)),
  ]);

  const installsByConnection = new Map<string, { companyWide: boolean; agentIds: Set<string> }>();
  for (const row of installRows) {
    const entry = installsByConnection.get(row.connectionId) ?? { companyWide: false, agentIds: new Set<string>() };
    if (row.targetType === "company") entry.companyWide = true;
    else entry.agentIds.add(row.targetId);
    installsByConnection.set(row.connectionId, entry);
  }

  const links: QuotaAccountLink[] = [];
  for (const { connection, grant } of connectionRows) {
    const metadata = aiConnectionMetadataSchema.safeParse(connection.config.ai);
    if (!metadata.success) continue;
    if (!supportsAiConnectionUsage(metadata.data.provider, metadata.data.method)) continue;
    if (aiSubscriptionNeedsIsolatedLogin(connection.config)) continue;
    const concerned = agentsByCompany.get(connection.companyId);
    if (!concerned) continue;
    const install = installsByConnection.get(connection.id);
    for (const agentId of concerned) {
      const linkedToAgent = grant.kind === "agent" && grant.subjectAgentId === agentId;
      const linkedViaInstall = Boolean(install && (install.companyWide || install.agentIds.has(agentId)));
      if (!linkedToAgent && !linkedViaInstall) continue;
      links.push({ agentId, companyId: connection.companyId, connectionId: connection.id, grantId: grant.id });
    }
  }
  return links;
}

type AccountToProbe = { companyId: string; connectionId: string; grantId: string };

function dedupeAccounts(links: QuotaAccountLink[]): AccountToProbe[] {
  const seen = new Map<string, AccountToProbe>();
  for (const link of links) {
    const key = `${link.connectionId}:${link.grantId}`;
    if (!seen.has(key)) seen.set(key, { companyId: link.companyId, connectionId: link.connectionId, grantId: link.grantId });
  }
  return [...seen.values()];
}

export type QuotaProbeOutcome = "persisted" | "no_windows" | "unsupported" | "unavailable" | "failed";

async function markProbeAttempt(db: Db, account: AccountToProbe, now: Date, errorCode: string): Promise<void> {
  await db
    .update(aiAccountQuotaReadings)
    .set({ lastProbedAt: now, lastErrorCode: errorCode, updatedAt: now })
    .where(
      and(
        eq(aiAccountQuotaReadings.connectionId, account.connectionId),
        eq(aiAccountQuotaReadings.grantId, account.grantId),
      ),
    );
}

/** Probes one account and persists its account-scope windows. Exported for direct testing. */
export async function probeAndPersistAccount(db: Db, account: AccountToProbe, now: Date): Promise<QuotaProbeOutcome> {
  const [row] = await db
    .select({ connection: toolConnections, grant: connectionGrants })
    .from(toolConnections)
    .innerJoin(connectionGrants, eq(connectionGrants.id, account.grantId))
    .where(and(eq(toolConnections.id, account.connectionId), eq(connectionGrants.companyId, account.companyId)))
    .limit(1);
  if (!row) return "unavailable";
  const metadata = aiConnectionMetadataSchema.safeParse(row.connection.config.ai);
  if (!metadata.success) return "unavailable";
  if (
    row.grant.status !== "active" ||
    !row.connection.enabled ||
    row.connection.status !== "active" ||
    row.connection.healthStatus !== "ok" ||
    aiSubscriptionNeedsIsolatedLogin(row.connection.config)
  ) {
    return "unavailable";
  }
  if (!supportsAiConnectionUsage(metadata.data.provider, metadata.data.method)) return "unsupported";

  let usage;
  try {
    const value = await aiConnectionService(db).credential(row, 0, {
      actorType: "system",
      actorId: "ai-connection-quota-collector",
      responsibleUserId: null,
    });
    usage = await probeAiConnectionUsage(metadata.data, value);
  } catch (error) {
    logger.warn({ err: error, connectionId: account.connectionId, grantId: account.grantId }, "quota collector probe threw");
    await markProbeAttempt(db, account, now, "invalid_response");
    return "failed";
  }

  if (usage.status !== "ok") {
    await markProbeAttempt(db, account, now, usage.errorCode ?? "provider_unavailable");
    return "failed";
  }

  const windows = usage.limits.filter((limit) => limit.scope === null && limit.usedPercent !== null);
  let persisted = 0;
  for (const limit of windows) {
    const windowKind = windowKindForDuration(limit.windowDurationSeconds);
    if (!windowKind) continue;
    const resetsAt = limit.resetsAt ? new Date(limit.resetsAt) : null;
    await db
      .insert(aiAccountQuotaReadings)
      .values({
        companyId: account.companyId,
        connectionId: account.connectionId,
        grantId: account.grantId,
        windowKind,
        usedPercent: limit.usedPercent!,
        resetsAt,
        observedAt: now,
        lastProbedAt: now,
        lastErrorCode: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [aiAccountQuotaReadings.connectionId, aiAccountQuotaReadings.grantId, aiAccountQuotaReadings.windowKind],
        set: {
          usedPercent: limit.usedPercent!,
          resetsAt,
          observedAt: now,
          lastProbedAt: now,
          lastErrorCode: null,
          updatedAt: now,
        },
      });
    persisted += 1;
  }
  return persisted > 0 ? "persisted" : "no_windows";
}

type CachedReading = { usedPercent: number; observedAt: Date };
type QuotaGateCache = Map<string, Map<QuotaWindowKind, CachedReading>>;

let gateCache: QuotaGateCache = new Map();

/** Reads the in-memory snapshot the collector refreshes on every pass. Synchronous (see secondary-run-admission.ts). */
export function buildQuotaGate(cache: QuotaGateCache = gateCache): SecondaryRunQuotaGate {
  return (agent: SecondaryRunQuotaAgent, now: Date) => {
    const windows = cache.get(agent.id);
    if (!windows || windows.size === 0) return { admissible: false, reason: "quota_unknown" };
    const readings = [...windows.values()];
    const fetchedAt = new Date(Math.min(...readings.map((r) => r.observedAt.getTime())));
    return quotaSnapshotVerdict({ fetchedAt, windows: readings.map((r) => ({ usedPercent: r.usedPercent })) }, now);
  };
}

/** Rebuilds the agent -> readings cache from the persisted table and registers it as the collector quota source. Exported for tests. */
export async function refreshQuotaGateCache(db: Db, now: Date = new Date()): Promise<QuotaGateCache> {
  const links = await linkedQuotaAccounts(db);
  const next: QuotaGateCache = new Map();
  if (links.length > 0) {
    const connectionIds = [...new Set(links.map((l) => l.connectionId))];
    const readingRows = await db
      .select()
      .from(aiAccountQuotaReadings)
      .where(inArray(aiAccountQuotaReadings.connectionId, connectionIds));
    const readingsByAccount = new Map<string, Map<QuotaWindowKind, CachedReading>>();
    for (const reading of readingRows) {
      if (quotaReadingIsStale(reading.observedAt, now)) continue;
      const key = `${reading.connectionId}:${reading.grantId}`;
      const byWindow = readingsByAccount.get(key) ?? new Map<QuotaWindowKind, CachedReading>();
      byWindow.set(reading.windowKind as QuotaWindowKind, { usedPercent: reading.usedPercent, observedAt: reading.observedAt });
      readingsByAccount.set(key, byWindow);
    }
    for (const link of links) {
      const accountReadings = readingsByAccount.get(`${link.connectionId}:${link.grantId}`);
      if (!accountReadings || accountReadings.size === 0) continue;
      const agentWindows = next.get(link.agentId) ?? new Map<QuotaWindowKind, CachedReading>();
      for (const [kind, reading] of accountReadings) {
        const existing = agentWindows.get(kind);
        if (!existing || reading.observedAt.getTime() > existing.observedAt.getTime()) agentWindows.set(kind, reading);
      }
      next.set(link.agentId, agentWindows);
    }
  }
  gateCache = next;
  setSecondaryRunQuotaSource("collector", buildQuotaGate(next));
  return next;
}

export type QuotaCollectionResult = { accountsConsidered: number; persisted: number; failed: number };

/** One collection pass: probes every linked account once and refreshes the admission gate. */
export async function collectQuotaReadings(db: Db, now: Date = new Date()): Promise<QuotaCollectionResult> {
  const accounts = dedupeAccounts(await linkedQuotaAccounts(db));
  let persisted = 0;
  let failed = 0;
  for (const account of accounts) {
    try {
      const outcome = await probeAndPersistAccount(db, account, now);
      if (outcome === "persisted") persisted += 1;
      else if (outcome === "failed") failed += 1;
    } catch (error) {
      failed += 1;
      logger.warn({ err: error, connectionId: account.connectionId, grantId: account.grantId }, "quota collector pass failed");
    }
  }
  await refreshQuotaGateCache(db, now);
  return { accountsConsidered: accounts.length, persisted, failed };
}
