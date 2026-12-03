import type { createDeliveryWorkCoordinator } from "./delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "./delivery-work-notifications.js";
import type { prCiWatchService, PrCiWatchScheduleEntry } from "./pr-ci-watch.js";
import { registerScopedDeadlineWork } from "./scoped-deadline-work.js";

/**
 * Native, LLM-free scheduler for PR CI watches (MON-1168).
 *
 * Trigger: attaching a PR to an issue notifies this queue with the company id;
 * startup reconstructs every `watching` row. Deadline: each row's
 * `next_poll_at` (poll interval, or backoff after a GitHub error). Quiet: no
 * row is `watching`. No agent run exists while a watch waits.
 */
export function registerPrCiWatchWork(
  coordinator: ReturnType<typeof createDeliveryWorkCoordinator>,
  service: Pick<ReturnType<typeof prCiWatchService>, "schedule" | "checkWatch">,
  canRun: () => boolean,
) {
  return registerScopedDeadlineWork(coordinator, {
    queue: DELIVERY_QUEUES.prCiWatches,
    minimumPassIntervalMs: 5_000,
    decodeScope: hint => hint === "*" ? undefined : hint,
    matches: (entry: PrCiWatchScheduleEntry, companyId?: string) => !companyId || entry.companyId === companyId,
    load: companyId => service.schedule(companyId),
    check: async entry => {
      const dueAt = await service.checkWatch(entry.id);
      return dueAt === null ? null : { ...entry, dueAt };
    },
  }, canRun);
}
