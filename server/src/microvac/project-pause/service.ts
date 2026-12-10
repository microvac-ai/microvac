import { and, asc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { approvals, companies, heartbeatRuns, issues, projects, type Db } from "@paperclipai/db";
import {
  PROJECT_PAUSED_BY_HUMAN_CODE,
  PROJECT_RESUME_APPROVAL_KIND,
  PROJECT_RESUME_BEHAVIOURS,
  PROJECT_RESUME_NOTICE_KIND,
  defaultProjectPausePrefs,
  type ProjectPauseActorType,
  type ProjectResumeBehaviour,
} from "@paperclipai/shared";
import { conflict, HttpError, notFound, unprocessable } from "../../errors.js";
import { logActivity } from "../../services/activity-log.js";
import { writeApprovalChange } from "../../services/approval-work-notifications.js";
import { notifyDeferredExecutionEligibility } from "../../services/deferred-execution-notifications.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../../services/delivery-work-notifications.js";
import { CANCELLABLE_HEARTBEAT_RUN_STATUSES } from "../../services/heartbeat/recovery.js";
import { notifyRunDispatch } from "../../services/run-dispatch-notifications.js";
import { promoteDeferredWorkIntents } from "../../services/work-intent-outbox.js";

/**
 * Manual project pause and snooze (Microvac ADR 0030).
 *
 * A pause writes `pausedAt` and `pauseReason = "manual"` with who set it and
 * an optional note; a snooze adds `resumeAt`. The project status is never
 * touched. Dispatch, routines, issue wake and checkout already refuse work on
 * a paused project, so this service only owns the pause record, the lift, and
 * the snooze deadline.
 */

export interface ProjectPauseActor {
  type: ProjectPauseActorType | "system";
  /** User id, agent id, or "system". */
  id: string;
  /** Run that made the request, for the activity log. */
  runId?: string | null;
}

export interface ProjectPauseDeps {
  /** Cancels one run; the route passes the heartbeat service's `cancelRun`. */
  cancelRun?: (runId: string, reason: string) => Promise<unknown>;
}

type ProjectRow = typeof projects.$inferSelect;

/** Why an agent may not lift a pause a person set (ADR 0030). */
export class ProjectPausedByHumanError extends HttpError {
  constructor(projectName: string) {
    super(
      403,
      `Project "${projectName}" was paused by a person; an agent cannot lift that pause. `
        + "Post a reopen request instead (POST /api/projects/:id/reopen-request with a reason, "
        + "or `paperclipai project reopen-request`): the project resumes when the board approves it.",
      { code: PROJECT_PAUSED_BY_HUMAN_CODE },
    );
  }
}

/** Ids of the company's manually paused or snoozed projects (ADR 0030). */
export async function manuallyPausedProjectIds(db: Db, companyId: string): Promise<Set<string>> {
  const rows = await db.select({ id: projects.id }).from(projects).where(and(
    eq(projects.companyId, companyId), isNotNull(projects.pausedAt), eq(projects.pauseReason, "manual"),
  ));
  return new Set(rows.map((row) => row.id));
}

export function isManuallyPaused(project: Pick<ProjectRow, "pausedAt" | "pauseReason">) {
  return project.pausedAt !== null && project.pauseReason === "manual";
}

function readBehaviour(value: unknown): ProjectResumeBehaviour | null {
  return typeof value === "string" && (PROJECT_RESUME_BEHAVIOURS as readonly string[]).includes(value)
    ? (value as ProjectResumeBehaviour)
    : null;
}

function activityActor(actor: ProjectPauseActor) {
  return {
    actorType: actor.type,
    actorId: actor.id,
    agentId: actor.type === "agent" ? actor.id : null,
    runId: actor.runId ?? null,
  } as const;
}

export function projectPauseService(db: Db, deps: ProjectPauseDeps = {}) {
  async function load(projectId: string) {
    const [row] = await db.select().from(projects).where(eq(projects.id, projectId));
    if (!row) throw notFound("Project not found");
    return row;
  }

  /** An agent may change or lift a manual pause only when an agent set it. */
  function assertAgentMayChange(project: ProjectRow, actor: ProjectPauseActor) {
    if (actor.type !== "agent" || !isManuallyPaused(project)) return;
    if (project.pausedByActorType === "user") throw new ProjectPausedByHumanError(project.name);
  }

  async function activeRunIds(project: ProjectRow) {
    const effectiveProjectId = sql<string | null>`coalesce(${heartbeatRuns.contextSnapshot} ->> 'projectId', ${issues.projectId}::text)`;
    const rows = await db
      .selectDistinct({ id: heartbeatRuns.id })
      .from(heartbeatRuns)
      .leftJoin(issues, and(eq(issues.companyId, project.companyId), sql`${issues.id}::text = ${heartbeatRuns.contextSnapshot} ->> 'issueId'`))
      .where(and(
        eq(heartbeatRuns.companyId, project.companyId),
        sql`${heartbeatRuns.status} in (${sql.join(CANCELLABLE_HEARTBEAT_RUN_STATUSES.map((status) => sql`${status}`), sql`, `)})`,
        sql`${effectiveProjectId} = ${project.id}`,
      ));
    return rows.map((row) => row.id);
  }

  async function stopRuns(project: ProjectRow) {
    if (!deps.cancelRun) return [];
    const runIds = await activeRunIds(project);
    for (const runId of runIds) {
      await deps.cancelRun(runId, `Project "${project.name}" was paused`).catch(() => undefined);
    }
    return runIds;
  }

  async function setPause(
    projectId: string,
    actor: ProjectPauseActor,
    input: { resumeAt: Date | null; resumeBehaviour: ProjectResumeBehaviour | null; note: string | null; stopActiveRuns: boolean },
  ) {
    if (actor.type === "system") throw unprocessable("A pause needs a user or an agent");
    const now = new Date();
    if (input.resumeAt && input.resumeAt.getTime() <= now.getTime()) {
      throw unprocessable("The resume date must be in the future");
    }
    const existing = await load(projectId);
    assertAgentMayChange(existing, actor);
    const project = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      // Same order as the budget pause: queue admission first, then the row.
      await notifyRunDispatch(txDb, { companyId: existing.companyId });
      await notifyDeferredExecutionEligibility(txDb, { companyId: existing.companyId });
      if (input.resumeAt) await notifyDeliveryWork(txDb, DELIVERY_QUEUES.microvacProjectSnoozeResume, existing.companyId);
      const [row] = await tx.update(projects).set({
        // A manual pause takes over a budget pause: raising the budget must
        // not lift it (budgets.ts only lifts `pause_reason = budget`).
        pauseReason: "manual",
        pausedAt: now,
        resumeAt: input.resumeAt,
        resumeBehaviour: input.resumeAt ? input.resumeBehaviour : null,
        pausedByActorType: actor.type,
        pausedByActorId: actor.id,
        pauseNote: input.note,
        updatedAt: now,
      }).where(eq(projects.id, projectId)).returning();
      return row!;
    });
    const stoppedRunIds = input.stopActiveRuns ? await stopRuns(project) : [];
    await logActivity(db, {
      companyId: project.companyId,
      ...activityActor(actor),
      action: input.resumeAt ? "project.snoozed" : "project.paused",
      entityType: "project",
      entityId: project.id,
      details: {
        name: project.name,
        note: input.note,
        resumeAt: input.resumeAt?.toISOString() ?? null,
        resumeBehaviour: project.resumeBehaviour,
        previousPauseReason: existing.pauseReason,
        stopActiveRuns: input.stopActiveRuns,
        stoppedRunCount: stoppedRunIds.length,
      },
    });
    return { project, stoppedRunIds };
  }

  /**
   * Lifts a manual pause. Returns null when the project is not manually
   * paused any more (someone resumed it meanwhile), so callers stay idempotent.
   */
  async function liftPause(projectId: string, actor: ProjectPauseActor, source: "manual" | "snooze" | "approval" | "task") {
    const now = new Date();
    const lifted = await db.transaction(async (tx) => {
      const txDb = tx as unknown as Db;
      const [row] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
      if (!row) throw notFound("Project not found");
      if (!isManuallyPaused(row)) return null;
      assertAgentMayChange(row, actor);
      // Same as lifting a budget pause (budgets.ts): release held work, then
      // let every task of the company be dispatched again.
      await promoteDeferredWorkIntents(txDb, { companyId: row.companyId, trigger: "pause_lifted" });
      await notifyRunDispatch(txDb, { companyId: row.companyId, everyTask: true });
      await notifyDeferredExecutionEligibility(txDb, { companyId: row.companyId });
      const [project] = await tx.update(projects).set({
        pauseReason: null,
        pausedAt: null,
        resumeAt: null,
        resumeBehaviour: null,
        pausedByActorType: null,
        pausedByActorId: null,
        pauseNote: null,
        updatedAt: now,
      }).where(and(eq(projects.id, projectId), eq(projects.pauseReason, "manual"))).returning();
      return project ? { before: row, project } : null;
    });
    if (!lifted) return null;
    await logActivity(db, {
      companyId: lifted.project.companyId,
      ...activityActor(actor),
      action: "project.resumed",
      entityType: "project",
      entityId: lifted.project.id,
      details: {
        name: lifted.project.name,
        source,
        pausedAt: lifted.before.pausedAt?.toISOString() ?? null,
        pausedByActorType: lifted.before.pausedByActorType,
        pausedByActorId: lifted.before.pausedByActorId,
        note: lifted.before.pauseNote,
      },
    });
    return lifted.project;
  }

  async function companyResumeBehaviour(companyId: string): Promise<ProjectResumeBehaviour> {
    const [row] = await db.select({ prefs: companies.projectPausePrefs }).from(companies).where(eq(companies.id, companyId));
    return readBehaviour(row?.prefs?.resumeBehaviour) ?? defaultProjectPausePrefs().resumeBehaviour;
  }

  async function hasPendingResumeCard(project: ProjectRow) {
    const [row] = await db.select({ id: approvals.id }).from(approvals).where(and(
      eq(approvals.companyId, project.companyId),
      eq(approvals.status, "pending"),
      sql`${approvals.payload} ->> 'kind' = ${PROJECT_RESUME_APPROVAL_KIND}`,
      sql`${approvals.payload} ->> 'projectId' = ${project.id}`,
    )).limit(1);
    return Boolean(row);
  }

  async function insertCard(companyId: string, payload: Record<string, unknown>, requestedByAgentId: string | null = null) {
    const [approval] = await writeApprovalChange(db, companyId, (tx) => tx.insert(approvals).values({
      companyId,
      type: "request_board_approval",
      requestedByAgentId,
      payload,
    }).returning());
    return approval!;
  }

  /** Decision card « Resume project X? »; approving it resumes the project. */
  async function askToResume(project: ProjectRow, reason: string, requestedByAgentId: string | null = null) {
    if (await hasPendingResumeCard(project)) return null;
    return insertCard(project.companyId, {
      kind: PROJECT_RESUME_APPROVAL_KIND,
      projectId: project.id,
      title: `Resume project ${project.name}?`,
      summary: reason,
      nextActionOnApproval: `Project ${project.name} resumes: its agents wake up and new work starts again.`,
      source: "project_pause",
    }, requestedByAgentId);
  }

  async function handleDueSnooze(project: ProjectRow) {
    const behaviour = readBehaviour(project.resumeBehaviour) ?? await companyResumeBehaviour(project.companyId);
    const system: ProjectPauseActor = { type: "system", id: "system" };
    if (behaviour === "ask") {
      // The project stays paused until someone answers; the date is spent so
      // the card is asked once.
      await db.update(projects).set({ resumeAt: null, updatedAt: new Date() })
        .where(and(eq(projects.id, project.id), eq(projects.pauseReason, "manual")));
      const card = await askToResume(project, `The snooze of project ${project.name} ended on ${project.resumeAt?.toISOString().slice(0, 10)}.`);
      await logActivity(db, {
        companyId: project.companyId, actorType: "system", actorId: "system",
        action: "project.snooze_ended", entityType: "project", entityId: project.id,
        details: { name: project.name, resumeBehaviour: behaviour, approvalId: card?.id ?? null },
      });
      return { projectId: project.id, behaviour, resumed: false };
    }
    const resumed = await liftPause(project.id, system, "snooze");
    if (resumed && behaviour === "resume_notify") {
      await insertCard(project.companyId, {
        kind: PROJECT_RESUME_NOTICE_KIND,
        projectId: project.id,
        title: `Project ${project.name} resumed`,
        summary: `The snooze of project ${project.name} ended: its agents wake up and new work starts again. Approve or dismiss this card to clear it.`,
        source: "project_pause",
      });
    }
    return { projectId: project.id, behaviour, resumed: Boolean(resumed) };
  }

  return {
    load,

    pause(projectId: string, actor: ProjectPauseActor, input: { note?: string | null; stopActiveRuns?: boolean }) {
      return setPause(projectId, actor, {
        resumeAt: null, resumeBehaviour: null, note: input.note?.trim() || null, stopActiveRuns: input.stopActiveRuns === true,
      });
    },

    snooze(projectId: string, actor: ProjectPauseActor, input: {
      resumeAt: Date; resumeBehaviour?: ProjectResumeBehaviour | null; note?: string | null; stopActiveRuns?: boolean;
    }) {
      return setPause(projectId, actor, {
        resumeAt: input.resumeAt,
        resumeBehaviour: input.resumeBehaviour ?? null,
        note: input.note?.trim() || null,
        stopActiveRuns: input.stopActiveRuns === true,
      });
    },

    async resume(projectId: string, actor: ProjectPauseActor) {
      const existing = await load(projectId);
      if (!isManuallyPaused(existing)) {
        throw conflict(existing.pausedAt
          ? "This project is held by its budget; raise or lift the budget to resume it."
          : "This project is not paused.");
      }
      const project = await liftPause(projectId, actor, "manual");
      if (!project) throw conflict("This project is not paused.");
      return project;
    },

    /**
     * « Reactivate the project » when a person creates or assigns a task.
     * No-op unless the project is manually paused; a budget hold stays.
     */
    reactivateForTask(projectId: string, userId: string) {
      return liftPause(projectId, { type: "user", id: userId }, "task");
    },

    /** Approval of a « Resume project X? » card (snooze end or reopen request). */
    resumeFromApproval(projectId: string, userId: string) {
      return liftPause(projectId, { type: "user", id: userId }, "approval");
    },

    async askToResume(projectId: string, reason: string, requestedByAgentId: string | null = null) {
      const project = await load(projectId);
      const approval = await askToResume(project, reason, requestedByAgentId);
      if (approval && requestedByAgentId) {
        await logActivity(db, {
          companyId: project.companyId, actorType: "agent", actorId: requestedByAgentId, agentId: requestedByAgentId,
          action: "project.reopen_requested", entityType: "project", entityId: project.id,
          details: { name: project.name, reason, approvalId: approval.id },
        });
      }
      return approval;
    },

    /** Earliest snooze end per company, for the deadline worker. */
    async snoozeDeadlines(companyId?: string) {
      const rows = await db.select({
        companyId: projects.companyId,
        at: sql<string | Date>`min(${projects.resumeAt})`,
      }).from(projects).where(and(
        isNotNull(projects.resumeAt),
        eq(projects.pauseReason, "manual"),
        ...(companyId ? [eq(projects.companyId, companyId)] : []),
      )).groupBy(projects.companyId);
      return rows.map((row) => ({ companyId: row.companyId, dueAt: new Date(row.at).getTime() }));
    },

    /** Applies the resume behaviour of every snooze due at `now`, also those missed while the server was down. */
    async resumeDue(now = new Date(), companyId?: string) {
      const due = await db.select().from(projects).where(and(
        isNotNull(projects.resumeAt),
        lte(projects.resumeAt, now),
        eq(projects.pauseReason, "manual"),
        ...(companyId ? [eq(projects.companyId, companyId)] : []),
      )).orderBy(asc(projects.resumeAt)).limit(100);
      const handled = [];
      for (const project of due) handled.push(await handleDueSnooze(project));
      return handled;
    },
  };
}
