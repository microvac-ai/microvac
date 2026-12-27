import type { Db } from "@paperclipai/db";
import type { createDeliveryWorkCoordinator } from "../../services/delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "../../services/delivery-work-notifications.js";
import { registerScopedDeadlineWork } from "../../services/scoped-deadline-work.js";
import { publicationsActive } from "./port.js";
import {
  buildAuthorTaskOriginId,
  ensureAuthorTask,
  listPendingAuthorTaskGroups,
  wakeAuthorTaskAssignee,
  type PublicationAuthorTaskWakeDeps,
} from "./author-task.js";

type Entry = { id: string; companyId: string; dueAt: number; lotKey: string; authorAgentId: string | null };

/**
 * Periodic cross-company catch-up scan for the author task (ADR 0042
 * "Waking the author", MON-2098 acceptance criterion: "a verdict is never
 * lost — a server stop between the verdict and the task creation is caught
 * up, without duplicate"). Gated on the `publications` plugin, same as the
 * routes answering 404.
 *
 * The scan owns no notion of "pending" of its own: every read goes through
 * `listPendingAuthorTaskGroups` (single source of truth: publications
 * `in_production`), and every write is `ensureAuthorTask` — the same
 * function `recordVerdict` calls inside its own transaction. So this scan
 * never diverges from the live path; it only re-discovers, every
 * `scanIntervalMs` (default 60s), whatever a crash left between a verdict's
 * commit and its task's creation. `ensureAuthorTask`'s own
 * select-then-insert-or-update against
 * `issues_active_publication_author_task_uq` keeps a repeat pass a no-op.
 */
export function registerPublicationsAuthorTaskScan(
  coordinator: ReturnType<typeof createDeliveryWorkCoordinator>,
  db: Db,
  canRun: () => boolean,
  scanIntervalMs = 60_000,
  deps: { authorTaskWake?: PublicationAuthorTaskWakeDeps } = {},
) {
  return registerScopedDeadlineWork<Entry, string>(coordinator, {
    queue: DELIVERY_QUEUES.microvacPublicationAuthorTask,
    batchSize: 50,
    minimumPassIntervalMs: 0,
    reconstructionIntervalMs: scanIntervalMs,
    decodeScope: (hint) => (hint === "*" ? undefined : hint),
    matches: (entry, companyId?: string) => companyId === undefined || entry.companyId === companyId,
    load: async (companyId?: string) => {
      const groups = await listPendingAuthorTaskGroups(db, companyId);
      return groups.map((group) => ({
        id: `${group.companyId}::${buildAuthorTaskOriginId(group.lotKey, group.authorAgentId)}`,
        companyId: group.companyId,
        dueAt: 0,
        lotKey: group.lotKey,
        authorAgentId: group.authorAgentId,
      }));
    },
    check: async (entry) => {
      // Re-derive from current state: a repeat pass that finds nothing
      // pending anymore (every item already resubmitted since `load()`
      // ran) is a safe no-op — `ensureAuthorTask` itself returns null then.
      const task = await ensureAuthorTask(db, entry.companyId, entry.lotKey, entry.authorAgentId);
      // Only a crash-recovered task — one this scan itself just created —
      // wakes the author: the live path (`recordVerdict`) already woke them
      // when it created the task, and a repeat scan pass that only
      // refreshes an already-open task's description must not wake again.
      if (task?.created) wakeAuthorTaskAssignee(deps.authorTaskWake, entry.companyId, task.issueId, entry.authorAgentId);
      // One-shot: the next reconstruction pass re-discovers this lot/author
      // through listPendingAuthorTaskGroups if it is still pending.
      return null;
    },
  }, () => canRun() && publicationsActive());
}
