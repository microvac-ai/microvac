import { describe, expect, it } from "vitest";
import { SubjectDesk, type SubjectPort } from "../src/desk.js";
import { decideAttachment, visibleSubjects, type Link, type Subject } from "../src/domain/subjects.js";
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
  const state = { subjects: { a: subject("a"), b: subject("b"), c: subject("c") }, links: { r1: link("a", "agent"), r2: link("b", "agent") } };
  expect(visibleSubjects(state, new Set(["r1"])).map(({ id }) => id)).toEqual(["a", "c"]);
});

function setup() {
  let state: Record<string, unknown> | null = null;
  let ids = 10;
  const comments: string[] = [];
  const port: SubjectPort = {
    read: async () => state,
    update: async (_companyId, change) => (state = change(state)),
    comment: async (_companyId, taskId, body) => void comments.push(`${taskId} ${body}`),
    goalExists: async (_companyId, goalId) => goalId === GOAL,
    newId: () => `5f0c1d6e-0000-4000-8000-0000000000${ids++}`,
    now: () => new Date(at),
  };
  const desk = new SubjectDesk(port);
  const routes = subjectRoutes(desk);
  const logged: string[] = [];
  const call = (key: string, actor: typeof agent | typeof person, body: unknown = {}, params: Record<string, string> = {}) =>
    routes.find((route) => `${route.method} ${route.path}` === key)!.run({
      companyId: "c1",
      actor,
      body,
      params,
      tasks: { rootOf: async (id) => (id === ROOT || id === CHILD ? ROOT : null), readable: async (taskIds) => taskIds },
      log: async (action) => void logged.push(action),
    }) as Promise<any>;
  return { call, comments, desk, logged, routes };
}

describe("subject routes", () => {
  it("lets only a person edit, close or set aside a subject", () => {
    expect(setup().routes.map(({ method, path, access }) => `${method} ${path} ${access}`)).toEqual([
      "get /subjects company",
      "post /subjects boardOrAgent",
      "patch /subjects/:subjectId board",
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
    expect(await desk.wakeSection({ ...wake, root: { id: ROOT, originKind: "routine_execution" } })).toBeNull();
    await call("put /tasks/:taskId/subject", person, { subjectId: null }, { taskId: ROOT });
    expect(await desk.wakeSection(wake)).toBeNull();
    expect(await call("get /tasks/:taskId/subject", agent, {}, { taskId: CHILD })).toEqual({ taskId: ROOT, subject: null, by: "person" });
  });

  it("refuses an unknown goal, subject or task, and an empty change", async () => {
    const { call } = setup();
    await expect(call("post /subjects", person, { title: "A", goalId: ROOT })).rejects.toMatchObject({ code: "goal_not_found" });
    await expect(call("patch /subjects/:subjectId", person, { state: "closed" }, { subjectId: "constructor" })).rejects.toMatchObject({ code: "subject_not_found" });
    await expect(call("put /tasks/:taskId/subject", agent, { subjectId: null }, { taskId: GOAL })).rejects.toMatchObject({ code: "task_not_found" });
    await expect(call("patch /subjects/:subjectId", person, {}, { subjectId: ROOT })).rejects.toThrow(/at least one change/);
  });
});
