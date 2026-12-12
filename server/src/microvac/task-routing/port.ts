import { Service, type Context } from "@deepseek-ai/cordis";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import {
  activityLog,
  agents,
  companies,
  issueComments,
  issueLabels,
  issueThreadInteractions,
  issues,
  labels,
  projects,
  type Db,
} from "@paperclipai/db";
import type { DecisionRequest, DecisionResult } from "@paperclipai/shared";
import { logActivity } from "../../services/activity-log.js";
import { decisionModelService, defineDecisionFeature } from "../../services/decision-models.js";
import { issueService } from "../../services/issues.js";
import { issueThreadInteractionService } from "../../services/issue-thread-interactions.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "../../services/issue-assignment-wakeup.js";
import { subscribeAllCompanyLiveEvents } from "../../services/live-events.js";
import { runSettingsChoice } from "../run-settings-policy.js";
import type { TaskRoutingSettingsStore } from "./settings-store.js";

/**
 * The server side of the `task-routing` plugin (ADR 0016): what the bundled
 * plugin (`packages/microvac-task-routing`) reads and writes, as the Cordis
 * service `taskRoutingPort`. The plugin decides; this port reads tasks,
 * agents and projects, calls the decision model service and applies a
 * routing in one task update followed by the assignee's wake.
 */

declare module "@deepseek-ai/cordis" {
  interface Context {
    taskRoutingPort: TaskRoutingPort;
  }
}

/** The decision model feature task routing calls in the background. */
export const taskRoutingDecision = defineDecisionFeature("tasks.route", { background: true });

export const TASK_ROUTING_ACTOR_ID = "task-routing";
const CARD_KEY_PREFIX = "task-routing:";
const ROUTING_ACTIONS = ["task_routing.applied", "task_routing.hesitated", "task_routing.failed"];
const CLOSED_PROJECT_STATUSES = ["completed", "cancelled"];
const MAX_ANCESTOR_DEPTH = 16;
/** `adapterConfig` keys that make run settings, as `runSettingsChoice` reads them. */
const RUN_SETTINGS_KEYS = ["model", "modelReasoningEffort", "reasoningEffort", "effort", "thinking", "variant"];

export interface RoutingTask {
  id: string;
  companyId: string;
  identifier: string | null;
  title: string;
  description: string | null;
  status: string;
  assigneeAgentId: string | null;
  assigneeUserId: string | null;
  projectId: string | null;
  parentId: string | null;
  originKind: string;
  labels: string[];
  hidden: boolean;
  /** Run settings (model or effort) already on the task, whoever set them: a human, the creating agent, a task mode. */
  runSettingsSetByHuman: boolean;
  /** An agent conversation (chat) rather than a task. */
  conversation: boolean;
  /** The task has started (or a run holds it): its model is no longer chosen. */
  started: boolean;
}

export interface RoutingPatch {
  assigneeAgentId?: string;
  projectId?: string;
  adapterConfig?: Record<string, unknown>;
  /** Run settings chosen for this assignee (MON-1664): not applied if the task changed hands meanwhile. */
  runSettingsFor?: string;
}

/** Which assigned tasks the sweep returns for a model decision (MON-1664). */
export interface EligibleTaskOptions {
  modelForAssigned?: { excludedAgentIds: string[] } | null;
}

export interface RoutingTrace {
  action: string;
  comment: string | null;
  details: Record<string, unknown>;
}

