import type { Context, Fiber } from "@deepseek-ai/cordis";
// `Entry` type only; module augmentation side effect declares `Fiber.entry`
// and `Context.loader`, both read by `verifiedEntryName` below.
import type { Entry } from "@deepseek-ai/cordis-plugin-loader";
import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { publications, publicationVerdicts } from "@paperclipai/db";
import {
  applyStagedContentWrite,
  approveStage,
  cancelPublication,
  CONTENT_STAGE_OUTCOMES,
  createContentStagePublication,
  currentReviewStage,
  InvalidContentStageTransitionError,
  isContentStagePublicationType,
  isPublicationVerdictDecision,
  nextUnapprovedStage,
  planSend,
  recordStageOutcome,
  reopenRejected,
  restorePublication,
  rejectCurrentStage,
  reworkCurrentStage,
  submitForReview,
  type ContentStageApprovals,
  type ContentStageOutcome,
  type ContentStagePublicationType,
  type ContentStageState,
  type ContentStageStatus,
  type PublicationStageId,
  type PublicationVerdictDecision,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../../errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../../services/activity-log.js";
import { logger } from "../../middleware/logger.js";
import {
  ensureAuthorTask,
  lotKeyOf,
  resolveEffectiveAuthor,
  wakeAuthorTaskAssignee,
  type PublicationAuthorTaskWakeDeps,
} from "./author-task.js";

/**
 * Publications service (MON-1676, plan of MON-1545; cut over from
 * Publications V1 to the ADR 0042 content-stage model in MON-2104), the
 * server side of the `publications` plugin's backend gating (MON-1838, ADR
 * 0037, following the `taskRoutingPort` pattern: MON-1837 lets a bundled
 * plugin open a port that starts and stops with it, and the business logic
 * — direct database access, transactions, optimistic locking — stays here
 * rather than moving into the plugin package, since it is not swappable
 * third-party logic). Owns every write to the `publications` table: this is
 * the only place status, stageApprovals or version are computed. Callers
 * (routes) never compute or pass guarded state; they pass the
 * client-provided fields (type, content) and an expected version, and read
 * back what the guard in
 * packages/shared/src/microvac/publication-content-stages.ts decided.
 *
 * Concurrency: every mutation is a single `UPDATE ... WHERE version =
 * :expectedVersion` inside the same transaction as its `logActivity` entry
 * (pattern: decision-retention.ts archive/revive). A publication is locked
 * with `for("update")` before its guard runs so two concurrent requests
 * never compute the next state from the same stale row — this is also what
 * makes two simultaneous verdicts on the same version resolve to exactly
 * one winner and one 409 (ADR 0042 acceptance criterion, exercised in
 * routes.test.ts).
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
   * server/src/routes/authz.ts (`req.actor.type === "board"`). Verdicts
   * (approve/rework/reject/reopen) and planning a send are reserved to this
   * class of actor (ADR 0042: "reserved to a human actor").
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
   * end to end through the predecessor of `plan`).
   */
  isHuman: boolean;
};

