import type { Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import type { createDeliveryWorkCoordinator } from "../../services/delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "../../services/delivery-work-notifications.js";
import { registerScopedDeadlineWork } from "../../services/scoped-deadline-work.js";
import { secretRequestService } from "./service.js";

/**
 * Pending secret requests expire after 14 days, like secret proposals
 * (ADR 0019): one saved deadline per company, no timer on an idle server.
 */
export function registerSecretRequestExpiryWork(
  coordinator: ReturnType<typeof createDeliveryWorkCoordinator>,
  db: Db,
  canRun: () => boolean,
) {
  const service = secretRequestService(db);
  return registerScopedDeadlineWork(coordinator, {
    queue: DELIVERY_QUEUES.microvacSecretRequestExpiry,
    batchSize: 1,
    minimumPassIntervalMs: 0,
    decodeScope: (hint) => (hint === "*" ? undefined : hint),
    matches: (entry, companyId?: string) => companyId === undefined || entry.companyId === companyId,
    load: async (companyId?: string) => (await service.expiryDeadlines(companyId)).map((row) => ({ ...row, id: row.companyId })),
    check: async (entry) => {
      const expired = await service.expireDue(new Date(), entry.companyId);
      if (expired.length > 0) logger.info({ companyId: entry.companyId, expired: expired.length }, "secret requests expired");
      const [next] = await service.expiryDeadlines(entry.companyId);
      return next ? { ...next, id: next.companyId } : null;
    },
  }, canRun);
}
