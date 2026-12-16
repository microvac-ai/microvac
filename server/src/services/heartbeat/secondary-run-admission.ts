import { agents, heartbeatRuns, type Db } from "@paperclipai/db";
import { sql, type SQL } from "drizzle-orm";
import type { SecondaryRunRefusal } from "@paperclipai/shared";
import { maxConcurrentRunsSql, maxSecondaryRunsSql } from "./timer-policy.js";
import { instanceMaxConcurrentRuns } from "./instance-run-slots.js";

/**
 * Admission of a secondary run (MON-1562, MON-1574).
 *
 * A run whose agent already runs all its primary runs may borrow an instance
 * slot as a secondary run, which later yields that slot to any waiting primary
 * run (secondary-run-yield.ts). Every condition below must hold, inside the
 * same locked claim transaction, or the run stays queued (fail-closed):
 *
 * - the agent configures `maxSecondaryRuns` and runs fewer secondaries;
 * - the instance cap (`MICROVAC_MAX_CONCURRENT_RUNS`) is configured;
 * - one instance slot has stayed free for the last 5 minutes;
 * - no queued run of any agent could start as a primary run instead;
 * - every quota window of the agent's provider is fresh and under 70 %.
 */
export const SECONDARY_RUN_FREE_SLOT_MS = 5 * 60_000;
export const SECONDARY_RUN_QUOTA_MAX_USED_PERCENT = 70;
export const SECONDARY_RUN_QUOTA_MAX_AGE_MS = 5 * 60_000;

export type { SecondaryRunRefusal };

export type SecondaryRunQuotaVerdict =
  | { admissible: true }
  | { admissible: false; reason: Extract<SecondaryRunRefusal, `quota_${string}`> };

export type SecondaryRunQuotaAgent = Pick<typeof agents.$inferSelect, "id" | "companyId" | "adapterType" | "adapterConfig">;

/**
 * Reads the quota of the agent's provider from an already-collected snapshot.
 * Synchronous on purpose: it runs inside the claim transaction, which holds the
 * instance-slot lock, so it must never wait on a network call.
 */
export type SecondaryRunQuotaGate = (agent: SecondaryRunQuotaAgent, now: Date) => SecondaryRunQuotaVerdict;

/** No quota source wired: a secondary run is never admitted. */
export const quotaUnknownGate: SecondaryRunQuotaGate = () => ({ admissible: false, reason: "quota_unknown" });

let quotaGate: SecondaryRunQuotaGate = quotaUnknownGate;

/**
 * Installs the quota gate the server reads; the default refuses every secondary run.
 * Production code goes through `setSecondaryRunQuotaSource`
 * (secondary-run-quota-sources.ts), which keeps the activation lock in front (MON-1724).
 */
export function setSecondaryRunQuotaGate(gate: SecondaryRunQuotaGate | null): void {
  quotaGate = gate ?? quotaUnknownGate;
}

export function currentSecondaryRunQuotaGate(): SecondaryRunQuotaGate {
  return quotaGate;
}

export type QuotaWindowReading = { usedPercent: number };

/**
 * The verdict for one provider snapshot: every window strictly under the
 * threshold, and the snapshot no older than SECONDARY_RUN_QUOTA_MAX_AGE_MS.
 * No window, or a reading outside 0..100, is unknown.
 */
export function quotaSnapshotVerdict(
  snapshot: { fetchedAt: Date; windows: QuotaWindowReading[] } | null,
  now: Date,
): SecondaryRunQuotaVerdict {
  if (!snapshot || snapshot.windows.length === 0) return { admissible: false, reason: "quota_unknown" };
  if (snapshot.windows.some(w => !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100))
    return { admissible: false, reason: "quota_unknown" };
  const age = now.getTime() - snapshot.fetchedAt.getTime();
  if (!Number.isFinite(age) || age < 0 || age > SECONDARY_RUN_QUOTA_MAX_AGE_MS) return { admissible: false, reason: "quota_stale" };
  if (snapshot.windows.some(w => w.usedPercent >= SECONDARY_RUN_QUOTA_MAX_USED_PERCENT))
    return { admissible: false, reason: "quota_at_or_over_threshold" };
  return { admissible: true };
}

type Tx = Pick<Db, "select" | "execute">;

/** `and <column> not in (...)`, or nothing when no run is excluded: `not in ()` is invalid SQL. */
function excludingRuns(column: SQL, excluding: string[]): SQL {
  if (excluding.length === 0) return sql``;
  return sql`and ${column} not in (${sql.join(excluding.map(id => sql`${id}::uuid`), sql`, `)})`;
}

/**
 * When the last instance slot to free became free, if it is within the last
 * SECONDARY_RUN_FREE_SLOT_MS: the latest end of a run that left the instance
 * at its cap just before it ended. Null when a slot stayed free all along.
 * A run counts from its start to its end; one still running has not ended,
 * and a started run sent back to the queue counts until its last update.
 */
