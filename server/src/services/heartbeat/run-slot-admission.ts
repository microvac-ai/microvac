import { agents, heartbeatRuns, type Db } from "@paperclipai/db";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { maxConcurrentRunsSql, maxSecondaryRunsSql } from "./timer-policy.js";
import { countInstanceRunningRuns, instanceMaxConcurrentRuns, lockInstanceRunSlots, lockSharedProfileHolder } from "./instance-run-slots.js";
import {
  currentSecondaryRunQuotaGate,
  evaluateSecondaryRunAdmission,
  type SecondaryRunQuotaGate,
  type SecondaryRunRefusal,
} from "./secondary-run-admission.js";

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

/**
 * The agent runs all its primary runs and the run may not start as a secondary
 * run now. A subclass of AgentRunSlotsFull, so every claim path leaves it
 * queued, and never of InstanceRunSlotsFull: a secondary candidate never asks
 * another run to yield. `eligibleAt` is when the free-slot wait can be met,
 * when that wait is the reason.
 */
export class SecondaryRunNotAdmitted extends AgentRunSlotsFull {
  constructor(agentId: string, running: number, limit: number,
    readonly reason: SecondaryRunRefusal, readonly eligibleAt: Date | null = null) {
    super(agentId, running, limit);
    this.message = `The agent runs all its primary runs and cannot start a secondary run now (${reason}).`;
    this.name = "SecondaryRunNotAdmitted";
  }
}

export type AdmittedSlotClass = "primary" | "secondary";

type ClaimingRun = Pick<typeof heartbeatRuns.$inferSelect, "id" | "companyId" | "agentId" | "retryOfRunId" | "contextSnapshot">;

export type RunSlotAdmissionOptions = { now?: Date; quota?: SecondaryRunQuotaGate };

/**
 * Admits `run` into a slot or throws an AgentRunSlotsFull, inside the claim
 * transaction. Returns the class the claim must record on the run: primary
 * while the agent has a free primary slot, otherwise secondary when every
 * secondary condition holds (secondary-run-admission.ts).
 */
export async function assertAgentRunSlotFree(
  tx: Pick<Db, "select" | "execute">,
  run: ClaimingRun,
  options: RunSlotAdmissionOptions = {},
): Promise<AdmittedSlotClass> {
  const replaced = [run.id];
  const [agent] = await tx.select({
    id: agents.id, companyId: agents.companyId, adapterType: agents.adapterType, adapterConfig: agents.adapterConfig,
    limit: maxConcurrentRunsSql(), secondaryLimit: maxSecondaryRunsSql(),
  }).from(agents).where(and(eq(agents.id, run.agentId), eq(agents.companyId, run.companyId)));
  if (!agent) return "primary";
  const limit = Number(agent.limit);
  const secondaryLimit = Number(agent.secondaryLimit);
  let primaries = await countAgentPrimaryRuns(tx, run, replaced);
  if (primaries >= limit && secondaryLimit <= 0) throw new AgentRunSlotsFull(run.agentId, primaries, limit);
  const profileHolder = await lockSharedProfileHolder(tx, run.agentId, replaced);
  if (profileHolder) throw new SharedProfileBusy(run.agentId, profileHolder.agentName);
  const instanceLimit = instanceMaxConcurrentRuns();
  if (!instanceLimit) {
    if (primaries >= limit) throw new SecondaryRunNotAdmitted(run.agentId, primaries, limit, "instance_cap_unset");
    return "primary";
  }
  await lockInstanceRunSlots(tx);
  // Recounted under the instance lock, which every capped claim takes: two
  // claims of one agent cannot both take the same free primary slot.
  primaries = await countAgentPrimaryRuns(tx, run, replaced);
  const slotClass: AdmittedSlotClass = primaries < limit ? "primary" : "secondary";
  const instanceRunning = await countInstanceRunningRuns(tx, replaced);
  if (instanceRunning >= instanceLimit) {
    if (slotClass === "secondary") throw new SecondaryRunNotAdmitted(run.agentId, primaries, limit, "instance_full");
    throw new InstanceRunSlotsFull(run.agentId, instanceRunning, instanceLimit);
  }
  if (slotClass === "primary") return "primary";
  const admission = await evaluateSecondaryRunAdmission(tx, {
    runId: run.id, agent, secondaryLimit, instanceLimit, excluding: replaced,
    now: options.now ?? new Date(), quota: options.quota ?? currentSecondaryRunQuotaGate(),
  });
  if (!admission.admitted)
    throw new SecondaryRunNotAdmitted(run.agentId, primaries, limit, admission.reason, admission.eligibleAt ?? null);
  return "secondary";
}

/** The agent's running primary runs: a secondary run never takes a primary slot. */
async function countAgentPrimaryRuns(tx: Pick<Db, "select">, run: ClaimingRun, excluding: string[]): Promise<number> {
  const [running] = await tx.select({ count: sql<number>`count(*)::int` }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, run.companyId), eq(heartbeatRuns.agentId, run.agentId), eq(heartbeatRuns.status, "running"),
    eq(heartbeatRuns.slotClass, "primary"), notInArray(heartbeatRuns.id, excluding)));
  return Number(running?.count ?? 0);
}
