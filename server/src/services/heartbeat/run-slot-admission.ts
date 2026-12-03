import { agents, heartbeatRuns, type Db } from "@paperclipai/db";
import { isUuidLike } from "@paperclipai/shared";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { maxConcurrentRunsSql } from "./timer-policy.js";
import { countInstanceRunningRuns, instanceMaxConcurrentRuns, lockInstanceRunSlots, lockSharedProfileHolder } from "./instance-run-slots.js";

export class AgentRunSlotsFull extends Error {
  constructor(readonly agentId: string, readonly running: number, readonly limit: number) {
    super("The agent already runs as many runs at once as it allows.");
    this.name = "AgentRunSlotsFull";
  }
}

/**
 * The instance-wide cap (MICROVAC_MAX_CONCURRENT_RUNS) is full. A subclass so
 * every claim path that leaves a run queued on a full agent does the same here:
 * the run stays queued, without back-off, and starts when a slot frees.
 */
export class InstanceRunSlotsFull extends AgentRunSlotsFull {
  constructor(agentId: string, running: number, limit: number) {
    super(agentId, running, limit);
    this.message = "This Microvac already runs as many runs at once as it allows.";
    this.name = "InstanceRunSlotsFull";
  }
}

/** Another agent sharing this agent's Hermes profile is running; the run waits for it. */
export class SharedProfileBusy extends AgentRunSlotsFull {
  constructor(agentId: string, readonly holderAgentName: string) {
    super(agentId, 1, 1);
    this.message = `The Hermes profile is busy with ${holderAgentName}.`;
    this.name = "SharedProfileBusy";
  }
}

type ClaimingRun = Pick<typeof heartbeatRuns.$inferSelect, "id" | "companyId" | "agentId" | "retryOfRunId" | "contextSnapshot">;

export async function assertAgentRunSlotFree(tx: Pick<Db, "select" | "execute">, run: ClaimingRun) {
  const previousRunId = (run.contextSnapshot as Record<string, unknown> | null)?.previousRunId;
  const replaced = [run.id, run.retryOfRunId, typeof previousRunId === "string" ? previousRunId : null]
    .filter((id): id is string => typeof id === "string" && isUuidLike(id));
  const [running] = await tx.select({ count: sql<number>`count(*)::int` }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, run.companyId), eq(heartbeatRuns.agentId, run.agentId), eq(heartbeatRuns.status, "running"),
    notInArray(heartbeatRuns.id, replaced)));
  const [agent] = await tx.select({ limit: maxConcurrentRunsSql() }).from(agents)
    .where(and(eq(agents.id, run.agentId), eq(agents.companyId, run.companyId)));
  if (!agent) return;
  const count = Number(running?.count ?? 0);
  const limit = Number(agent.limit);
  if (count >= limit) throw new AgentRunSlotsFull(run.agentId, count, limit);
  const profileHolder = await lockSharedProfileHolder(tx, run.agentId, replaced);
  if (profileHolder) throw new SharedProfileBusy(run.agentId, profileHolder.agentName);
  const instanceLimit = instanceMaxConcurrentRuns();
  if (!instanceLimit) return;
  await lockInstanceRunSlots(tx);
  const instanceRunning = await countInstanceRunningRuns(tx, replaced);
  if (instanceRunning >= instanceLimit) throw new InstanceRunSlotsFull(run.agentId, instanceRunning, instanceLimit);
}
