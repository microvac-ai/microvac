import type { Context } from "@deepseek-ai/cordis";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { publications } from "@paperclipai/db";
import {
  approvePhase,
  authorizeSend,
  createPublication,
  InvalidPublicationTransitionError,
  isPublicationType,
  isPublicationValidationPhase,
  markContentChanged,
  proposeScheduledDate,
  recordOutcome,
  requestRework,
  startValidation,
  type PublicationOutcome,
  type PublicationPhaseApprovals,
  type PublicationState,
  type PublicationStatus,
  type PublicationType,
  type PublicationValidationPhase,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../../errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../../services/activity-log.js";
import { logger } from "../../middleware/logger.js";

/**
 * Publications V1 service (MON-1676, plan of MON-1545), the server side of
 * the `publications` plugin's backend gating (MON-1838, ADR 0037, following
 * the `taskRoutingPort` pattern: MON-1837 lets a bundled plugin open a port
 * that starts and stops with it, and the business logic — direct database
 * access, transactions, optimistic locking — stays here rather than moving
 * into the plugin package, since it is not swappable third-party logic).
 * Owns every write to the `publications` table: this is the only place
 * status, phaseApprovals or version are computed. Callers (routes) never
 * compute or pass guarded state; they pass the client-provided fields (type,
 * content) and an expected version, and read back what the guard in
 * packages/shared/src/microvac/publications.ts decided.
 *
 * Concurrency: every mutation is a single `UPDATE ... WHERE version =
 * :expectedVersion` inside the same transaction as its `logActivity` entry
 * (pattern: decision-retention.ts archive/revive). A publication is locked
 * with `for("update")` before its guard runs so two concurrent requests
 * never compute the next state from the same stale row.
 *
 * Activation: `publicationsActive()` reports whether the `publications`
 * plugin is currently running; the routes (`./routes.js`) answer 404 while
 * it is off, and the due-wake scan (`./due-wake-scan.js`) skips its scan.
 * `activatePublications()` is called once, by the plugin's own host face
 * (`packages/microvac-publications/src/index.js`), in the Cordis context it
 * opens its port in — never by the kernel directly.
 */

export type PublicationMutationActor = {
  actorType: "agent" | "user";
  actorId: string;
  agentId: string | null;
  userId: string | null;
  runId: string | null;
  agentApiKeyId: string | null;
  responsibleUserId: string | null;
  /**
   * Whether this actor is a human, board-authenticated session (not an agent
   * run), per the deployment-mode-corrected actor classification in
   * server/src/routes/authz.ts (`req.actor.type === "board"`). Send
   * authorization is reserved to this class of actor (ticket requirement:
   * distinct from editorial validation, no connector, no actual send).
   *
   * MON-1677 verified the `local_trusted` deployment-mode semantics this
   * depends on: with no login, `actorMiddleware` only grants a bearer-less
   * request implicit board access when
   * `localAgentProcessBoundary.grantsImplicitBoard` (server/src/middleware/
   * local-agent-process-boundary.ts) classifies the calling OS process as
   * not an agent run; an agent-run process calling this API directly,
   * without its own agent key, is downgraded to `{ type: "none" }` and
   * rejected, never elevated to "human". See
   * local-agent-process-boundary.test.ts (process-spawning unit coverage)
   * and send-authorization-local-trusted.test.ts (this guarantee exercised
   * end to end through `authorize-send`).
   */
  isHuman: boolean;
};

export interface Publication {
  id: string;
  companyId: string;
  type: PublicationType;
  status: PublicationStatus;
  phaseApprovals: PublicationPhaseApprovals;
  content: Record<string, unknown>;
  scheduledAt: Date | null;
  outcomeLink: string | null;
  version: number;
  createdByAgentId: string | null;
  createdByUserId: string | null;
  createdByRunId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PublicationItemResult<T> =
  | { ok: true; id: string; publication: T }
  | { ok: false; id: string; error: string; code: string };

function toPublication(row: typeof publications.$inferSelect): Publication {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type,
    status: row.status,
    phaseApprovals: row.phaseApprovals ?? {},
    content: row.content ?? {},
    scheduledAt: row.scheduledAt ?? null,
    outcomeLink: row.outcomeLink ?? null,
    version: row.version,
    createdByAgentId: row.createdByAgentId ?? null,
    createdByUserId: row.createdByUserId ?? null,
    createdByRunId: row.createdByRunId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function guardedState(row: typeof publications.$inferSelect): PublicationState {
  return { type: row.type, status: row.status, phaseApprovals: row.phaseApprovals ?? {} };
}

function transitionError(err: unknown): never {
  if (err instanceof InvalidPublicationTransitionError) {
    throw unprocessable(err.message, { code: "invalid_publication_transition" });
  }
  throw err;
}

/**
 * Logs the activity row and its audit action inside the caller's open
 * transaction (locked row + version check + status write + audit all
 * commit or roll back together), but only *buffers* the live-event /
 * plugin-event publication in `postCommitPublications` instead of firing
 * it immediately: `logActivity`'s default (no buffer) calls
 * `publishActivity` synchronously from inside the DB transaction, so a
 * subscriber could observe a publication status change that a later
 * statement in the same transaction still rolls back (cycle-3 review
 * finding, docs/microvac/publications-transaction-port.md). Every
 * transactional mutation below passes its own array here and flushes it
 * with `publishPostCommit` only after `db.transaction` has resolved.
 */
async function recordActivity(
  db: Db,
  actor: PublicationMutationActor,
  input: { companyId: string; action: string; entityId: string; details?: Record<string, unknown> },
  postCommitPublications: ActivityPublication[],
) {
  await logActivity(db, {
    companyId: input.companyId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    agentId: actor.agentId,
    runId: actor.runId,
    agentApiKeyId: actor.agentApiKeyId,
    responsibleUserIdOverride: actor.responsibleUserId,
    action: input.action,
    entityType: "publication",
    entityId: input.entityId,
    details: input.details ?? null,
  }, postCommitPublications);
}

/**
 * Flushes a transaction's buffered publications once its `db.transaction`
 * call has already resolved (the row, version and audit entry are durably
 * committed at this point). A publish failure here must never be reported
 * as a mutation failure or retried into a second attempt against the
 * already-committed row — it is logged and swallowed, exactly like the
 * `github-connection-events.ts` post-commit flush this mirrors.
 */
function publishPostCommit(postCommitPublications: ActivityPublication[]) {
  for (const publication of postCommitPublications) {
    try {
      publishActivity(publication);
    } catch (err) {
      logger.warn({ err }, "publications: post-commit activity publish failed");
    }
  }
}

export type BulkDecision =
  | { id: string; expectedVersion: number; decision: "approve"; phase: string }
  | { id: string; expectedVersion: number; decision: "rework"; affectedPhases: string[] };

export function publicationsService(db: Db) {
  async function get(companyId: string, id: string): Promise<Publication | null> {
    const [row] = await db.select().from(publications).where(and(eq(publications.id, id), eq(publications.companyId, companyId)));
    return row ? toPublication(row) : null;
  }

  async function list(companyId: string): Promise<Publication[]> {
    const rows = await db.select().from(publications).where(eq(publications.companyId, companyId));
    return rows.map(toPublication);
  }

  async function create(input: {
    companyId: string;
    type: string;
    content?: Record<string, unknown>;
    actor: PublicationMutationActor;
  }): Promise<Publication> {
    if (!isPublicationType(input.type)) throw badRequest(`Unknown publication type "${input.type}"`);
    const state = createPublication(input.type);
    const postCommitPublications: ActivityPublication[] = [];
    const created = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.insert(publications).values({
        companyId: input.companyId,
        type: state.type,
        status: state.status,
        phaseApprovals: state.phaseApprovals,
        content: input.content ?? {},
        createdByAgentId: input.actor.agentId,
        createdByUserId: input.actor.userId,
        createdByRunId: input.actor.runId,
      }).returning();
      if (!row) throw new Error("Publication insert returned no row");
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.created",
        entityId: row.id,
        details: { type: state.type },
      }, postCommitPublications);
      return toPublication(row);
    });
    publishPostCommit(postCommitPublications);
    return created;
  }

  /** Single guarded transition, locked and version-checked in one transaction. */
  async function transition(input: {
    companyId: string;
    id: string;
    expectedVersion: number;
    actor: PublicationMutationActor;
    action: string;
    apply: (state: PublicationState) => PublicationState;
    details?: Record<string, unknown>;
  }): Promise<Publication> {
    const postCommitPublications: ActivityPublication[] = [];
    const updatedPublication = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let next: PublicationState;
      try {
        next = input.apply(guardedState(row));
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        phaseApprovals: next.phaseApprovals,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: input.action,
        entityId: input.id,
        details: { ...input.details, fromStatus: row.status, toStatus: next.status },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return updatedPublication;
  }

  async function startPublicationValidation(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
  }) {
    return transition({ ...input, action: "publication.validation_started", apply: startValidation });
  }

  async function approvePublicationPhase(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; phase: string;
  }) {
    if (!isPublicationValidationPhase(input.phase)) throw badRequest(`Unknown validation phase "${input.phase}"`);
    const phase = input.phase;
    return transition({
      ...input,
      action: "publication.phase_approved",
      apply: (state) => approvePhase(state, phase),
      details: { phase },
    });
  }

  /**
   * Send authorization (ticket requirement): reserved to a human actor,
   * distinct from editorial validation. No connector is invoked here or
   * anywhere else in this tranche; this only flips the guarded status.
   */
  async function authorizePublicationSend(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
  }) {
    if (!input.actor.isHuman) {
      throw forbidden("Send authorization is reserved to a human actor, distinct from editorial validation", { code: "publication_send_authorization_requires_human" });
    }
    return transition({ ...input, action: "publication.send_authorized", apply: authorizeSend });
  }

  async function recordPublicationOutcome(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; outcome: string; link?: string | null;
  }): Promise<Publication> {
    const outcome = input.outcome as PublicationOutcome;
    if (!["published", "to_verify", "failed"].includes(outcome)) throw badRequest(`Unknown outcome "${input.outcome}"`);
    const link = input.link ?? null;
    const postCommitPublications: ActivityPublication[] = [];
    const updatedPublication = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let next: PublicationState;
      try {
        next = recordOutcome(guardedState(row), outcome, link);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        phaseApprovals: next.phaseApprovals,
        outcomeLink: outcome === "published" ? link : null,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.outcome_recorded",
        entityId: input.id,
        details: { outcome, link, fromStatus: row.status, toStatus: next.status },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return updatedPublication;
  }

  /**
   * Proposes or changes the send date (ticket acceptance criterion: "date
   * proposée par l'agent et modifiable"). Any actor (agent or human) may
   * call this; only the guard-enforced status ("scheduled") gates it. Never
   * clears a past date on its own — a missed deadline is caught up by
   * calling this again with a new date, never silently abandoned.
   */
  async function setScheduledDate(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; scheduledAt: Date;
  }): Promise<Publication> {
    const postCommitPublications: ActivityPublication[] = [];
    const updatedPublication = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      try {
        proposeScheduledDate(guardedState(row), input.scheduledAt);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        scheduledAt: input.scheduledAt,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.scheduled_date_set",
        entityId: input.id,
        details: { scheduledAt: input.scheduledAt.toISOString() },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return updatedPublication;
  }

  /** Rows shared by `listDue` and `listAllDue`: every "scheduled" publication,
   * company-scoped or not. The due-date comparison itself stays in one place
   * (below), so the two read paths can never diverge on what "due" means. */
  async function scheduledRows(companyId?: string) {
    return db.select().from(publications).where(
      companyId ? and(eq(publications.companyId, companyId), eq(publications.status, "scheduled"))
        : eq(publications.status, "scheduled"),
    );
  }

  /** Every scheduled publication whose send date has passed (ticket acceptance criterion: "échéance manquée rattrapée, pas abandonnée" — this is the read path a wake/catch-up mechanism scans). */
  async function listDue(companyId: string, now: Date = new Date()): Promise<Publication[]> {
    const rows = await scheduledRows(companyId);
    return rows.filter((row) => row.scheduledAt !== null && row.scheduledAt.getTime() <= now.getTime()).map(toPublication);
  }

  /**
   * `listDue` across every company, for the periodic cross-company wake scan
   * (MON-1792): the single source of truth for "due" stays in `scheduledRows`
   * plus the same comparison `listDue` uses, so this is never a second,
   * divergent definition of "due" — only a wider read of it.
   */
  async function listAllDue(now: Date = new Date()): Promise<Publication[]> {
    const rows = await scheduledRows();
    return rows.filter((row) => row.scheduledAt !== null && row.scheduledAt.getTime() <= now.getTime()).map(toPublication);
  }

  async function markPublicationContentChanged(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
  }) {
    return transition({ ...input, action: "publication.content_changed", apply: markContentChanged });
  }

  /**
   * Direct-edit retouche mode (plan decision 5, acceptance criterion "retouche
   * directe"): replaces the stored content and, per plan decision 11, applies
   * the same `markContentChanged` guard mark-content-changed does (draft
   * content edits do not move status; content changed after any phase was
   * already approved resets every approval and sends the publication back to
   * its type's first validation phase; edits are refused after a terminal
   * outcome). Locked and version-checked like every other mutation.
   */
  async function updatePublicationContent(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; content: Record<string, unknown>;
  }): Promise<Publication> {
    const postCommitPublications: ActivityPublication[] = [];
    const updatedPublication = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let next: PublicationState;
      try {
        next = markContentChanged(guardedState(row));
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        content: input.content,
        status: next.status,
        phaseApprovals: next.phaseApprovals,
        version: row.version + 1,
        updatedAt: new Date(),
      }).where(and(
        eq(publications.id, input.id),
        eq(publications.companyId, input.companyId),
        eq(publications.version, input.expectedVersion),
      )).returning();
      if (!updated) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: "publication.content_updated",
        entityId: input.id,
        details: { fromStatus: row.status, toStatus: next.status },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return updatedPublication;
  }

  async function requestPublicationRework(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; affectedPhases: string[];
  }) {
    const invalid = input.affectedPhases.filter((phase) => !isPublicationValidationPhase(phase));
    if (invalid.length > 0) throw badRequest(`Unknown validation phase(s): ${invalid.join(", ")}`);
    const affectedPhases = input.affectedPhases as PublicationValidationPhase[];
    return transition({
      ...input,
      action: "publication.rework_requested",
      apply: (state) => requestRework(state, affectedPhases),
      details: { affectedPhases },
    });
  }

  /** Bulk creation: each item created independently; per-item results, so one bad item does not fail the batch. */
  async function bulkCreate(input: {
    companyId: string;
    items: Array<{ type: string; content?: Record<string, unknown> }>;
    actor: PublicationMutationActor;
  }): Promise<PublicationItemResult<Publication>[]> {
    const results: PublicationItemResult<Publication>[] = [];
    for (const [index, item] of input.items.entries()) {
      const id = `#${index}`;
      try {
        const created = await create({ companyId: input.companyId, type: item.type, content: item.content, actor: input.actor });
        results.push({ ok: true, id, publication: created });
      } catch (err) {
        const httpError = err as { message?: string; status?: number };
        results.push({ ok: false, id, error: httpError.message ?? "Creation failed", code: httpError.status === 400 ? "invalid_publication_type" : "creation_failed" });
      }
    }
    return results;
  }

  /**
   * Bulk decisions: approve or rework several publications in one call.
   * Exact duplicate publication ids within the same batch are rejected
   * (per-item, without touching the row) rather than applied twice.
   */
  async function bulkDecide(input: {
    companyId: string;
    decisions: BulkDecision[];
    actor: PublicationMutationActor;
  }): Promise<PublicationItemResult<Publication>[]> {
    const seen = new Set<string>();
    const results: PublicationItemResult<Publication>[] = [];
    for (const decision of input.decisions) {
      if (seen.has(decision.id)) {
        results.push({ ok: false, id: decision.id, error: "Duplicate publication id in the same batch", code: "duplicate_in_batch" });
        continue;
      }
      seen.add(decision.id);
      try {
        const updated = decision.decision === "approve"
          ? await approvePublicationPhase({ companyId: input.companyId, id: decision.id, expectedVersion: decision.expectedVersion, actor: input.actor, phase: decision.phase })
          : await requestPublicationRework({ companyId: input.companyId, id: decision.id, expectedVersion: decision.expectedVersion, actor: input.actor, affectedPhases: decision.affectedPhases });
        results.push({ ok: true, id: decision.id, publication: updated });
      } catch (err) {
        const httpError = err as { message?: string; status?: number; details?: { code?: string } };
        results.push({
          ok: false,
          id: decision.id,
          error: httpError.message ?? "Decision failed",
          code: httpError.details?.code ?? (httpError.status === 404 ? "not_found" : httpError.status === 409 ? "version_conflict" : "decision_failed"),
        });
      }
    }
    return results;
  }

  return {
    get,
    list,
    create,
    startValidation: startPublicationValidation,
    approvePhase: approvePublicationPhase,
    authorizeSend: authorizePublicationSend,
    recordOutcome: recordPublicationOutcome,
    markContentChanged: markPublicationContentChanged,
    updateContent: updatePublicationContent,
    requestRework: requestPublicationRework,
    setScheduledDate,
    listDue,
    listAllDue,
    bulkCreate,
    bulkDecide,
  };
}