export interface RoutingEvent {
  companyId: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface TaskRoutingDeps {
  heartbeat: IssueAssignmentWakeupDeps;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function effortOf(config: Record<string, unknown>): string | null {
  return runSettingsChoice({ adapterConfig: config })?.effort ?? null;
}

/** The port over a database; `taskRoutingPort` delegates to it once the server attaches one. */
export function databaseTaskRouting(db: Db, store: TaskRoutingSettingsStore, deps: TaskRoutingDeps) {
  const issuesSvc = issueService(db);
  const decisions = decisionModelService(db);

  async function task(companyId: string, issueId: string): Promise<RoutingTask | null> {
    const [row] = await db
      .select({
        id: issues.id,
        companyId: issues.companyId,
        identifier: issues.identifier,
        title: issues.title,
        description: issues.description,
        status: issues.status,
        assigneeAgentId: issues.assigneeAgentId,
        assigneeUserId: issues.assigneeUserId,
        projectId: issues.projectId,
        parentId: issues.parentId,
        originKind: issues.originKind,
        hiddenAt: issues.hiddenAt,
        assigneeAdapterOverrides: issues.assigneeAdapterOverrides,
        conversationAgentId: issues.conversationAgentId,
        scope: issues.scope,
        startedAt: issues.startedAt,
        executionRunId: issues.executionRunId,
      })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)));
    if (!row) return null;
    const labelRows = await db
      .select({ name: labels.name })
      .from(issueLabels)
      .innerJoin(labels, eq(labels.id, issueLabels.labelId))
      .where(and(eq(issueLabels.companyId, companyId), eq(issueLabels.issueId, issueId)));
    const { hiddenAt, assigneeAdapterOverrides, conversationAgentId, scope, startedAt, executionRunId, ...rest } = row;
    return {
      ...rest,
      labels: labelRows.map((label) => label.name),
      hidden: hiddenAt !== null,
      runSettingsSetByHuman: runSettingsChoice(assigneeAdapterOverrides) !== null,
      conversation: conversationAgentId !== null || scope === "chat",
      started: startedAt !== null || executionRunId !== null,
    };
  }

  async function routingLog(companyId: string, issueId: string, actions: string[]) {
    return db
      .select({ action: activityLog.action, details: activityLog.details })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.companyId, companyId),
          eq(activityLog.entityType, "issue"),
          eq(activityLog.entityId, issueId),
          inArray(activityLog.action, actions),
        ),
      )
      .orderBy(desc(activityLog.createdAt))
      .limit(50);
  }

  async function log(companyId: string, issueId: string, action: string, details: Record<string, unknown>) {
    await logActivity(db, {
      companyId,
      actorType: "system",
      actorId: TASK_ROUTING_ACTOR_ID,
      action,
      entityType: "issue",
      entityId: issueId,
      details,
    });
  }

  return {
    subscribe(listener: (event: RoutingEvent) => void) {
      return subscribeAllCompanyLiveEvents((event) =>
        listener({ companyId: event.companyId, type: event.type, payload: isRecord(event.payload) ? event.payload : {} }),
      );
    },

    /** Companies with routing on. An idle server sends no query: with none on, the database is not read. */
    async companies() {
      const enabled = await store.enabledCompanyIds();
      if (enabled.length === 0) return [];
      const rows = await db
        .select({ id: companies.id })
        .from(companies)
        .where(and(inArray(companies.id, enabled), ne(companies.status, "archived")));
      return rows.map((row) => row.id);
    },

    settings: (companyId: string) => store.get(companyId),

    task,

    /**
     * Unassigned `todo` tasks routing may take, oldest first, minus the ones
     * waiting on a routing card. With `modelForAssigned` (MON-1664), also the
     * `todo` tasks assigned to an agent that have no run settings, have not
     * started, are no conversation and were never routed, minus the excluded
     * (pinned-model) agents.
     */
    async eligibleTaskIds(companyId: string, limit: number, options: EligibleTaskOptions = {}) {
      const unassigned = and(isNull(issues.assigneeAgentId), isNull(issues.assigneeUserId));
      const model = options.modelForAssigned;
      const assigned = model
        ? and(
            isNotNull(issues.assigneeAgentId),
            isNull(issues.assigneeUserId),
            model.excludedAgentIds.length > 0 ? notInArray(issues.assigneeAgentId, model.excludedAgentIds) : undefined,
            isNull(issues.conversationAgentId),
            ne(issues.scope, "chat"),
            isNull(issues.startedAt),
            isNull(issues.executionRunId),
            sql`not (${sql.join(
              RUN_SETTINGS_KEYS.map((key) => sql`coalesce(btrim(${issues.assigneeAdapterOverrides} #>> ${`{adapterConfig,${key}}`}::text[]), '') <> ''`),
              sql` or `,
            )})`,
            sql`not exists (
              select 1 from ${activityLog} al
              where al.company_id = ${issues.companyId} and al.entity_type = 'issue'
                and al.entity_id = ${issues.id}::text and al.action like 'task_routing.%'
            )`,
          )
        : undefined;
      const rows = await db
        .select({ id: issues.id })
        .from(issues)
        .where(
          and(
            eq(issues.companyId, companyId),
            eq(issues.status, "todo"),
            assigned ? or(unassigned, assigned) : unassigned,
            isNull(issues.hiddenAt),
            ne(issues.originKind, "routine_execution"),
            sql`not exists (
              select 1 from ${issueLabels} il join ${labels} l on l.id = il.label_id
              where il.issue_id = ${issues.id} and lower(l.name) = 'no-auto-route'
            )`,
            sql`not exists (
              select 1 from ${issueThreadInteractions} iti
              where iti.issue_id = ${issues.id} and iti.status = 'pending'
                and iti.idempotency_key like ${`${CARD_KEY_PREFIX}%`}
            )`,
          ),
        )
        .orderBy(asc(issues.createdAt))
        .limit(limit);
      return rows.map((row) => row.id);
    },

    async ancestorProjectId(companyId: string, issueId: string) {
      let current = await task(companyId, issueId);
      for (let depth = 0; current?.parentId && depth < MAX_ANCESTOR_DEPTH; depth += 1) {
        const [parent] = await db
          .select({ id: issues.id, parentId: issues.parentId, projectId: issues.projectId })
          .from(issues)
          .where(and(eq(issues.companyId, companyId), eq(issues.id, current.parentId)));
        if (!parent) return null;
        if (parent.projectId) return parent.projectId;
        current = { ...current, id: parent.id, parentId: parent.parentId };
      }
      return null;
    },

    /** The agent that last gave the task back (unassigned itself): routing does not send it back. */
    async lastUnassignedAgentId(companyId: string, issueId: string) {
      const rows = await db
        .select({ details: activityLog.details })
        .from(activityLog)
        .where(
          and(
            eq(activityLog.companyId, companyId),
            eq(activityLog.entityType, "issue"),
            eq(activityLog.entityId, issueId),
            eq(activityLog.action, "issue.updated"),
          ),
        )
        .orderBy(desc(activityLog.createdAt))
        .limit(20);
      for (const row of rows) {
        const details = row.details ?? {};
        if (!("assigneeAgentId" in details)) continue;
        if (details.assigneeAgentId !== null) return null;
        const previous = isRecord(details._previous) ? details._previous : {};
        return typeof previous.assigneeAgentId === "string" ? previous.assigneeAgentId : null;
      }
      return null;
    },

    // A refusal (ADR 0021): the agent a routing trace named unassigns itself
    // (PATCH assignee null, or release) before anyone else takes the task.
    async refusedAgentIds(companyId: string, issueId: string) {
      const rows = await db
        .select({ action: activityLog.action, actorType: activityLog.actorType, actorId: activityLog.actorId, details: activityLog.details })
        .from(activityLog)
        .where(
          and(
            eq(activityLog.companyId, companyId),
            eq(activityLog.entityType, "issue"),
            eq(activityLog.entityId, issueId),
            inArray(activityLog.action, [...ROUTING_ACTIONS, "issue.updated", "issue.released"]),
          ),
        )
        .orderBy(desc(activityLog.createdAt))
        .limit(200);
      const refused: string[] = [];
      let routedTo: string | null = null;
      for (const row of rows.reverse()) {
        const details = row.details ?? {};
        if (ROUTING_ACTIONS.includes(row.action)) {
          if (typeof details.agentId === "string") routedTo = details.agentId;
          continue;
        }
        const unassigned = row.action === "issue.released" || ("assigneeAgentId" in details && details.assigneeAgentId === null);
        if (!unassigned) {
          if ("assigneeAgentId" in details || "assigneeUserId" in details) routedTo = null;
          continue;
        }
        if (routedTo && row.actorType === "agent" && row.actorId === routedTo && !refused.includes(routedTo)) refused.push(routedTo);
        routedTo = null;
      }
      return refused;
    },

    // Whether the agent woken on this task was put there by a routing (not by
    // a human on the decision card) and has not spoken on it since: its wake
    // then carries the routing refusal instruction (ADR 0021).
    async routedAwaitingAnswer(companyId: string, issueId: string, agentId: string) {
      const task = await db
        .select({ assigneeAgentId: issues.assigneeAgentId, status: issues.status })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)))
        .limit(1);
      if (task[0]?.assigneeAgentId !== agentId || ["done", "cancelled"].includes(task[0].status)) return false;
      const traces = await db
        .select({ details: activityLog.details, createdAt: activityLog.createdAt })
        .from(activityLog)
        .where(
          and(
            eq(activityLog.companyId, companyId),
            eq(activityLog.entityType, "issue"),
            eq(activityLog.entityId, issueId),
            inArray(activityLog.action, ROUTING_ACTIONS),
            sql`${activityLog.details} ->> 'agentId' is not null`,
          ),
        )
        .orderBy(desc(activityLog.createdAt))
        .limit(1);
      const trace = traces[0];
      if (!trace || trace.details?.agentId !== agentId || trace.details?.source === "decision-card") return false;
      const spoken = await db
        .select({ id: issueComments.id })
        .from(issueComments)
        .where(
          and(
            eq(issueComments.companyId, companyId),
            eq(issueComments.issueId, issueId),
            eq(issueComments.authorAgentId, agentId),
            gt(issueComments.createdAt, trace.createdAt),
          ),
        )
        .limit(1);
      return spoken.length === 0;
    },

    async routedBefore(companyId: string, issueId: string) {
      return (await routingLog(companyId, issueId, ROUTING_ACTIONS)).length > 0;
    },

    async pendingCard(companyId: string, issueId: string) {
      const rows = await db
        .select({ id: issueThreadInteractions.id })
        .from(issueThreadInteractions)
        .where(
          and(
            eq(issueThreadInteractions.companyId, companyId),
            eq(issueThreadInteractions.issueId, issueId),
            eq(issueThreadInteractions.status, "pending"),
            sql`${issueThreadInteractions.idempotencyKey} like ${`${CARD_KEY_PREFIX}%`}`,
          ),
        )
        .limit(1);
      return rows.length > 0;
    },

    async agents(companyId: string) {
      const rows = await db
        .select({
          id: agents.id,
          name: agents.name,
          title: agents.title,
          capabilities: agents.capabilities,
          status: agents.status,
          adapterConfig: agents.adapterConfig,
        })
        .from(agents)
        .where(eq(agents.companyId, companyId))
        .orderBy(asc(agents.name));
      return rows.map(({ adapterConfig, ...agent }) => ({
        ...agent,
        model: typeof adapterConfig.model === "string" ? adapterConfig.model : null,
        effort: effortOf(adapterConfig),
        provider: typeof adapterConfig.provider === "string" ? adapterConfig.provider : null,
      }));
    },

    async projects(companyId: string) {
      return db
        .select({ id: projects.id, name: projects.name, description: projects.description })
        .from(projects)
        .where(
          and(
            eq(projects.companyId, companyId),
            isNull(projects.archivedAt),
            notInArray(projects.status, CLOSED_PROJECT_STATUSES),
          ),
        )
        .orderBy(asc(projects.name));
    },

    decide(companyId: string, issueId: string, request: unknown): Promise<DecisionResult> {
      return decisions.decide(
        { companyId, feature: taskRoutingDecision, actor: { type: "system" }, issueId },
        request as DecisionRequest,
      );
    },

    /**
     * Applies a routing in one task update, then the trace (comment and
     * activity) and the assignee's wake. False when the task changed meanwhile
     * (no longer `todo`, or assigned by someone else).
     */
    async apply(companyId: string, issueId: string, patch: RoutingPatch, trace: RoutingTrace) {
      const [current] = await db
        .select({
          status: issues.status,
          assigneeAgentId: issues.assigneeAgentId,
          assigneeUserId: issues.assigneeUserId,
          projectId: issues.projectId,
          overrides: issues.assigneeAdapterOverrides,
        })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)));
      if (!current || current.status !== "todo") return false;
      if (patch.assigneeAgentId && (current.assigneeAgentId || current.assigneeUserId)) return false;
      // Run settings chosen for an assignee who no longer holds the task.
      if (patch.runSettingsFor && current.assigneeAgentId !== patch.runSettingsFor) return false;
      if (patch.assigneeAgentId) {
        const [agent] = await db
          .select({ id: agents.id })
          .from(agents)
          .where(and(eq(agents.companyId, companyId), eq(agents.id, patch.assigneeAgentId)));
        if (!agent) return false;
      }
      const data: Record<string, unknown> = {};
      if (patch.assigneeAgentId) data.assigneeAgentId = patch.assigneeAgentId;
      if (patch.projectId && !current.projectId) data.projectId = patch.projectId;
      if (runSettingsChoice(current.overrides) !== null) {
        // Run settings already on the task are final (a human, the creating
        // agent or a task mode set them meanwhile, ADR 0031): routing never
        // replaces them, nor lets the assignment it makes drop them.
        if (data.assigneeAgentId) data.assigneeAdapterOverrides = current.overrides;
      } else if (patch.adapterConfig) {
        const overrides = isRecord(current.overrides) ? current.overrides : {};
        const adapterConfig = isRecord(overrides.adapterConfig) ? overrides.adapterConfig : {};
        data.assigneeAdapterOverrides = { ...overrides, adapterConfig: { ...adapterConfig, ...patch.adapterConfig } };
      }
      if (Object.keys(data).length === 0) return false;
      const updated = await issuesSvc.update(issueId, data);
      if (!updated) return false;

      const changed = Object.fromEntries(Object.entries(data).filter(([key]) => key !== "assigneeAdapterOverrides"));
      await logActivity(db, {
        companyId,
        actorType: "system",
        actorId: TASK_ROUTING_ACTOR_ID,
        action: "issue.updated",
        entityType: "issue",
        entityId: issueId,
        details: {
          ...changed,
          source: "task_routing",
          _previous: {
            ...("assigneeAgentId" in changed ? { assigneeAgentId: current.assigneeAgentId } : {}),
            ...("projectId" in changed ? { projectId: current.projectId } : {}),
          },
        },
      });
      if (trace.comment) await issuesSvc.addComment(issueId, trace.comment, {}, { authorType: "system" });
      await log(companyId, issueId, trace.action, trace.details);
      if (patch.assigneeAgentId) {
        await queueIssueAssignmentWakeup({
          heartbeat: deps.heartbeat,
          issue: { id: issueId, assigneeAgentId: patch.assigneeAgentId, status: "todo" },
          reason: "issue_assigned",
          mutation: "update",
          contextSource: "task_routing",
          requestedByActorType: "system",
        });
      }
      return true;
    },

    async postCard(companyId: string, issueId: string, card: { idempotencyKey: string; title: string; payload: unknown }) {
      const interaction = await issueThreadInteractionService(db).create(
        { id: issueId, companyId },
        {
          kind: "ask_user_questions",
          idempotencyKey: card.idempotencyKey,
          resolverPolicy: "human_only",
          continuationPolicy: "none",
          title: card.title,
          payload: card.payload,
        } as Parameters<ReturnType<typeof issueThreadInteractionService>["create"]>[1],
        { systemId: TASK_ROUTING_ACTOR_ID },
        {
          async afterInsertInTransaction(tx, row) {
            await logActivity(tx, {
              companyId: row.companyId,
              actorType: "system",
              actorId: TASK_ROUTING_ACTOR_ID,
              action: "issue.thread_interaction_created",
              entityType: "issue",
              entityId: row.issueId,
              details: { interactionId: row.id, interactionKind: row.kind, interactionStatus: row.status },
            });
          },
        },
      );
      return interaction?.id ?? null;
    },

    async card(companyId: string, interactionId: string) {
      const [row] = await db
        .select({
          issueId: issueThreadInteractions.issueId,
          idempotencyKey: issueThreadInteractions.idempotencyKey,
          kind: issueThreadInteractions.kind,
          result: issueThreadInteractions.result,
        })
        .from(issueThreadInteractions)
        .where(and(eq(issueThreadInteractions.companyId, companyId), eq(issueThreadInteractions.id, interactionId)));
      if (!row || row.kind !== "ask_user_questions") return null;
      const result: Record<string, unknown> = isRecord(row.result) ? row.result : {};
      const answers = Array.isArray(result.answers)
        ? result.answers.filter(isRecord).map((answer: Record<string, unknown>) => ({
            questionId: String(answer.questionId ?? ""),
            optionIds: Array.isArray(answer.optionIds) ? answer.optionIds.map(String) : [],
          }))
        : [];
      return { issueId: row.issueId, idempotencyKey: row.idempotencyKey, answers };
    },

    async hesitation(companyId: string, issueId: string, interactionId: string) {
      const rows = await routingLog(companyId, issueId, ["task_routing.hesitated"]);
      return rows.find((row) => row.details?.interactionId === interactionId)?.details ?? null;
    },

    log,
  };
}

export type TaskRoutingPort = ReturnType<typeof databaseTaskRouting>;

let attached: { db: Db; deps: TaskRoutingDeps } | null = null;
let attachListeners: (() => void)[] = [];

/** Called by the task routing routes with the server's database and heartbeat. */
export function attachTaskRoutingDatabase(db: Db, deps: TaskRoutingDeps) {
  attached = { db, deps };
  for (const listener of attachListeners) listener();
}

let portStore: TaskRoutingSettingsStore | null = null;

/**
 * The `taskRoutingPort` Cordis service. Until the server attaches its
 * database, the plugin does not start its router (`whenAttached`).
 */
export class TaskRoutingPortService extends Service implements TaskRoutingPort {
  private port: TaskRoutingPort | null = null;
  private readonly store: TaskRoutingSettingsStore;

  constructor(ctx: Context) {
    super(ctx, "taskRoutingPort");
    if (!portStore) throw new Error("Task routing: load the port with taskRoutingPortPlugin(store)");
    const store = portStore;
    this.store = store;
    const connect = () => {
      if (attached && !this.port) this.port = databaseTaskRouting(attached.db, store, attached.deps);
    };
    connect();
    attachListeners.push(connect);
    ctx.effect(
      () => () => {
        attachListeners = attachListeners.filter((listener) => listener !== connect);
      },
      "task-routing/attach",
    );
  }

  private need(): TaskRoutingPort {
    if (!this.port) throw new Error("Task routing: the server database is not attached yet");
    return this.port;
  }

  /** Runs `start` once the server has attached its database (at once if it has). */
  whenAttached(start: () => void) {
    if (this.port) {
      start();
      return () => {};
    }
    let pending = true;
    const listener = () => {
      if (!pending || !this.port) return;
      pending = false;
      start();
    };
    attachListeners.push(listener);
    return () => {
      pending = false;
      attachListeners = attachListeners.filter((item) => item !== listener);
    };
  }

  subscribe(listener: (event: RoutingEvent) => void) {
    return subscribeAllCompanyLiveEvents((event) =>
      listener({ companyId: event.companyId, type: event.type, payload: isRecord(event.payload) ? event.payload : {} }),
    );
  }
  async companies() {
    return this.port ? this.port.companies() : [];
  }
  settings(companyId: string) {
    return this.store.get(companyId);
  }
  task(companyId: string, issueId: string) {
    return this.need().task(companyId, issueId);
  }
  eligibleTaskIds(companyId: string, limit: number, options?: EligibleTaskOptions) {
    return this.need().eligibleTaskIds(companyId, limit, options);
  }
  ancestorProjectId(companyId: string, issueId: string) {
    return this.need().ancestorProjectId(companyId, issueId);
  }
  lastUnassignedAgentId(companyId: string, issueId: string) {
    return this.need().lastUnassignedAgentId(companyId, issueId);
  }
  refusedAgentIds(companyId: string, issueId: string) {
    return this.need().refusedAgentIds(companyId, issueId);
  }
  routedAwaitingAnswer(companyId: string, issueId: string, agentId: string) {
    return this.need().routedAwaitingAnswer(companyId, issueId, agentId);
  }
  routedBefore(companyId: string, issueId: string) {
    return this.need().routedBefore(companyId, issueId);
  }
  pendingCard(companyId: string, issueId: string) {
    return this.need().pendingCard(companyId, issueId);
  }
  agents(companyId: string) {
    return this.need().agents(companyId);
  }
  projects(companyId: string) {
    return this.need().projects(companyId);
  }
  decide(companyId: string, issueId: string, request: unknown) {
    return this.need().decide(companyId, issueId, request);
  }
  apply(companyId: string, issueId: string, patch: RoutingPatch, trace: RoutingTrace) {
    return this.need().apply(companyId, issueId, patch, trace);
  }
  postCard(companyId: string, issueId: string, card: { idempotencyKey: string; title: string; payload: unknown }) {
    return this.need().postCard(companyId, issueId, card);
  }
  card(companyId: string, interactionId: string) {
    return this.need().card(companyId, interactionId);
  }
  hesitation(companyId: string, issueId: string, interactionId: string) {
    return this.need().hesitation(companyId, issueId, interactionId);
  }
  log(companyId: string, issueId: string, action: string, details: Record<string, unknown>) {
    return this.need().log(companyId, issueId, action, details);
  }
}

/** The `taskRoutingPort` service class, reading settings from `store`. */
export function taskRoutingPortPlugin(store: TaskRoutingSettingsStore): typeof TaskRoutingPortService {
  portStore = store;
  return TaskRoutingPortService;
}