export interface Publication {
  id: string;
  companyId: string;
  type: ContentStagePublicationType;
  status: ContentStageStatus;
  stageApprovals: ContentStageApprovals;
  content: Record<string, unknown>;
  scheduledAt: Date | null;
  proposedAt: Date | null;
  requestedScheduledAt: Date | null;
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

/** One row of the append-only `publication_verdicts` log (ADR 0042 "Verdicts", MON-2103). */
export interface PublicationVerdict {
  id: string;
  companyId: string;
  publicationId: string;
  stage: PublicationStageId;
  publicationVersion: number;
  decision: PublicationVerdictDecision;
  comment: string | null;
  contentSnapshot: Record<string, unknown>;
  actorType: "user" | "agent";
  actorUserId: string | null;
  actorAgentId: string | null;
  runId: string | null;
  createdAt: Date;
}

function toVerdict(row: typeof publicationVerdicts.$inferSelect): PublicationVerdict {
  return {
    id: row.id,
    companyId: row.companyId,
    publicationId: row.publicationId,
    stage: row.stage,
    publicationVersion: row.publicationVersion,
    decision: row.decision,
    comment: row.comment ?? null,
    contentSnapshot: row.contentSnapshot ?? {},
    actorType: row.actorType,
    actorUserId: row.actorUserId ?? null,
    actorAgentId: row.actorAgentId ?? null,
    runId: row.runId ?? null,
    createdAt: row.createdAt,
  };
}

function toPublication(row: typeof publications.$inferSelect): Publication {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type,
    status: row.status,
    stageApprovals: row.stageApprovals ?? {},
    content: row.content ?? {},
    scheduledAt: row.scheduledAt ?? null,
    proposedAt: row.proposedAt ?? null,
    requestedScheduledAt: row.status === "scheduled" && row.requestedScheduledAt && row.requestedScheduledAt.getTime() > Date.now() ? row.requestedScheduledAt : null,
    outcomeLink: row.outcomeLink ?? null,
    version: row.version,
    createdByAgentId: row.createdByAgentId ?? null,
    createdByUserId: row.createdByUserId ?? null,
    createdByRunId: row.createdByRunId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function guardedState(row: typeof publications.$inferSelect): ContentStageState {
  return { type: row.type, status: row.status, stageApprovals: row.stageApprovals ?? {} };
}

function transitionError(err: unknown): never {
  if (err instanceof InvalidContentStageTransitionError) {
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

export type BulkDecision = {
  id: string;
  expectedVersion: number;
  decision: PublicationVerdictDecision;
  comment?: string | null;
};

/** Resolves one verdict decision against a guarded state, returning the stage it judged alongside the next state. Pure — no I/O — so `recordVerdict` can keep its transaction free of branching on decision kind beyond this one call. */
function resolveVerdict(state: ContentStageState, decision: PublicationVerdictDecision): { stage: PublicationStageId; next: ContentStageState } {
  switch (decision) {
    case "approve": {
      const stage = currentReviewStage(state);
      if (!stage) throw new InvalidContentStageTransitionError(`Cannot approve: publication is at status "${state.status}", not under stage review`);
      return { stage, next: approveStage(state, stage) };
    }
    case "rework": {
      const stage = currentReviewStage(state);
      const next = reworkCurrentStage(state);
      return { stage: stage as PublicationStageId, next };
    }
    case "reject": {
      const stage = currentReviewStage(state);
      const next = rejectCurrentStage(state);
      return { stage: stage as PublicationStageId, next };
    }
    case "reopen": {
      const stage = nextUnapprovedStage(state);
      const next = reopenRejected(state);
      if (!stage) throw new InvalidContentStageTransitionError("Cannot reopen: could not determine which stage to resume");
      return { stage, next };
    }
  }
}

export function publicationsService(db: Db, deps: { authorTaskWake?: PublicationAuthorTaskWakeDeps } = {}) {
  async function get(companyId: string, id: string): Promise<Publication | null> {
    const [row] = await db.select().from(publications).where(and(eq(publications.id, id), eq(publications.companyId, companyId)));
    return row ? toPublication(row) : null;
  }

  async function list(companyId: string): Promise<Publication[]> {
    const rows = await db.select().from(publications).where(eq(publications.companyId, companyId));
    return rows.map(toPublication);
  }

  /** Reads the append-only verdict log for one publication, oldest first (ADR 0042 "Verdicts", MON-2103). */
  async function listVerdicts(companyId: string, publicationId: string): Promise<PublicationVerdict[]> {
    const rows = await db
      .select()
      .from(publicationVerdicts)
      .where(and(eq(publicationVerdicts.companyId, companyId), eq(publicationVerdicts.publicationId, publicationId)))
      .orderBy(publicationVerdicts.createdAt);
    return rows.map(toVerdict);
  }

  async function create(input: {
    companyId: string;
    type: string;
    content?: Record<string, unknown>;
    actor: PublicationMutationActor;
  }): Promise<Publication> {
    if (!isContentStagePublicationType(input.type)) throw badRequest(`Unknown publication type "${input.type}"`);
    const state = createContentStagePublication(input.type);
    const postCommitPublications: ActivityPublication[] = [];
    const created = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.insert(publications).values({
        companyId: input.companyId,
        type: state.type,
        status: state.status,
        stageApprovals: state.stageApprovals,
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

  /** Single guarded transition, locked and version-checked in one transaction. `apply` reads the raw row (not just the guarded state) so a transition like `submit` can inspect `content` for a blank stage field. */
  async function transition(input: {
    companyId: string;
    id: string;
    expectedVersion: number;
    actor: PublicationMutationActor;
    action: string;
    apply: (row: typeof publications.$inferSelect) => ContentStageState;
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
      let next: ContentStageState;
      try {
        next = input.apply(row);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        stageApprovals: next.stageApprovals,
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
    return transition({
      ...input,
      action: "publication.validation_started",
      apply: (row) => submitForReview(guardedState(row), row.content ?? {}),
    });
  }

  /**
   * Records one verdict (ADR 0042 "Verdicts", MON-2103): approve, rework,
   * reject or reopen. Reserved to a human actor (ticket requirement, same
   * guard class as planning a send), enforced here so no other call path —
   * including `bulkDecide` — can bypass it. A comment is required for
   * rework/reject, refused by the server otherwise; optional for approve
   * and reopen. The verdict row is written in the same transaction as the
   * publication's own update: both commit or both roll back together.
   */
  async function recordVerdict(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor;
    decision: PublicationVerdictDecision; comment?: string | null;
  }): Promise<Publication> {
    if (!input.actor.isHuman) {
      throw forbidden("Publication verdicts are reserved to a human actor, distinct from an agent's own work", { code: "publication_verdict_requires_human" });
    }
    const comment = input.comment?.trim() || null;
    if ((input.decision === "rework" || input.decision === "reject") && !comment) {
      throw badRequest(`A comment is required to ${input.decision} a publication`, { code: "publication_verdict_comment_required" });
    }
    const postCommitPublications: ActivityPublication[] = [];
    const authorTaskWakes: { issueId: string; authorAgentId: string | null }[] = [];
    const updatedPublication = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      let resolved: { stage: PublicationStageId; next: ContentStageState };
      try {
        resolved = resolveVerdict(guardedState(row), input.decision);
      } catch (err) {
        transitionError(err);
      }
      const { stage, next } = resolved;
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        stageApprovals: next.stageApprovals,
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
      await txDb.insert(publicationVerdicts).values({
        companyId: input.companyId,
        publicationId: input.id,
        stage,
        publicationVersion: row.version,
        decision: input.decision,
        comment,
        contentSnapshot: row.content ?? {},
        actorType: input.actor.actorType,
        actorUserId: input.actor.userId,
        actorAgentId: input.actor.agentId,
        runId: input.actor.runId,
      });
      // ADR 0042 "Waking the author" (MON-2098): a rework, a reopen, or an
      // approve with a next stage to produce leaves the publication
      // in_production — that is exactly when the author needs a task. A
      // reject, or an approve with no next stage (send_authorization),
      // creates none (acceptance criterion). Same transaction as the
      // verdict: a verdict is never lost (ADR 0042). The real wake itself
      // (MON-2099 review) only fires once the transaction has actually
      // committed (`authorTaskWakes`, flushed below), and only when this
      // call created the task rather than folding into an already-open one.
      if (next.status === "in_production") {
        const content = (updated.content ?? {}) as Record<string, unknown>;
        const lotKey = lotKeyOf(content);
        if (lotKey) {
          const authorAgentId = await resolveEffectiveAuthor(txDb, input.companyId, {
            createdByAgentId: updated.createdByAgentId,
            content,
          });
          const task = await ensureAuthorTask(txDb, input.companyId, lotKey, authorAgentId);
          if (task?.created) authorTaskWakes.push({ issueId: task.issueId, authorAgentId });
        }
      }
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId,
        action: `publication.verdict_${input.decision}`,
        entityId: input.id,
        details: { stage, decision: input.decision, comment, fromStatus: row.status, toStatus: next.status },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    for (const wake of authorTaskWakes) {
      wakeAuthorTaskAssignee(deps.authorTaskWake, input.companyId, wake.issueId, wake.authorAgentId);
    }
    return updatedPublication;
  }

  async function recordPublicationOutcome(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; outcome: string; link?: string | null;
  }): Promise<Publication> {
    const outcome = input.outcome as ContentStageOutcome;
    if (!(CONTENT_STAGE_OUTCOMES as readonly string[]).includes(outcome)) throw badRequest(`Unknown outcome "${input.outcome}"`);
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
      let next: ContentStageState;
      try {
        next = recordStageOutcome(guardedState(row), outcome, link);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        stageApprovals: next.stageApprovals,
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
   * Plans the send (ADR 0042: "the one human action that authorizes
   * sending and stores the date, atomically" — replaces Publications V1's
   * two-step authorize-send then schedule). Reserved to a human actor, same
   * guard class as a verdict. Only valid once every stage is approved
   * (`status === "send_authorization"`).
   */
  async function planPublicationSend(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; scheduledAt: Date;
  }): Promise<Publication> {
    if (!input.actor.isHuman) {
      throw forbidden("Planning a send is reserved to a human actor, distinct from stage review", { code: "publication_plan_requires_human" });
    }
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
      let next: ContentStageState;
      try {
        next = planSend(guardedState(row), input.scheduledAt);
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status,
        stageApprovals: next.stageApprovals,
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
        action: "publication.planned",
        entityId: input.id,
        details: { scheduledAt: input.scheduledAt.toISOString(), fromStatus: row.status, toStatus: next.status },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return updatedPublication;
  }

  async function changeCancellation(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; cancel: boolean;
  }): Promise<Publication> {
    if (!input.actor.isHuman) throw forbidden("Cancellation and restoration are reserved to a human actor", { code: "publication_cancellation_requires_human" });
    const postCommitPublications: ActivityPublication[] = [];
    const result = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId))).for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      let next: ContentStageState;
      try {
        next = input.cancel ? cancelPublication(guardedState(row)) : restorePublication(guardedState(row));
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        status: next.status, stageApprovals: next.stageApprovals,
        scheduledAt: null, proposedAt: null, requestedScheduledAt: null,
        version: row.version + 1, updatedAt: new Date(),
      }).where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId), eq(publications.version, input.expectedVersion))).returning();
      if (!updated) throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId, entityId: input.id,
        action: input.cancel ? "publication.cancelled" : "publication.restored",
        details: { fromStatus: row.status, toStatus: next.status },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return result;
  }

  async function proposeDate(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; proposedAt: Date;
  }): Promise<Publication> {
    if (input.actor.isHuman || input.actor.actorType !== "agent" || !input.actor.agentId) {
      throw forbidden("Only the author agent may propose a date", { code: "publication_proposal_requires_author" });
    }
    if (!Number.isFinite(input.proposedAt.getTime())) throw badRequest("Invalid proposed date");
    const postCommitPublications: ActivityPublication[] = [];
    const result = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId)))
        .for("update");
      if (!row) throw notFound("Publication not found");
      if (row.createdByAgentId !== input.actor.agentId) {
        throw forbidden("Only the author agent may propose a date", { code: "publication_proposal_requires_author" });
      }
      if (row.version !== input.expectedVersion) {
        throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      }
      if (!["draft", "in_production", "rejected", "text_review", "media_review", "storyboard_review", "send_authorization"].includes(row.status)) {
        throw forbidden("Cannot propose a date after planning", { code: "publication_proposal_invalid_status" });
      }
      const [updated] = await txDb.update(publications).set({
        proposedAt: input.proposedAt, version: row.version + 1, updatedAt: new Date(),
      }).where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId), eq(publications.version, input.expectedVersion))).returning();
      if (!updated) throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId, action: "publication.date_proposed", entityId: input.id,
        details: { proposedAt: input.proposedAt.toISOString() },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return result;
  }

  /** Reschedule a planned send; earlier agent dates remain requests (ADR 0042). */
  async function setScheduledDate(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; scheduledAt: Date;
  }): Promise<Publication> {
    if (!input.actor.isHuman && (input.actor.actorType !== "agent" || !input.actor.agentId)) {
      throw forbidden("Only an agent or human may reschedule a publication");
    }
    if (!Number.isFinite(input.scheduledAt.getTime())) throw badRequest("Invalid scheduled date");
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
      if (row.status !== "scheduled") {
        throw unprocessable(`Cannot reschedule: publication is at status "${row.status}", expected "scheduled"`, { code: "invalid_publication_transition" });
      }
      const currentDate = row.scheduledAt ?? row.proposedAt;
      if (!input.actor.isHuman && !currentDate) {
        throw forbidden("An agent cannot set the first planned date", { code: "publication_plan_requires_human" });
      }
      const isAdvanceRequest = !input.actor.isHuman && input.scheduledAt.getTime() < currentDate!.getTime();
      const [updated] = await txDb.update(publications).set({
        ...(isAdvanceRequest
          ? { requestedScheduledAt: input.scheduledAt }
          : { scheduledAt: input.scheduledAt, ...(input.actor.isHuman ? { requestedScheduledAt: null } : {}) }),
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
        action: isAdvanceRequest ? "publication.advance_requested" : "publication.scheduled_date_set",
        entityId: input.id,
        details: isAdvanceRequest ? { requestedScheduledAt: input.scheduledAt.toISOString() } : { scheduledAt: input.scheduledAt.toISOString() },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return updatedPublication;
  }

  async function decideAdvance(input: {
    companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; accept: boolean;
  }): Promise<Publication> {
    if (!input.actor.isHuman) throw forbidden("Advance decisions are reserved to a human actor", { code: "publication_advance_requires_human" });
    const postCommitPublications: ActivityPublication[] = [];
    const result = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await txDb.select().from(publications)
        .where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId))).for("update");
      if (!row) throw notFound("Publication not found");
      if (row.version !== input.expectedVersion) throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      if (row.status !== "scheduled" || !row.requestedScheduledAt || row.requestedScheduledAt.getTime() <= Date.now()) {
        throw unprocessable("No pending advance request", { code: "publication_advance_not_pending" });
      }
      const [updated] = await txDb.update(publications).set({
        ...(input.accept ? { scheduledAt: row.requestedScheduledAt } : {}),
        requestedScheduledAt: null, version: row.version + 1, updatedAt: new Date(),
      }).where(and(eq(publications.id, input.id), eq(publications.companyId, input.companyId), eq(publications.version, input.expectedVersion))).returning();
      if (!updated) throw conflict("Publication version changed. Read the current version before retrying.", { code: "publication_version_conflict" });
      await recordActivity(txDb, input.actor, {
        companyId: input.companyId, entityId: input.id,
        action: input.accept ? "publication.advance_accepted" : "publication.advance_declined",
        details: { requestedScheduledAt: row.requestedScheduledAt.toISOString() },
      }, postCommitPublications);
      return toPublication(updated);
    });
    publishPostCommit(postCommitPublications);
    return result;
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

  /**
   * Direct-edit retouche mode (plan decision 5, acceptance criterion
   * "retouche directe"): merges the stored content (never drops a field the
   * write does not name — `lotKey`/`postId`/`sourceIssue` and any other
   * field survive untouched) and applies `applyStagedContentWrite` (ADR
   * 0042 acceptance criterion: writing the field of the current stage keeps
   * earlier approvals; writing the field of an already-approved stage
   * resets that stage and the later ones). Refused after a terminal
   * outcome. Locked and version-checked like every other mutation.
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
      let next: ContentStageState;
      try {
        next = applyStagedContentWrite(guardedState(row), Object.keys(input.content));
      } catch (err) {
        transitionError(err);
      }
      const [updated] = await txDb.update(publications).set({
        content: { ...row.content, ...input.content },
        status: next.status,
        stageApprovals: next.stageApprovals,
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
   * Bulk decisions (ADR 0042 "Verdicts", MON-2103): approve, rework, reject
   * or reopen several publications in one call, applying the exact same
   * `recordVerdict` — including the human-only guard and the comment
   * requirement — so this call path can never diverge from the single-item
   * routes. Exact duplicate publication ids within the same batch are
   * rejected (per-item, without touching the row) rather than applied
   * twice.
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
        if (!isPublicationVerdictDecision(decision.decision)) throw badRequest(`Unknown verdict decision "${decision.decision}"`);
        const updated = await recordVerdict({
          companyId: input.companyId,
          id: decision.id,
          expectedVersion: decision.expectedVersion,
          actor: input.actor,
          decision: decision.decision,
          comment: decision.comment,
        });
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
    listVerdicts,
    create,
    startValidation: startPublicationValidation,
    approve: (input: { companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; comment?: string | null }) =>
      recordVerdict({ ...input, decision: "approve" }),
    rework: (input: { companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; comment?: string | null }) =>
      recordVerdict({ ...input, decision: "rework" }),
    reject: (input: { companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; comment?: string | null }) =>
      recordVerdict({ ...input, decision: "reject" }),
    reopen: (input: { companyId: string; id: string; expectedVersion: number; actor: PublicationMutationActor; comment?: string | null }) =>
      recordVerdict({ ...input, decision: "reopen" }),
    plan: planPublicationSend,
    changeCancellation,
    recordOutcome: recordPublicationOutcome,
    updateContent: updatePublicationContent,
    proposeDate,
    setScheduledDate,
    decideAdvance,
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
 * Module specifier the Cordis loader must have imported to create the caller's
 * fiber for it to be trusted with `publicationsPort` (MON-1945, MON-1983,
 * MON-1984). This is `packages/microvac-publications`'s package name, the
 * same specifier `BUNDLED_PLUGINS`/`microvac.yml` use (`bundled-plugins.ts`,
 * `kernel/start.ts`), resolved through `resolveBundledPlugins()` to the real
 * `packages/microvac-publications/src/index.js`.
 */
