import { heartbeatRuns, issues, agents, type Db } from "@paperclipai/db";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { and, asc, eq, isNull, ne, sql, type SQL } from "drizzle-orm";
import type { ExecutionInstanceQueue } from "@paperclipai/shared";

/**
 * Instance-wide cap on runs executing at once, across every agent and company
 * of this Microvac (env `MICROVAC_MAX_CONCURRENT_RUNS`, unset or 0 = no cap).
 *
 * The host runs agents as local processes that share one memory budget, so the
 * cap must hold before a process starts: a run over the cap stays `queued`, is
 * shown as waiting, and starts when a slot frees, oldest first. Enforcing it in
 * a wrapper after spawn instead showed waiting runs as "Running · Working" and
 * spent their run timeout in line (MON-1176).
 */
export function instanceMaxConcurrentRuns(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.MICROVAC_MAX_CONCURRENT_RUNS?.trim();
  if (!raw) return null;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Runs executing now on the whole instance, `excluding` the claimed run and those it replaces. */
export async function countInstanceRunningRuns(tx: Pick<Db, "execute">, excluding: string[]): Promise<number> {
  const rows = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count from ${heartbeatRuns}
    where ${heartbeatRuns.status} = 'running'
    ${excluding.length ? sql`and ${heartbeatRuns.id} not in (${sql.join(excluding.map(id => sql`${id}::uuid`), sql`, `)})` : sql``}`);
  return Number([...rows][0]?.count ?? 0);
}

/** Serializes instance-slot admission across agents until the transaction ends. */
export async function lockInstanceRunSlots(tx: Pick<Db, "execute">): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('microvac:instance-run-slots'))`);
}

export type InstanceRunSlotHolder = { runId: string; agentName: string; issueIdentifier: string | null };

/**
 * Why each of `runIds` (never-started queued runs) waits on the instance cap,
 * keyed by run id. Empty when no cap is configured or a slot is free. Holders
 * are named by open tasks only: a private task never shows in another task.
 */
export async function instanceQueueLinesForRuns(
  db: Db,
  runIds: string[],
  limit: number | null = instanceMaxConcurrentRuns(),
): Promise<Map<string, ExecutionInstanceQueue>> {
  const lines = new Map<string, ExecutionInstanceQueue>();
  if (!limit || runIds.length === 0) return lines;
  const holders = await db
    .select({
      runId: heartbeatRuns.id,
      agentName: agents.name,
      issueIdentifier: runIssueIdentifierSql(),
    })
    .from(heartbeatRuns)
    .innerJoin(agents, eq(agents.id, heartbeatRuns.agentId))
    .where(eq(heartbeatRuns.status, "running"))
    .orderBy(asc(heartbeatRuns.startedAt));
  if (holders.length < limit) return lines;
  const line = await db
    .select({ id: heartbeatRuns.id })
    .from(heartbeatRuns)
    .where(and(eq(heartbeatRuns.status, "queued"), isNull(heartbeatRuns.startedAt)))
    .orderBy(asc(heartbeatRuns.createdAt), asc(heartbeatRuns.id));
  const wanted = new Set(runIds);
  const holderText = describeInstanceRunSlotHolders(holders);
  line.forEach((row, index) => {
    if (!wanted.has(row.id)) return;
    lines.set(row.id, {
      maxConcurrentRuns: limit,
      runningCount: holders.length,
      holders: holderText,
      position: index + 1,
      queuedCount: line.length,
    });
  });
  return lines;
}

/** "Takumi (MON-1157), Kōsuke (MON-736)". */
export function describeInstanceRunSlotHolders(holders: InstanceRunSlotHolder[]): string {
  return holders.map(h => (h.issueIdentifier ? `${h.agentName} (${h.issueIdentifier})` : h.agentName)).join(", ");
}


/**
 * The Hermes profile (HERMES_HOME) a `hermes_local` agent runs in, or null.
 * Several agents can share one profile (company-os MON-1030); a profile runs one
 * session at a time, so their runs must not start together.
 */
