// @ts-check
/**
 * Routes of subjects (ADR 0048), served by the core below
 * `/companies/:companyId/home-overview` while the plugin runs. The core checks
 * the access to the company; the `tasks` of a request use the rights of its caller.
 */
import { z } from "zod";
import { SubjectError } from "./desk.js";

const title = z.string().trim().min(1).max(160);
const goalId = z.string().uuid().nullable();
const createSchema = z.object({ title, goalId: goalId.optional() }).strict();
const editSchema = z
  .object({ title, goalId, state: z.enum(["active", "set_aside", "closed"]) })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, "Give at least one change");
const attachSchema = z.object({ subjectId: z.string().uuid().nullable() }).strict();
const taskIdSchema = z.string().uuid();
const resultSchema = z.object({ text: z.string().trim().min(1).max(400) }).strict();
const alertSchema = z.object({ emergency: z.enum(["production_down", "security_hole", "deadline_today"]), text: z.string().trim().min(1).max(200) }).strict();
const overviewSchema = z.object({ since: z.string().datetime({ offset: true }) });
/** One page of cards: the client asks again for more. */
const taskIdsSchema = z.object({ taskIds: z.string().transform((ids) => ids.split(",")).pipe(z.array(taskIdSchema).max(100)) });

/**
 * @typedef {import("./domain/subjects.js").Task} Task
 * @typedef {{
 *   companyId: string, params: Record<string, string>, query: unknown, body: unknown,
 *   actor: { type: "agent", agentId: string } | { type: "board", userId: string },
 *   tasks: { rootOf(taskId: string): Promise<string | null>,  readable(taskIds: string[]): Promise<string[]>,
 *     roots(wanted: { since: Date, ids: string[] }): Promise<Task[]>, trees(rootIds: string[]): Promise<(Task & { parentId: string | null })[]>, rootsOf(taskIds: string[]): Promise<Record<string, string>>, treeStates(rootIds: string[]): Promise<Record<string, import("./domain/subjects.js").TaskState[]>> },
 *   log(action: string, entry: { entityType?: string, entityId?: string, details?: Record<string, unknown> }): Promise<void>,
 * }} RouteRequest
 * @typedef {{ method: "get" | "post" | "put" | "patch", path: string, access: "company" | "boardOrAgent" | "board", run(request: RouteRequest): Promise<unknown> }} Route
 */

/** @param {RouteRequest["tasks"]} tasks @param {string} taskId */
async function needRoot(tasks, taskId) {
  const rootId = await tasks.rootOf(taskIdSchema.parse(taskId));
  if (!rootId) throw new SubjectError(404, "task_not_found", "Task not found");
  return rootId;
}

/** @param {import("./desk.js").SubjectDesk} desk @returns {Route[]} */
export function subjectRoutes(desk) {
  return [
    {
      method: "get",
      path: "/subjects",
      access: "company",
      run: ({ companyId, tasks }) => desk.list(companyId, (ids) => tasks.readable(ids)),
    },
    {
      method: "post",
      path: "/subjects",
      access: "boardOrAgent",
      async run({ companyId, body, log }) {
        const subject = await desk.create(companyId, createSchema.parse(body));
        await log("subject_created", { details: { subjectId: subject.id, goalId: subject.goalId } });
        return subject;
      },
    },
    {
      method: "patch",
      path: "/subjects/:subjectId",
      access: "board",
      async run({ companyId, params, body, log }) {
        const changes = editSchema.parse(body);
        const subject = await desk.edit(companyId, params.subjectId, changes);
        await log("subject_updated", { details: { subjectId: subject.id, state: subject.state, goalId: subject.goalId, changed: Object.keys(changes) } });
        return subject;
      },
    },
    {
      method: "get",
      path: "/overview",
      access: "company",
      run({ companyId, query, tasks }) {
        const since = new Date(overviewSchema.parse(query).since);
        return desk.overview(companyId, since.toISOString(), { roots: (ids) => tasks.roots({ since, ids }), treeStates: (ids) => tasks.treeStates(ids) });
      },
    },
    {
      method: "get",
      path: "/subjects/:subjectId/tasks",
      access: "company",
      run: async ({ companyId, params, tasks }) => ({ tasks: await tasks.trees(await desk.rootsOf(companyId, params.subjectId)) }),
    },
    {
      method: "get",
      path: "/task-subjects",
      access: "company",
      run: async ({ companyId, query, tasks }) => ({ subjects: await desk.subjectsOfTasks(companyId, await tasks.rootsOf(taskIdsSchema.parse(query).taskIds)) }),
    },
    {
      method: "put",
      path: "/tasks/:taskId/result",
      access: "boardOrAgent",
      async run({ companyId, params, body, actor, tasks, log }) {
        const { text } = resultSchema.parse(body);
        const rootId = await needRoot(tasks, params.taskId);
        const result = await desk.report(companyId, rootId, text, actor.type === "agent" ? "agent" : "person");
        await log("result_reported", { entityType: "issue", entityId: rootId });
        return result;
      },
    },
    {
      method: "post",
      path: "/tasks/:taskId/alert",
      access: "boardOrAgent",
      async run({ companyId, params, body, tasks, log }) {
        const { emergency, text } = alertSchema.parse(body);
        const rootId = await needRoot(tasks, params.taskId);
        const isNew = await desk.alert(companyId, rootId, emergency, text);
        if (isNew) await log("emergency_raised", { entityType: "issue", entityId: rootId, details: { emergency } });
        return { taskId: rootId, isNew };
      },
    },
    {
      method: "get",
      path: "/tasks/:taskId/subject",
      access: "company",
      run: async ({ companyId, params, tasks }) => desk.subjectOf(companyId, await needRoot(tasks, params.taskId)),
    },
    {
      method: "put",
      path: "/tasks/:taskId/subject",
      access: "boardOrAgent",
      async run({ companyId, params, body, actor, tasks, log }) {
        const { subjectId } = attachSchema.parse(body);
        const rootId = await needRoot(tasks, params.taskId);
        const by = actor.type === "agent" ? "agent" : "person";
        const { changed, subject } = await desk.attach(companyId, rootId, subjectId, by);
        if (changed) await log("task_attached", { entityType: "issue", entityId: rootId, details: { subjectId } });
        if (changed && by === "agent") await desk.announce(companyId, rootId, subject);
        return desk.subjectOf(companyId, rootId);
      },
    },
  ];
}