const TRUSTED_PLUGIN_NAME = "@microvac/plugin-publications";

/**
 * The Cordis loader entry that caused `owner`'s fiber (or the nearest
 * ancestor fiber with one) to exist, if any — mirrors
 * `Loader.locate()` (`@deepseek-ai/cordis-plugin-loader` `index.ts`), but
 * returns the `Entry` object itself rather than only its id, since
 * `verifiedEntryName` below needs the object to run its identity check.
 *
 * `Fiber.entry` is written exactly once, by the loader's own
 * `internal/plugin` listener: `if (fiber.parent[Entry.key] && !fiber.entry)
 * fiber.entry = fiber.parent[Entry.key]`. `Entry.key` is
 * `Symbol.for("cordis.entry")` (`config/entry.ts`) — a *global* symbol
 * registry key, not a module-private one. Any plugin running in the same
 * process can read the same symbol and set it on a context it controls
 * (`ctx.extend({ [Symbol.for("cordis.entry")]: { options: { name: "..." } }
 * }).plugin(child)`), handing its child fiber a forged object this listener
 * accepts as `fiber.entry` without ever involving the real `Loader` (MON-1988
 * verdict, reproduced in `authority.test.ts`). Reading `entry.options.name`
 * off that object, as the previous revision did, therefore trusts a value
 * the attacker placed there itself — the walk found *an* entry-shaped
 * object, not proof the loader's own `EntryTree` created it.
 */