export function hermesProfileKeySql(table: { adapterType: AnyPgColumn; adapterConfig: AnyPgColumn } = agents): SQL<string | null> {
  const home = sql`${table.adapterConfig}->'env'->'HERMES_HOME'`;
  return sql<string | null>`(case when ${table.adapterType} = 'hermes_local' then
    case jsonb_typeof(${home})
      when 'string' then nullif(${home} #>> '{}', '')
      when 'object' then case when ${home}->>'type' = 'plain' then nullif(${home}->>'value', '') end
    end end)`;
}

export type SharedProfileHolder = { agentId: string; agentName: string; issueIdentifier: string | null };

/**
 * A run of another agent that shares `agentId`'s Hermes profile and is running
 * now, or null. Serializes claims on that profile until the transaction ends.
 */
export async function lockSharedProfileHolder(
  tx: Pick<Db, "select" | "execute">,
  agentId: string,
  excluding: string[],
): Promise<SharedProfileHolder | null> {
  const [self] = await tx.select({ key: hermesProfileKeySql() }).from(agents).where(eq(agents.id, agentId));
  if (!self?.key) return null;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"microvac:hermes-profile:" + self.key}))`);
  const [holder] = await tx
    .select({ agentId: agents.id, agentName: agents.name, issueIdentifier: runIssueIdentifierSql() })
    .from(heartbeatRuns)
    .innerJoin(agents, eq(agents.id, heartbeatRuns.agentId))
    .where(and(
      eq(heartbeatRuns.status, "running"),
      ne(heartbeatRuns.agentId, agentId),
      sql`${hermesProfileKeySql()} = ${self.key}`,
      excluding.length ? sql`${heartbeatRuns.id} not in (${sql.join(excluding.map(id => sql`${id}::uuid`), sql`, `)})` : undefined,
    ))
    .limit(1);
  return holder ?? null;
}

/** Agents other than `agentId` sharing its Hermes profile. */
export async function agentsSharingHermesProfile(db: Db, agentId: string): Promise<string[]> {
  const self = alias(agents, "self_agent");
  const rows = await db.select({ id: agents.id }).from(agents)
    .innerJoin(self, eq(self.id, agentId))
    .where(and(ne(agents.id, agentId), sql`${hermesProfileKeySql(self)} is not null`,
      sql`${hermesProfileKeySql()} = ${hermesProfileKeySql(self)}`));
  return rows.map(r => r.id);
}

/** The open task a run works on, by identifier; null for private or task-less runs. */
function runIssueIdentifierSql() {
  return sql<string | null>`(select ${issues.identifier} from ${issues}
    where ${issues.companyId} = ${heartbeatRuns.companyId} and ${issues.visibility} = 'open'
      and ${issues.id}::text = coalesce(${heartbeatRuns.issueId}::text, ${heartbeatRuns.nativeIssueId}::text,
        ${heartbeatRuns.contextSnapshot}->>'issueId', ${heartbeatRuns.contextSnapshot}->>'taskId')
    limit 1)`;
}

/** For never-started runs: the running run of another agent holding their shared Hermes profile. */
export async function sharedProfileHoldersForRuns(
  db: Db,
  runs: Array<{ id: string; agentId: string }>,
): Promise<Map<string, SharedProfileHolder>> {
  const out = new Map<string, SharedProfileHolder>();
  for (const agentId of new Set(runs.map(r => r.agentId))) {
    const holder = await lockFreeSharedProfileHolder(db, agentId);
    if (holder) for (const run of runs) if (run.agentId === agentId) out.set(run.id, holder);
  }
  return out;
}

async function lockFreeSharedProfileHolder(db: Db, agentId: string): Promise<SharedProfileHolder | null> {
  const mates = await agentsSharingHermesProfile(db, agentId);
  if (mates.length === 0) return null;
  const [holder] = await db
    .select({ agentId: agents.id, agentName: agents.name, issueIdentifier: runIssueIdentifierSql() })
    .from(heartbeatRuns)
    .innerJoin(agents, eq(agents.id, heartbeatRuns.agentId))
    .where(and(eq(heartbeatRuns.status, "running"), sql`${heartbeatRuns.agentId} in (${sql.join(mates.map(id => sql`${id}::uuid`), sql`, `)})`))
    .limit(1);
  return holder ?? null;
}