export async function lastInstanceFullAt(tx: Pick<Db, "execute">, input: {
  limit: number; now: Date; excluding: string[];
}): Promise<Date | null> {
  const windowStart = new Date(input.now.getTime() - SECONDARY_RUN_FREE_SLOT_MS).toISOString();
  const now = input.now.toISOString();
  const excluded = excludingRuns(sql`r.id`, input.excluding);
  const rows = await tx.execute<{ at: string | Date | null }>(sql`
    with occupants as (
      select r.started_at,
        case when r.status = 'running' then 'infinity'::timestamptz
          else coalesce(r.finished_at, r.updated_at) end as ended_at
      from ${heartbeatRuns} r
      where r.started_at is not null and r.started_at <= ${now}::timestamptz ${excluded}
    ), recent as (
      select * from occupants where ended_at > ${windowStart}::timestamptz
    )
    select max(e.ended_at) as at from recent e
    where e.ended_at <= ${now}::timestamptz
      and (select count(*) from recent o
        where o.started_at < e.ended_at and o.ended_at >= e.ended_at) >= ${input.limit}`);
  const at = [...rows][0]?.at;
  return at ? new Date(at) : null;
}

/** Whether a queued run other than `runId` belongs to an agent with a free primary slot. */
export async function primaryRunWaiting(tx: Pick<Db, "execute">, runId: string): Promise<boolean> {
  const rows = await tx.execute<{ waiting: boolean }>(sql`
    select exists (
      select 1 from ${heartbeatRuns} q
      join ${agents} on ${agents.id} = q.agent_id
      where q.status = 'queued' and q.id <> ${runId}::uuid
        and ${agents.status} not in ('paused', 'terminated', 'pending_approval')
        and (select count(*) from ${heartbeatRuns} r
          where r.agent_id = q.agent_id and r.status = 'running' and r.slot_class = 'primary') < ${maxConcurrentRunsSql()}
    ) as waiting`);
  return Boolean([...rows][0]?.waiting);
}

export type SecondaryRunAdmission =
  | { admitted: true }
  | { admitted: false; reason: SecondaryRunRefusal; eligibleAt?: Date };

/**
 * The secondary conditions, checked under the instance-slot lock after the
 * instance cap is known to have a free slot now.
 */
export async function evaluateSecondaryRunAdmission(tx: Tx, input: {
  runId: string;
  agent: SecondaryRunQuotaAgent;
  secondaryLimit: number;
  instanceLimit: number;
  excluding: string[];
  now: Date;
  quota: SecondaryRunQuotaGate;
}): Promise<SecondaryRunAdmission> {
  const rows = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count from ${heartbeatRuns}
    where agent_id = ${input.agent.id}::uuid and status = 'running' and slot_class = 'secondary'
      ${excludingRuns(sql`id`, input.excluding)}`);
  if (Number([...rows][0]?.count ?? 0) >= input.secondaryLimit) return { admitted: false, reason: "secondary_cap_reached" };
  const fullAt = await lastInstanceFullAt(tx, { limit: input.instanceLimit, now: input.now, excluding: input.excluding });
  if (fullAt) {
    return { admitted: false, reason: "slot_not_free_long_enough", eligibleAt: new Date(fullAt.getTime() + SECONDARY_RUN_FREE_SLOT_MS) };
  }
  if (await primaryRunWaiting(tx, input.runId)) return { admitted: false, reason: "primary_waiting" };
  const quota = input.quota(input.agent, input.now);
  if (!quota.admissible) return { admitted: false, reason: quota.reason };
  return { admitted: true };
}

/**
 * The next time a queued run refused only for `slot_not_free_long_enough`
 * would become eligible again, derived purely from run rows (no stored
 * deadline), so it survives a restart without any polling tick. Null when no
 * queued run is waiting on that reason: either the instance cap is unset, no
 * queued run's agent has a secondary slot to use, or no slot has gone full
 * inside the free-slot window.
 */
export async function nextSecondaryRunWakeAt(db: Db, now: Date): Promise<Date | null> {
  const instanceLimit = instanceMaxConcurrentRuns();
  if (!instanceLimit) return null;
  const [candidate] = await db.execute<{ exists: boolean }>(sql`
    select exists (
      select 1 from ${heartbeatRuns} q
      join ${agents} on ${agents.id} = q.agent_id
      where q.status = 'queued' and ${maxSecondaryRunsSql()} > 0
        and (select count(*) from ${heartbeatRuns} r
          where r.agent_id = q.agent_id and r.status = 'running' and r.slot_class = 'primary') >= ${maxConcurrentRunsSql()}
    ) as exists`);
  if (!candidate?.exists) return null;
  const fullAt = await lastInstanceFullAt(db, { limit: instanceLimit, now, excluding: [] });
  return fullAt ? new Date(fullAt.getTime() + SECONDARY_RUN_FREE_SLOT_MS) : null;
}