export type PublicationsService = ReturnType<typeof publicationsService>;

/**
 * Activation toggle (MON-1838): true only while the `publications` plugin
 * runs. The routes answer 404 and the due-wake scan skips its pass while
 * this is false, exactly as `activeSalesDesk` gates the sales routes.
 */
let active: symbol | null = null;

/** Whether the `publications` plugin is currently running. */
export function publicationsActive(): boolean {
  return active !== null;
}

/** Marks the plugin running until the returned function is called (its Cordis effect). */
export function activatePublications(): () => void {
  const activation = Symbol("publications");
  active = activation;
  return () => {
    if (active === activation) active = null;
  };
}

/**
 * The module specifier that resolves to `@microvac/plugin-publications`'s
 * own `apply` callback (MON-1945, MON-1983, MON-1984, MON-2014). Only the
 * exact function the Cordis `RegistryService` set as `fiber.runtime.callback`
 * for a trusted fiber may be trusted, never `fiber.name` (self-asserted,
 * forgeable, MON-1949/MON-1983) nor any `Loader`/`EntryTree` bookkeeping
 * (`entry.ctx`/`entry.fiber`/`Entry.key`, all forgeable or replayable from
 * inside the same process, MON-1988/MON-1993/MON-1996/MON-2004/MON-2014:
 * every one of those lets an attacker's fiber inherit an `Entry`'s identity
 * during or after the trusted entry's own boot, without ever touching the
 * one thing it cannot fake — which plugin object was actually passed to
 * `registry.plugin()`).
 */
