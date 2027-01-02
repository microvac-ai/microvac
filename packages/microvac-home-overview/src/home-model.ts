/** What the home page by subject shows (ADR 0047), as pure functions. */
export interface Task {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  parentId: string | null;
}
export interface Delivery {
  taskId: string;
  subjectId: string | null;
  text: string;
  at: string;
}
export interface SubjectLine {
  id: string;
  title: string;
  goalId: string | null;
  state: "active" | "set_aside";
  openTasks: number;
  latest: Delivery | null;
}
export interface Overview {
  delivered: Delivery[];
  subjects: SubjectLine[];
  unsorted: Task[];
  automatic: Task[];
}
/** A decision that waits for the person. */
export interface Waiting {
  card: string;
  title: string;
  subjectId: string | null;
}
export interface SubjectGroup {
  goalId: string | null;
  title: string | null;
  subjects: SubjectLine[];
}

/** What waits for the person comes first, then the most recent result. */
function byUrgency(waiting: readonly Waiting[]) {
  const waits = (subject: SubjectLine) => Number(waiting.some(({ subjectId }) => subjectId === subject.id));
  return (a: SubjectLine, b: SubjectLine) =>
    waits(b) - waits(a) || (b.latest?.at ?? "").localeCompare(a.latest?.at ?? "") || a.title.localeCompare(b.title);
}

/** The active subjects by goal; those without a known goal come last, in their own group. */
export function groupByGoal(subjects: readonly SubjectLine[], goals: readonly { id: string; title: string }[], waiting: readonly Waiting[]): SubjectGroup[] {
  const active = subjects.filter(({ state }) => state === "active").sort(byUrgency(waiting));
  const known = new Set(goals.map(({ id }) => id));
  const groups: SubjectGroup[] = [...goals]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map(({ id, title }) => ({ goalId: id, title, subjects: active.filter(({ goalId }) => goalId === id) }));
  groups.push({ goalId: null, title: null, subjects: active.filter(({ goalId }) => !goalId || !known.has(goalId)) });
  return groups.filter((group) => group.subjects.length > 0);
}

/** A tree as lines with their depth; a task whose parent is not readable is a root. */
export function treeLines(tasks: readonly Task[]): { task: Task; depth: number }[] {
  const ids = new Set(tasks.map(({ id }) => id));
  const lines: { task: Task; depth: number }[] = [];
  const add = (parentId: string | null, depth: number) => {
    for (const task of tasks) {
      const parent = task.parentId && ids.has(task.parentId) ? task.parentId : null;
      if (parent !== parentId) continue;
      lines.push({ task, depth });
      add(task.id, depth + 1);
    }
  };
  add(null, 0);
  return lines;
}