function loaderEntry(owner: Context): { entry: Entry; fiber: Fiber } | undefined {
  let fiber = owner.fiber;
  for (;;) {
    if (fiber.entry) return { entry: fiber.entry, fiber };
    const parentFiber = fiber.parent.fiber;
    if (parentFiber === fiber) return undefined;
    fiber = parentFiber;
  }
}

/**
 * The module specifier the kernel's own Cordis `Loader` actually imported to
 * produce `owner`'s fiber, verified against the loader's own `EntryTree` by
 * object identity — not merely trusting whatever `Entry`-shaped object the
 * fiber chain walk in `loaderEntry` turns up (MON-1988: that object is
 * forgeable via the global `Symbol.for("cordis.entry")` key, independently of
 * `options.name`).
 *
 * `Context.loader` is the one `Loader` instance for the whole tree
 * (`ctx.reflect.provide("loader", this, ...)` in the loader's constructor);
 * `loader.resolve(id)` looks an entry up *in the tree the loader itself
 * maintains* and returns the tree's own `Entry` object for that id, never a
 * caller-supplied one. A forged object can declare any `id` and any
 * `options.name` it likes, but it cannot make `loader.resolve()` hand back a
 * reference to itself: `resolve()` always returns the tree's real entry (or
 * throws/returns undefined), so `resolved === entry` only holds when `entry`
 * *is* that real, loader-owned object. This closes the forgery the identity
 * check previously missed: the previous `loaderEntryName` reads `fiber.entry`
 * off the chain walk and trusts its `.options.name` directly, which is
 * exactly the field MON-1988's reproduction (`ctx.extend({ [Symbol.for(
 * "cordis.entry")]: { options: { name: TRUSTED_PLUGIN_NAME } } })`) forges.
 *
 * Still an in-process guarantee, not a cryptographic one: it proves the
 * caller's fiber is the one the kernel's own `Loader` created for the trusted
 * specifier, not what `resolveBundledPlugins()` resolved that specifier to on
 * disk (documented, accepted limit, MON-1983/MON-1988).
 *
 * Tree membership alone is not enough (MON-1993 NO-GO): `Loader`/`EntryTree`
 * expose `entries()` publicly, and `owner.get("loader")` — already required
 * above to resolve by id — hands any plugin that same instance. An attacker
 * does not need to forge an `Entry`; it can fetch the *real*, loader-owned
 * `Entry` of the trusted plugin and replay it on its own fiber
 * (`ctx.extend({ [Entry.key]: realEntry }).plugin(attacker)`). The loader's
 * `internal/plugin` listener then sets *the attacker's own* fresh fiber's
 * `.entry` to `realEntry` (`fiber.entry = fiber.parent[Entry.key]`), and
 * `loader.resolve(realEntry.id) === realEntry` still holds — the identity
 * check above only proves the `Entry` object is the tree's own, not that
 * *this* fiber is the one the loader created for it.
 *
 * Closing it needs the reverse link, checked on the exact fiber `loaderEntry`
 * found `.entry` set on (not necessarily `owner.fiber` itself, when a nested
 * effect of the trusted plugin opens the port — the chain walk already
 * handles that): a fresh fiber's `.parent` is the `Context` passed into
 * `Registry.plugin()` (`new Fiber(this.ctx, ...)`, `registry.ts`), and for
 * the entry that *this specific fiber* belongs to, that is `entry.ctx` itself
 * — the very context `Entry._init()` calls `.registry.plugin()` on
 * (`this.fiber = this.ctx.registry.plugin(plugin, ...)`). `entry.ctx` cannot
 * be reached by reference from outside the loader: an attacker's
 * `ctx.extend({ [Entry.key]: realEntry })` produces a *new* context carrying
 * the same `Entry.key` value but never equal, by reference, to `realEntry
 * .ctx` — so `fiber.parent === entry.ctx` holds only for the fiber the
 * loader itself created for that entry. This check intentionally does not
 * use `Entry.fiber`: that field is assigned only *after*
 * `ctx.registry.plugin()` returns, which is after the plugin's own apply
 * runs when it activates synchronously during its own `FIBER_STATE_LOADING`
 * startup (MON-1949/MON-1983), so comparing against it would reject the
 * genuine plugin's own synchronous activation.
 *
 * Even that reverse link is not enough on its own (MON-1996 NO-GO): `Entry
 * .ctx` is a public class field (`cordis-plugin-loader` `entry.ts`), not
 * `#ctx`, so any plugin holding the real, already-loaded `Entry` (again via
 * `owner.get("loader").entries()`) can skip forging a context altogether and
 * call `realEntry.ctx.registry.plugin(attacker)` directly. That produces a
 * *second* fiber whose `.parent` genuinely *is* `entry.ctx` — the identity
 * check above cannot tell it apart from the one `Entry._init()` itself
 * created, because both satisfy it by construction. The only remaining
 * difference is which fiber `Entry._init()` actually recorded: once the
 * entry has finished its own boot, `entry.fiber` is that one real fiber. A
 * later, independent call through `entry.ctx.registry.plugin()` yields a
 * *different* `Fiber` instance.
 *
 * Comparing `fiber !== entry.fiber` by reference does not hold even for the
 * genuine call: `Context` getters run every read through `getTraceable`
 * (`utils.ts`), so `owner.fiber` (read through the fiber chain walk above)
 * and `entry.fiber` (read directly off the `Entry`) can be two different
 * wrapper objects for the exact same underlying `Fiber`. `Fiber.uid` is a
 * plain number assigned once at construction and is `null` only once
 * disposed (`fiber.ts`), unaffected by which wrapper read it through, so it
 * is the identity check that survives the proxying: two reads of the one
 * real fiber always agree on `uid`, and a second, independently created
 * fiber never does. The check was skipped (previous revision) while
 * `entry.fiber` was unset or its `uid` was already `null`, meant to cover
 * only the one legitimate call in progress — the entry's own first boot, or
 * a reload's brief window between the old fiber's disposal and `Entry
 * ._init()` reassigning `entry.fiber` to the new one.
 *
 * That `uid === null` test does not actually bound the window to the
 * reload itself (MON-2004 NO-GO): `update()` disables an entry by disposing
 * its fiber and returning (`entry.ts`, `if (this.disabled) { await this
 * .fiber?.dispose(); return }`) without ever reassigning `entry.fiber` —
 * that disposed fiber, `uid === null`, stays `entry.fiber` for as long as
 * the entry *remains* disabled, not only for the instant of the transition.
 * Disabling a publications plugin and leaving it off is ordinary operation,
 * not a race to win, so the identity check stayed skipped for that entire
 * duration and MON-1996's direct `realEntry.ctx.registry.plugin(attacker)`
 * replay worked again against a disabled entry.
 *
 * `Entry._initTask` draws a correct, but wider than it may look, line
 * instead: `init()` assigns it (`this._initTask ??= this._init()`)
 * synchronously, before `_init()`'s body ever yields, and clears it only in
 * `init()`'s `finally`, once that one call to `_init()` has fully returned.
 * That is NOT only the instant of the synchronous `ctx.registry.plugin()`
 * call: `_init()` (`cordis-plugin-loader` `entry.ts`) first `await`s the
 * module import, then `await`s `_patchContext([])` — a `waterfall` that
 * lets third-party listeners run arbitrary async code — and only then calls
 * `ctx.registry.plugin()` synchronously. `_initTask` stays defined across
 * that whole async stretch (first boot, with `entry.fiber` still unset, or
 * a reload, with `entry.fiber` still pointing at the previous disposed
 * fiber), so the `entry._initTask === undefined` branch below is skipped —
 * and with it the fiber-identity check — for that entire import+patchContext
 * window, not merely for the plugin's own synchronous `apply()` (MON-2014,
 * reserve from the MON-2005 review: not a regression, `verifiedEntryName`
 * already skipped the check whenever `entry.fiber` was unset or disposed;
 * this only widens *when* that can happen to include import/patchContext on
 * top of `apply()`, still bounded to one entry's own boot or reload, and
 * still requires the attacker to already hold that entry's real `ctx`, as
 * MON-1996/MON-1993 above do). Outside that window the entry is at rest,
 * booted or disabled, and the only trusted fiber is the live one
 * `entry.fiber` already names.
 */