const TRUSTED_PLUGIN_NAME = "@microvac/plugin-publications";

/**
 * Resolves `TRUSTED_PLUGIN_NAME`'s own `apply` callback through the kernel's
 * own Cordis `loader`, so `publicationsPort` can compare it against
 * `fiber.runtime.callback` later. This must go through `loader.import()`
 * itself — never a static `import` declaration or a bare dynamic `import()`
 * expression in this module — because this codebase's test runner (Vitest,
 * confirmed empirically while building this fix) keeps a statically or
 * dynamically imported module in a *different* module graph from the one
 * `Loader`'s own `tree.import()` resolves into: the two would never compare
 * equal even for the genuine plugin, which would make the real plugin's own
 * activation fail closed. `loader.import()` is the loader's own resolution
 * path — calling it ourselves returns, by construction, the exact object
 * identity the genuine plugin's fiber will carry, matching whether
 * `kernel/start.ts` calls it in production or a test calls it directly
 * against a real `Loader` instance.
 *
 * Residual, not closed here (MON-2083, module-version limit the ticket asks
 * to surface rather than paper over): this assumes `loader.import()` always
 * resolves `TRUSTED_PLUGIN_NAME` to the one file
 * `packages/microvac-publications/src/index.js` publishes under that
 * specifier. A node_modules layout with a second, divergent copy under the
 * same specifier (a version-pinning scheme the bundled-plugin resolve hook
 * does not implement today) is not reproduced by any test here; it would
 * fail closed (the genuine plugin refused), never open (a forged plugin
 * accepted), since the two resolutions would then simply disagree.
 */
