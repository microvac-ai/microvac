import { describe, expect, it } from "vitest";
import { groupByGoal, sumProgress, treeLines, withStates, type Progress, type SubjectLine, type Task } from "../src/home-model.js";

const progress = (counts: Partial<Progress> = {}): Progress => ({ total: 0, done: 0, inProgress: 0, inReview: 0, blocked: 0, doneSince: 0, ...counts });
const line = (id: string, goalId: string | null, counts: Partial<Progress> = {}, rest: Partial<SubjectLine> = {}): SubjectLine => ({
  id,
  title: id,
  goalId,
  state: "active",
  progress: progress(counts),
  latest: null,
  ...rest,
});
const card = (subjectId: string) => ({ card: "c", title: "Choose", subjectId });
const run = (subjectId: string) => ({ id: "r", agentName: "Takumi", startedAt: null, subjectId });

describe("the states of a subject", () => {
  it.each([
    ["a decision waits, even when an agent works", { total: 2, inProgress: 1 }, { waits: true, runs: true }, ["waiting", "running"]],
    ["a decision waits, so a blocked task is not news", { total: 2, blocked: 1 }, { waits: true }, ["waiting"]],
    ["an agent works now", { total: 2, blocked: 1 }, { runs: true }, ["running"]],
    ["a task started", { total: 2, blocked: 1, inProgress: 1 }, {}, ["running"]],
    ["a task is in review", { total: 2, inReview: 1 }, {}, ["running"]],
    ["a task is blocked and nothing moves", { total: 2, blocked: 1 }, {}, ["blocked"]],
    ["nobody works on what remains", { total: 2, done: 1 }, {}, ["idle"]],
    ["no task yet", {}, {}, ["idle"]],
    ["every task is done", { total: 2, done: 2 }, {}, ["done"]],
  ] as const)("%s", (_name, counts, { waits, runs }: { waits?: boolean; runs?: boolean }, states) => {
    const [row] = withStates([line("s", null, counts)], waits ? [card("s"), card("other")] : [], runs ? [run("s"), run("other")] : []);
    expect(row).toMatchObject({ states, waiting: waits ? [card("s")] : [], runs: runs ? [run("s")] : [] });
  });
});

it("groups the active subjects by goal: what needs the person first, what is done last", () => {
  const latest = (day: string) => ({ latest: { taskId: "t", subjectId: "s", text: "Done", at: `2027-01-${day}` } });
  const subjects = [
    line("finished", "g1", { total: 1, done: 1 }, latest("09")), line("quiet", "g1", { total: 1 }), line("old", "g1", { total: 1, inProgress: 1 }, latest("01")),
    line("new", "g1", { total: 1, inProgress: 1 }, latest("02")), line("stuck", "g1", { total: 1, blocked: 1 }), line("waits", "g1"),
    line("free", null), line("lost", "gone"), line("aside", "g1", {}, { state: "set_aside" }),
  ];
  const groups = groupByGoal(withStates(subjects, [card("waits")], []), [{ id: "g2", title: "Empty" }, { id: "g1", title: "Goal" }]);
  expect(groups.map(({ title, subjects: lines }) => [title, lines.map(({ id }) => id)])).toEqual([
    ["Goal", ["waits", "stuck", "new", "old", "quiet", "finished"]],
    [null, ["free", "lost"]],
  ]);
});

it("adds the progress of the subjects of a goal", () => {
  expect(sumProgress([line("a", null, { total: 3, done: 1, blocked: 1 }), line("b", null, { total: 2, done: 2, doneSince: 1 })])).toEqual(progress({ total: 5, done: 3, blocked: 1, doneSince: 1 }));
});

it("draws the tree of a subject, also when a parent is not readable", () => {
  const task = (id: string, parentId: string | null): Task => ({ id, parentId, identifier: null, title: id, status: "todo" });
  const lines = treeLines([task("b", "a"), task("a", null), task("c", "b"), task("orphan", "secret")]);
  expect(lines.map(({ task: { id }, depth }) => [id, depth])).toEqual([["a", 0], ["b", 1], ["c", 2], ["orphan", 0]]);
});
