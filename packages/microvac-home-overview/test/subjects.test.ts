import { describe, expect, it } from "vitest";
import { SubjectDesk, type SubjectPort } from "../src/desk.js";
import { decideAttachment, isNewAlert, overview, visibleSubjects, type Link, type Subject, type Task } from "../src/domain/subjects.js";
import { subjectRoutes } from "../src/routes.js";

const ROOT = "5f0c1d6e-0000-4000-8000-000000000001";
const CHILD = "5f0c1d6e-0000-4000-8000-000000000002";
const GOAL = "5f0c1d6e-0000-4000-8000-000000000003";
const agent = { type: "agent", agentId: "a1" } as const;
const person = { type: "board", userId: "u1" } as const;
const at = "2027-01-02T10:00:00.000Z";

const subject = (id: string, state: Subject["state"] = "active"): Subject => ({ id, title: id, goalId: null, state, createdAt: at });
const link = (subjectId: string | null, by: Link["by"]): Link => ({ subjectId, by, at });

describe("decideAttachment", () => {
  it.each([
    ["a first link", undefined, subject("a"), "agent", "attach"],
    ["an agent that corrects an agent", link("b", "agent"), subject("a"), "agent", "attach"],
    ["an agent against a person", link("b", "person"), subject("a"), "agent", "person_chose"],
    ["an agent against the choice of no subject", link(null, "person"), subject("a"), "agent", "person_chose"],
    ["an agent that repeats the choice of a person", link("a", "person"), subject("a"), "agent", "unchanged"],
    ["a person that confirms an agent", link("a", "agent"), subject("a"), "person", "attach"],
    ["a person that corrects a person", link("b", "person"), subject("a"), "person", "attach"],
    ["a closed subject", undefined, subject("a", "closed"), "person", "subject_closed"],
    ["a subject set aside, where agents continue", undefined, subject("a", "set_aside"), "agent", "attach"],
  ] as const)("%s", (_name, current, wanted, by, expected) => {
    expect(decideAttachment(current, wanted, by)).toBe(expected);
  });
});

it("hides a subject when the reader can read none of its tasks", () => {
  const state = { subjects: { a: subject("a"), b: subject("b"), c: subject("c") }, links: { r1: link("a", "agent"), r2: link("b", "agent") }, results: {}, alerts: {} };
  expect(visibleSubjects(state, new Set(["r1"])).map(({ id }) => id)).toEqual(["a", "c"]);
});

it("shows the results since the last visit, the open work of each subject, and what is not sorted", () => {
  const task = (id: string, status = "todo", originKind = "manual"): Task => ({ id, identifier: null, title: id, status, originKind });
  const result = (day: string) => ({ text: `done on ${day}`, by: "agent" as const, at: `2027-01-${day}T10:00:00.000Z` });
  const state = {
    subjects: { a: subject("a"), b: subject("b", "set_aside"), c: subject("c", "closed") },
    links: { r1: link("a", "agent"), r2: link("a", "agent"), r3: link("c", "agent"), none: link(null, "person") },
    results: { r1: result("01"), r2: result("03"), hidden: result("04") },
    alerts: {},
  };
  const roots = [task("r1"), task("r2", "done"), task("r3"), task("none"), task("new"), task("old", "done"), task("routine", "done", "routine_execution")];
  // r1 has two open tasks below it; r2 is done, but one task below it is still open.
  const view = overview(state, roots, { r1: 3, r2: 1, r3: 1 }, "2027-01-02T00:00:00.000Z");

  expect(view.delivered.map(({ taskId, subjectId }) => [taskId, subjectId])).toEqual([["r2", "a"]]);
  expect(view.subjects.map(({ id, openTasks, latest }) => [id, openTasks, latest?.taskId])).toEqual([["a", 4, "r2"], ["b", 0, undefined]]);
  expect(view.unsorted.map(({ id }) => id)).toEqual(["none", "new"]);
  expect(view.automatic.map(({ id }) => id)).toEqual(["routine"]);
});

it("repeats an emergency only after a pause", () => {
  const last = { emergency: "production_down", at: "2027-01-01T00:00:00.000Z" } as const;
  expect(isNewAlert(undefined, "production_down", new Date(last.at))).toBe(true);
  expect(isNewAlert(last, "security_hole", new Date("2027-01-01T01:00:00Z"))).toBe(true);
  expect(isNewAlert(last, "production_down", new Date("2027-01-01T11:59:59Z"))).toBe(false);
  expect(isNewAlert(last, "production_down", new Date("2027-01-01T12:00:00Z"))).toBe(true);
});

function setup() {
  let state: Record<string, unknown> | null = null;
  let ids = 10;
  const comments: string[] = [];
  const pushes: unknown[] = [];
  const port: SubjectPort = {
    read: async () => state,
    update: async (_companyId, change) => (state = change(state)),
    notify: async (_companyId, title, body, _topic, taskId) => void pushes.push([title, body, taskId]),
    comment: async (_companyId, taskId, body) => void comments.push(`${taskId} ${body}`),
    goalExists: async (_companyId, goalId) => goalId === GOAL,
    newId: () => `5f0c1d6e-0000-4000-8000-0000000000${ids++}`,
    now: () => new Date(at),
  };
  const desk = new SubjectDesk(port);
  const routes = subjectRoutes(desk);
  const logged: string[] = [];
  const rootTask = (id: string): Task => ({ id, identifier: null, title: "Root", status: "todo", originKind: "manual" });
  const call = (key: string, actor: typeof agent | typeof person, body: unknown = {}, params: Record<string, string> = {}, query: unknown = {}) =>
    routes.find((route) => `${route.method} ${route.path}` === key)!.run({
      companyId: "c1",
      actor,
      body,
      params,
      query,
      tasks: {
        rootOf: async (id) => (id === ROOT || id === CHILD ? ROOT : null),
        readable: async (taskIds) => taskIds,
        roots: async ({ ids: wanted }) => wanted.map(rootTask),
        trees: async (rootIds) => rootIds.map((id) => ({ ...rootTask(id), parentId: null })),
        rootsOf: async (taskIds) => Object.fromEntries(taskIds.map((id) => [id, ROOT])),
        openCounts: async (rootIds) => Object.fromEntries(rootIds.map((id) => [id, 2])),
      },
      log: async (action) => void logged.push(action),
    }) as Promise<any>;
  return { call, comments, desk, logged, pushes, routes };
}