export async function resolveTrustedPublicationsApply(loader: {
  import(name: string): Promise<unknown>;
  unwrapExports(exports: unknown): unknown;
}): Promise<unknown> {
  const moduleNamespace = await loader.import(TRUSTED_PLUGIN_NAME);
  const plugin = loader.unwrapExports(moduleNamespace) as { apply?: unknown };
  if (typeof plugin?.apply !== "function") {
    throw new Error(`Microvac port "publicationsPort" could not resolve "${TRUSTED_PLUGIN_NAME}"'s own "apply" callback`);
  }
  return plugin.apply;
}

/**
 * `Fiber.state` numeric value for `FiberState.LOADING` — "the plugin
 * callback is running" (MON-1949, `@deepseek-ai/cordis` `fiber.d.ts`).
 * `FiberState` is declared `const enum`, and this repo's `isolatedModules`
 * forbids importing a const enum as a value from another module, so the
 * number is inlined here instead of the symbolic name. It is pinned to the
 * exact `@deepseek-ai/cordis` version in `server/package.json`; bumping that
 * dependency must re-check `FiberState`'s declared order
 * (`PENDING=0, LOADING=1, ACTIVE=2, FAILED=3, DISPOSED=4, UNLOADING=5`)
 * before trusting this constant again.
 */
