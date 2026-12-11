import type { Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import type { createDeliveryWorkCoordinator } from "../../services/delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "../../services/delivery-work-notifications.js";
import { registerScopedDeadlineWork } from "../../services/scoped-deadline-work.js";
import { projectPauseService, type ProjectPauseDeps } from "./service.js";

/**
 * Snoozed projects resume at their date (ADR 0030): one saved deadline per
 * company, no timer on an idle server. The deadlines load at start, so a date
 * that passed while the server was down is handled on the next start.
 */
export function registerProjectSnoozeResumeWork(
  coordinator: ReturnType<typeof createDeliveryWorkCoordinator>,
  db: Db,
  canRun: () => boolean,
  deps: ProjectPauseDeps = {},
) {
  const service = projectPauseService(db, deps);
  return registerScopedDeadlineWork(coordinator, {
    queue: DELIVERY_QUEUES.microvacProjectSnoozeResume,
    batchSize: 1,
    minimumPassIntervalMs: 0,
    decodeScope: (hint) => (hint === "*" ? undefined : hint),
    matches: (entry, companyId?: string) => companyId === undefined || entry.companyId === companyId,
    load: async (companyId?: string) => (await service.snoozeDeadlines(companyId)).map((row) => ({ ...row, id: row.companyId })),
    check: async (entry) => {
      const handled = await service.resumeDue(new Date(), entry.companyId);
      if (handled.length > 0) logger.info({ companyId: entry.companyId, handled }, "project snoozes ended");
      const [next] = await service.snoozeDeadlines(entry.companyId);
      return next ? { ...next, id: next.companyId } : null;
    },
  }, canRun);
}