describe("subject routes", () => {
  it("lets only a person edit, close or set aside a subject", () => {
    expect(setup().routes.map(({ method, path, access }) => `${method} ${path} ${access}`)).toEqual([
      "get /subjects company",
      "post /subjects boardOrAgent",
      "patch /subjects/:subjectId board",
      "get /overview company",
      "get /subjects/:subjectId/tasks company",
      "get /task-subjects company",
      "put /tasks/:taskId/result boardOrAgent",
      "post /tasks/:taskId/alert boardOrAgent",
      "get /tasks/:taskId/subject company",
      "put /tasks/:taskId/subject boardOrAgent",
    ]);
  });

  it("attaches the root of a child, and keeps the correction of a person", async () => {
    const { call, comments, logged } = setup();
    const first = await call("post /subjects", agent, { title: "First" });
    const second = await call("post /subjects", person, { title: "Second", goalId: GOAL });
    const put = "put /tasks/:taskId/subject";
    expect(await call(put, agent, { subjectId: first.id }, { taskId: CHILD })).toEqual({ taskId: ROOT, subject: first, by: "agent" });
    await call(put, agent, { subjectId: first.id }, { taskId: CHILD });
    await call(put, person, { subjectId: second.id }, { taskId: ROOT });
    await expect(call(put, agent, { subjectId: first.id }, { taskId: CHILD })).rejects.toMatchObject({ status: 409, code: "person_chose" });
    expect((await call("get /subjects", person)).links).toEqual([{ taskId: ROOT, subjectId: second.id, by: "person", at }]);
    expect(logged).toEqual(["subject_created", "subject_created", "task_attached", "task_attached"]);
    // Only a new choice of an agent is said on the task.
    expect(comments).toEqual([expect.stringMatching(new RegExp(`^${ROOT} .*First`))]);
  });

  it("asks an agent for a subject until someone chose", async () => {
    const { call, desk } = setup();
    const wake = { companyId: "c1", root: { id: ROOT, originKind: "manual" } };
    expect(await desk.wakeSection(wake)).toContain("microvac subject attach");
    expect(await desk.wakeSection({ ...wake, root: { id: ROOT, originKind: "routine_execution" } })).toMatch(/^## Notify a person/);
    await call("put /tasks/:taskId/subject", person, { subjectId: null }, { taskId: ROOT });
    const later = await desk.wakeSection(wake);
    expect(later).toContain("microvac subject result");
    expect(later).not.toContain("microvac subject attach");
    expect(await call("get /tasks/:taskId/subject", agent, {}, { taskId: CHILD })).toEqual({ taskId: ROOT, subject: null, by: "person" });
  });

  it("notifies an emergency once, and nothing else", async () => {
    const { call, logged, pushes } = setup();
    const alert = (emergency: string) => call("post /tasks/:taskId/alert", agent, { emergency, text: "The shop is down." }, { taskId: CHILD });
    expect(await alert("production_down")).toEqual({ taskId: ROOT, isNew: true });
    expect(await alert("production_down")).toEqual({ taskId: ROOT, isNew: false });
    await expect(alert("question")).rejects.toThrow();
    expect(pushes).toEqual([["The shop is down.", "Production down", ROOT]]);
    expect(logged).toEqual(["emergency_raised"]);
  });

  it("keeps the result of a child on its root, and shows it on the home page", async () => {
    const { call, logged } = setup();
    const created = await call("post /subjects", agent, { title: "First" });
    await call("put /tasks/:taskId/subject", agent, { subjectId: created.id }, { taskId: ROOT });
    await call("put /tasks/:taskId/result", agent, { text: "You can sort the list." }, { taskId: CHILD });
    expect(logged.at(-1)).toBe("result_reported");
    const view = await call("get /overview", person, {}, {}, { since: "2027-01-01T00:00:00Z" });
    expect(view.delivered).toMatchObject([{ taskId: ROOT, subjectId: created.id, text: "You can sort the list." }]);
    expect(view.subjects).toMatchObject([{ id: created.id, openTasks: 2 }]);
    expect((await call("get /subjects/:subjectId/tasks", person, {}, { subjectId: created.id })).tasks).toMatchObject([{ id: ROOT }]);
    expect(await call("get /task-subjects", person, {}, {}, { taskIds: CHILD })).toEqual({ subjects: { [CHILD]: { id: created.id, title: "First" } } });
  });

  it("refuses an unknown goal, subject or task, and an empty change", async () => {
    const { call } = setup();
    await expect(call("post /subjects", person, { title: "A", goalId: ROOT })).rejects.toMatchObject({ code: "goal_not_found" });
    await expect(call("patch /subjects/:subjectId", person, { state: "closed" }, { subjectId: "constructor" })).rejects.toMatchObject({ code: "subject_not_found" });
    await expect(call("put /tasks/:taskId/subject", agent, { subjectId: null }, { taskId: GOAL })).rejects.toMatchObject({ code: "task_not_found" });
    await expect(call("patch /subjects/:subjectId", person, {}, { subjectId: ROOT })).rejects.toThrow(/at least one change/);
  });
});