const FIBER_STATE_LOADING = 1;

/**
 * The subset of `Entry`/`EntryTree` `publicationsPort` reads to confirm a
 * caller's fiber is the one the `Loader` itself booted for
 * `TRUSTED_PLUGIN_NAME`, not merely a fiber carrying the right callback
 * (MON-2085; see `bootedByTrustedEntry`'s doc below).
 */
interface TrustedEntryLoader {
  entries(): Iterable<{ options: { name: string }; fiber?: { uid?: number | null } }>;
}

/**
 * MON-2085 (independent security review, round 1 of PR #479): checking only
 * `owner.fiber.runtime?.callback === trustedApply` is not enough. Cordis's
 * `RegistryService.plugin()` derives that callback from the plugin object it
 * is handed (`this.resolve(plugin)`), by reference — so any same-process
 * plugin that resolves the trusted module's `apply` the same way
 * `resolveTrustedPublicationsApply()` does (nothing secret about that path)
 * and then calls `ctx.registry.plugin({ apply: thatSameFunction })` itself
 * gets a *different* fiber whose `runtime.callback` nonetheless compares
 * equal, without the real `Entry` for `TRUSTED_PLUGIN_NAME` ever booting it
 * — even if Publications was never installed at all.
 *
 * This closes that gap by requiring the caller's fiber to be the *exact*
 * fiber object the `Loader`'s own `Entry` for `TRUSTED_PLUGIN_NAME` created:
 * `Entry._init()` (`@deepseek-ai/cordis-plugin-loader`) sets `entry.fiber`
 * to whatever `ctx.registry.plugin()` returned for that entry's own import,
 * and each `Fiber` receives a `uid` assigned once, synchronously, from the
 * registry's own counter (`this.uid = parent.registry.counter`) — never
 * settable, forgeable, or reusable from outside Cordis. Matching
 * `owner.fiber.uid` against `entry.fiber.uid` therefore proves this fiber is
 * the one and only fiber booted by that specific `Entry`, not merely a
 * fiber that carries the same callback reference or the same (self-asserted
 * or replayed) `Entry`/context bookkeeping that MON-1988/MON-1993/MON-1996/
 * MON-2004/MON-2014 already showed is forgeable or replayable.
 *
 * `uid` is `null` on a disposed fiber (a disabled or torn-down entry, as in
 * the MON-2004 scenario): comparing against `owner.fiber.uid`, which is
 * always a fresh non-null number while that fiber is still running its own
 * `apply()` (the only place `activate()` can be called, enforced by the
 * `FIBER_STATE_LOADING` check below), means a stale disposed `entry.fiber`
 * can never match a live caller.
 */
