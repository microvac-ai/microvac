import type { Context } from "@deepseek-ai/cordis";
import { and, eq, inArray } from "drizzle-orm";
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
