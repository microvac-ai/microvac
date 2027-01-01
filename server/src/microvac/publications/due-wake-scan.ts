import { issues, publications, type Db } from "@paperclipai/db";
import { and, eq } from "drizzle-orm";
import { logger } from "../../middleware/logger.js";
import type { createDeliveryWorkCoordinator } from "../../services/delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "../../services/delivery-work-notifications.js";
import { registerScopedDeadlineWork } from "../../services/scoped-deadline-work.js";
import { publicationsActive, publicationsService } from "./port.js";
import { buildPublicationDueWakeIssue } from "./due-wake.js";

type Entry = { id: string; companyId: string; dueAt: number };

/**
 * Periodic cross-company scan that gives a "scheduled" Publications V1
 * publication a real wake issue once its `scheduledAt` is reached (MON-1788,
 * tranche 2 / MON-1792). Gated on the `publications` plugin (MON-1838): the
 * scan never runs while it is off, same as the routes answering 404.
 *
 * The scan owns no notion of "due" of its own: every read goes through
 * `publicationsService(db).listDue`/`listAllDue` (single source of truth),
 * and every write is the pure `buildPublicationDueWakeIssue` builder inserted
 * with `onConflictDoNothing` against `issues_active_publication_due_wake_uq`,
 * so a publication already carrying an open wake issue never gets a second
 * one. Reconstruction runs every `scanIntervalMs` (default 60s), which is
 * also how a scan missed while the server was down gets caught up on the
 * next one: nothing here is ever abandoned, only re-discovered.
 */
export function registerPublicationsDueWakeScan(
  coordinator: ReturnType<typeof createDeliveryWorkCoordinator>,
  db: Db,
  canRun: () => boolean,
  scanIntervalMs = 60_000,
) {
  const service = publicationsService(db);

  async function insertWakeIssue(txDb: Db, publication: Awaited<ReturnType<typeof service.listDue>>[number]) {
    const wakeIssue = buildPublicationDueWakeIssue(publication);
    if (!wakeIssue) return false;
    const [inserted] = await txDb.insert(issues).values(wakeIssue).onConflictDoNothing().returning({ id: issues.id });
    if (inserted) logger.info({ companyId: publication.companyId, publicationId: publication.id, issueId: inserted.id },
      "publication due: real wake issue created");
    return Boolean(inserted);
  }

  return registerScopedDeadlineWork<Entry, string>(coordinator, {
    queue: DELIVERY_QUEUES.microvacPublicationDueWake,
    batchSize: 50,
    minimumPassIntervalMs: 0,
    reconstructionIntervalMs: scanIntervalMs,
    decodeScope: (hint) => (hint === "*" ? undefined : hint),
    matches: (entry, companyId?: string) => companyId === undefined || entry.companyId === companyId,
    load: async (companyId?: string) => {
      const due = companyId ? await service.listDue(companyId) : await service.listAllDue();
      return due.filter((publication) => buildPublicationDueWakeIssue(publication) !== null)
        .map((publication) => ({ id: publication.id, companyId: publication.companyId, dueAt: publication.scheduledAt!.getTime() }));
    },
    check: async (entry) => {
      // Re-read the publication fresh: it may have been sent, rescheduled, or
      // cancelled since `load()` ran this pass.
      await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        await txDb.select({ id: publications.id }).from(publications)
          .where(and(eq(publications.id, entry.id), eq(publications.companyId, entry.companyId))).for("update");
        const [publication] = (await publicationsService(txDb).listDue(entry.companyId)).filter((row) => row.id === entry.id);
        if (publication) await insertWakeIssue(txDb, publication);
      });
      // One-shot: the next reconstruction pass (scanIntervalMs) re-discovers
      // this publication through listDue/listAllDue if it is still due, and
      // the unique index keeps a repeat insert a no-op.
      return null;
    },
  }, () => canRun() && publicationsActive());
}
