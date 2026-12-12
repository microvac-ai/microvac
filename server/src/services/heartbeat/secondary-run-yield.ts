import { heartbeatRuns, type Db } from "@paperclipai/db";
import { sql } from "drizzle-orm";

/**
 * Cession of an instance slot by a secondary run (MON-1562, MON-1573).
 *
 * A secondary run borrows a free instance slot beyond its agent's primary
 * runs. When a primary run then waits on the instance cap, one secondary is
 * asked to yield: it gets a closing instruction and must stop by its deadline,
 * after which it is stopped and its work continues in a later run.
 *
 * The request is durable (heartbeat_runs.yield_requested_at and
 * yield_deadline_at), so a server restart neither loses nor restarts the
 * countdown. It is written in its own transaction, after the refused claim has
 * rolled back: a request written inside the claim would be undone with it.
 *
 * Inactive until secondary runs exist: every run is primary by default, and a
 * primary run is never asked to yield.
 */
export const SECONDARY_RUN_YIELD_GRACE_MS = 10 * 60_000;

export type SecondaryRunYieldRequest = { runId: string; deadlineAt: Date };

type WaitingRun = { slotClass: string };

/**
 * Asks one running secondary run to yield, for a primary `waiting` run the
 * instance cap just refused. At most one cession is pending at a time: a
 * primary that retries its claim on every dispatch pass must not empty every
 * secondary for a single slot. The most recently started secondary yields
 * first, since it has the least work to lose. Returns the request made, or null.
 */
export async function requestSecondaryRunYield(
  db: Pick<Db, "transaction">,
  waiting: WaitingRun,
  now: Date = new Date(),
): Promise<SecondaryRunYieldRequest | null> {
  if (waiting.slotClass === "secondary") return null;
  const deadlineAt = new Date(now.getTime() + SECONDARY_RUN_YIELD_GRACE_MS);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('microvac:secondary-run-yield'))`);
    const rows = await tx.execute<{ id: string }>(sql`
      update ${heartbeatRuns}
      set yield_requested_at = ${now.toISOString()}::timestamptz,
          yield_deadline_at = ${deadlineAt.toISOString()}::timestamptz,
          updated_at = ${now.toISOString()}::timestamptz
      where id = (
        select candidate.id from ${heartbeatRuns} candidate
        where candidate.status = 'running' and candidate.slot_class = 'secondary'
          and candidate.yield_requested_at is null
          and not exists (
            select 1 from ${heartbeatRuns} pending
            where pending.status = 'running' and pending.slot_class = 'secondary'
              and pending.yield_requested_at is not null)
        order by candidate.started_at desc nulls last, candidate.id
        limit 1
        for update skip locked)
      and status = 'running' and slot_class = 'secondary' and yield_requested_at is null
      returning id`);
    const [row] = [...rows];
    return row ? { runId: row.id, deadlineAt } : null;
  });
}