function verifiedEntryName(owner: Context): string | undefined {
  const found = loaderEntry(owner);
  if (!found) return undefined;
  const { entry, fiber } = found;
  // `owner.loader` throws "cannot get property \"loader\" without inject"
  // unless the caller declared `inject: ["loader"]` — which neither the
  // trusted plugin nor an impostor is required to do. `ctx.get(name)` reads
  // the same reflect store without that requirement, returning `undefined`
  // when the service is absent instead of throwing (same pattern as every
  // optional-service read elsewhere in this codebase).
  const loader = owner.get("loader");
  if (!loader) return undefined;
  let resolved: Entry | undefined;
  try {
    resolved = loader.resolve(entry.id);
  } catch {
    return undefined;
  }
  if (resolved !== entry) return undefined;
  if (fiber.parent !== entry.ctx) return undefined;
  // `entry._initTask` (`_` field, `@deepseek-ai/cordis-plugin-loader`
  // `entry.ts`) is internal, undocumented API, pinned here like
  // `FIBER_STATE_LOADING` below: bumping `@deepseek-ai/cordis-plugin-loader`
  // in `server/package.json` must re-check that `Entry` still has this
  // exact field, assigned synchronously in `init()` and cleared only in its
  // `finally`, before trusting it again.
  // Only skip the fiber-identity check while this entry's own `_init()` call
  // is genuinely in flight (see doc above) — not merely because the entry is
  // currently disabled and at rest, which also leaves `entry.fiber.uid`
  // `null` (MON-2004). "In flight" spans the async import + `_patchContext`
  // waterfall ahead of the synchronous `apply()`, not only that last step
  // (MON-2014, documented residual, not a new gap).
  if (entry._initTask === undefined) {
    if (!entry.fiber || entry.fiber.uid === null || fiber.uid !== entry.fiber.uid) return undefined;
  }
  return entry.options.name;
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
 * The `publicationsPort` factory `microvacPorts` declares (MON-1837). Any
 * plugin that injects `microvacPorts` can call `open("publicationsPort")`;
 * without an identity check here, that plugin would get the same
 * `activate()` capability as the real Publications plugin and could forge
 * activation or a stale deactivation for it (MON-1945). Refuse every caller
 * except the one plugin this port exists for.
 *
 * The identity check below is `verifiedEntryName()`, not `owner.fiber.name`
 * nor a bare fiber-chain walk: `Fiber.name` is copied straight from whatever
 * the loaded plugin declares itself to be, so it is self-asserted, not a
 * provenance guarantee — an impostor can simply declare itself
 * `"@microvac/plugin-publications"` too (MON-1949), including synchronously
 * during its own startup, before the loading-state check below can tell it
 * apart from the real plugin booting (MON-1983 reproduced this bypass).
 * `verifiedEntryName()` reads the specifier the kernel's own Cordis loader
 * actually imported to create the caller's fiber, confirmed by object
 * identity against the loader's own `EntryTree` — not only "some object
 * shaped like an entry reachable from this fiber", which is forgeable
 * through the global `Symbol.for("cordis.entry")` key the loader's
 * `internal/plugin` listener reads without otherwise validating (MON-1988).
 */
export function publicationsPort(): (owner: Context) => { activate(): () => void } {
  return (owner) => {
    const entryName = verifiedEntryName(owner);
    if (entryName !== TRUSTED_PLUGIN_NAME) {
      throw new Error(
        `Microvac port "publicationsPort" refused caller "${owner.fiber.name}" ` +
          `(Cordis loader entry "${entryName ?? "none"}"): only a plugin the loader ` +
          `resolved from "${TRUSTED_PLUGIN_NAME}" may open it`,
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
