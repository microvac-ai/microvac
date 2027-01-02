import { expect, it } from "vitest";
import { groupByGoal, treeLines, type SubjectLine, type Task } from "../src/home-model.js";

const line = (id: string, goalId: string | null, at?: string, state: SubjectLine["state"] = "active"): SubjectLine => ({
  id,
  title: id,
  goalId,
  state,
  openTasks: 0,
  latest: at ? { taskId: "t", subjectId: id, text: "Done", at } : null,
});

it("groups the active subjects by goal, with what waits for the person first", () => {
  const subjects = [line("old", "g1", "2027-01-01"), line("new", "g1", "2027-01-02"), line("waits", "g1"), line("free", null), line("lost", "gone"), line("aside", "g1", undefined, "set_aside")];
  const groups = groupByGoal(subjects, [{ id: "g2", title: "Empty" }, { id: "g1", title: "Goal" }], [{ card: "c", title: "Choose", subjectId: "waits" }]);
  expect(groups.map(({ title, subjects: lines }) => [title, lines.map(({ id }) => id)])).toEqual([
    ["Goal", ["waits", "new", "old"]],
    [null, ["free", "lost"]],
  ]);
});

it("draws the tree of a subject, also when a parent is not readable", () => {
  const task = (id: string, parentId: string | null): Task => ({ id, parentId, identifier: null, title: id, status: "todo" });
  const lines = treeLines([task("b", "a"), task("a", null), task("c", "b"), task("orphan", "secret")]);
  expect(lines.map(({ task: { id }, depth }) => [id, depth])).toEqual([["a", 0], ["b", 1], ["c", 2], ["orphan", 0]]);
});