function bootedByTrustedEntry(loader: TrustedEntryLoader, fiberUid: number | null | undefined): boolean {
  if (fiberUid === null || fiberUid === undefined) return false;
  for (const entry of loader.entries()) {
    if (entry.options.name === TRUSTED_PLUGIN_NAME && entry.fiber?.uid === fiberUid) return true;
  }
  return false;
}

/**
 * The `publicationsPort` factory `microvacPorts` declares (MON-1837). Any
 * plugin that injects `microvacPorts` can call `open("publicationsPort")`;
 * without an identity check here, that plugin would get the same
 * `activate()` capability as the real Publications plugin and could forge
 * activation or a stale deactivation for it (MON-1945). Refuse every caller
 * except the one plugin this port exists for.
 *
 * `trustedApply` is resolved once at kernel start by
 * `resolveTrustedPublicationsApply()` and passed in here; `loader` is the
 * same root `Loader` instance (captured directly by `kernel/start.ts`, never
 * read off the caller's own context — the caller is never required to
 * `inject: ["loader"]` to be checked). The identity check requires both:
 * `owner.fiber.runtime?.callback === trustedApply` (`Fiber.name` is
 * self-asserted, not a provenance guarantee — an impostor can simply declare
 * itself `"@microvac/plugin-publications"` too, MON-1949, including
 * synchronously during its own startup, MON-1983, or have the `Loader`
 * import it from a different specifier under the same declared name,
 * `authority.test.ts`, "refuses a plugin the loader imported from a
 * different specifier"), *and* `bootedByTrustedEntry(loader, owner.fiber.uid)`
 * (MON-2085: the callback check alone does not prove the `Loader`'s own
 * `Entry` for that name booted this exact fiber — see that function's doc).
 * Together these resist every variant recorded so far: forged or replayed
 * `Entry`/context bookkeeping (MON-1988, MON-1993, MON-1996, MON-2004), the
 * async window between an entry's module import and its synchronous
 * `registry.plugin()` call (MON-2014), and a same-process plugin reusing the
 * trusted callback reference outside any `Entry` at all (MON-2085).
 */
export function publicationsPort(
  trustedApply: unknown,
  loader: TrustedEntryLoader,
): (owner: Context) => { activate(): () => void } {
  return (owner) => {
    if (owner.fiber.runtime?.callback !== trustedApply || !bootedByTrustedEntry(loader, owner.fiber.uid)) {
      throw new Error(
        `Microvac port "publicationsPort" refused caller "${owner.fiber.name}": only the loaded ` +
          `"${TRUSTED_PLUGIN_NAME}" module's own "apply" callback may open it`,
      );
    }
    return {
      activate(): () => void {
        if (owner.fiber.state !== FIBER_STATE_LOADING) {
          throw new Error(
            `Microvac port "publicationsPort" refused activation outside "${TRUSTED_PLUGIN_NAME}"'s own startup: its fiber is not loading`,
          );
        }
        return activatePublications();
      },
    };
  };
}
