import { t as T } from "@/i18n";
import type { ExecutionAgentQueue, ExecutionProjection, SecondaryRunRefusal } from "@paperclipai/shared";
import { agentDetailHref } from "../pages/agent-detail-navigation";
import { agentRouteRef } from "./utils";

/** The server's explanation that a run waits for a free slot of its agent. */
export function agentQueueWaitOf(
  execution: Pick<ExecutionProjection, "cause" | "agentQueue"> | null | undefined,
): ExecutionAgentQueue | null {
  return execution?.cause === "agent_at_capacity" && execution.agentQueue ? execution.agentQueue : null;
}

/** A run the server accepted but never started: it waits, it is not working. */
export function isWaitingToStart(run: { status: string; startedAt?: string | Date | null }): boolean {
  return run.status === "queued" && !run.startedAt;
}

/** "Waiting for Codie", "20 slots max", "41 of 295 in line". */
export function agentQueueWaitParts(queue: ExecutionAgentQueue): [string, string, string] {
  return [
    T("lib.agentQueueWait.waitingForAgentname", { agentName: queue.agentName }),
    `${queue.maxConcurrentRuns} ${queue.maxConcurrentRuns === 1 ? "slot" : "slots"} max`,
    T("lib.agentQueueWait.positionOfQueuedcountIn", { position: queue.position, queuedCount: queue.queuedCount }),
  ];
}

const SECONDARY_REFUSAL_LABELS: Record<SecondaryRunRefusal, () => string> = {
  secondary_cap_reached: () => T("lib.agentQueueWait.secondaryCapReached"),
  instance_cap_unset: () => T("lib.agentQueueWait.instanceCapUnset"),
  instance_full: () => T("lib.agentQueueWait.instanceFull"),
  slot_not_free_long_enough: () => T("lib.agentQueueWait.slotNotFreeLongEnough"),
  primary_waiting: () => T("lib.agentQueueWait.primaryWaiting"),
  quota_unknown: () => T("lib.agentQueueWait.quotaUnknown"),
  quota_stale: () => T("lib.agentQueueWait.quotaStale"),
  quota_at_or_over_threshold: () => T("lib.agentQueueWait.quotaAtOrOverThreshold"),
  quota_activation_locked: () => T("lib.agentQueueWait.quotaActivationLocked"),
};

/**
 * "Not eligible as a secondary run: Provider quota unknown", shown next to the
 * primary queue line when the agent opted into secondary runs but the head of
 * its line still cannot borrow a slot (MON-1600). Null when the agent has no
 * secondary cap or the wait has no refusal to explain.
 */
export function secondaryRunRefusalText(queue: ExecutionAgentQueue): string | null {
  if (!queue.secondaryRefusal) return null;
  const reasonLabel = SECONDARY_REFUSAL_LABELS[queue.secondaryRefusal.reason]();
  return T("lib.agentQueueWait.notEligibleAsSecondaryReason", { reason: reasonLabel });
}

/** Where the agent's concurrency limit is edited (its run policy, in the Advanced view). */
export function agentQueueConfigureHref(queue: Pick<ExecutionAgentQueue, "agentId" | "agentName">): string {
  return agentDetailHref(agentRouteRef({ id: queue.agentId, name: queue.agentName }), "advanced");
}
