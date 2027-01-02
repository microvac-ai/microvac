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
/** Counts of the tasks of a subject, without the cancelled ones. */
export interface Progress {
  total: number;
  done: number;
  inProgress: number;
  inReview: number;
  blocked: number;
  /** Done since the start of the period. */
  doneSince: number;
}
export interface SubjectLine {
  id: string;
  title: string;
  goalId: string | null;
  state: "active" | "set_aside";
  progress: Progress;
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
/** An agent that works now. */
export interface LiveRun {
  id: string;
  agentName: string;
  startedAt: string | null;
  subjectId: string | null;
}
/** Where a subject is, from what needs the person most to what needs nothing. */
export const SUBJECT_STATES = ["waiting", "blocked", "running", "idle", "done"] as const;
export type SubjectState = (typeof SUBJECT_STATES)[number];
export interface SubjectStatus extends SubjectLine {
  /** The first one gives the subject its color and its place. */
  states: [SubjectState, ...SubjectState[]];
  waiting: Waiting[];
  runs: LiveRun[];
}
export interface SubjectGroup {
  goalId: string | null;
  title: string | null;
  subjects: SubjectStatus[];
}

function statesOf({ total, done, inProgress, inReview, blocked }: Progress, waits: boolean, runs: boolean): SubjectStatus["states"] {
  const moves = runs || inProgress + inReview > 0;
  if (waits) return moves ? ["waiting", "running"] : ["waiting"];
  if (moves) return ["running"];
  if (blocked > 0) return ["blocked"];
  return total > 0 && done === total ? ["done"] : ["idle"];
}

/** Adds to each subject what waits for the person, who works on it, and the states that follow. */
export function withStates(subjects: readonly SubjectLine[], waiting: readonly Waiting[], runs: readonly LiveRun[]): SubjectStatus[] {
  return subjects.map((subject) => {
    const own = { waiting: waiting.filter(({ subjectId }) => subjectId === subject.id), runs: runs.filter(({ subjectId }) => subjectId === subject.id) };
    return { ...subject, ...own, states: statesOf(subject.progress, own.waiting.length > 0, own.runs.length > 0) };
  });
}

export function sumProgress(subjects: readonly { progress: Progress }[]): Progress {
  const sum: Progress = { total: 0, done: 0, inProgress: 0, inReview: 0, blocked: 0, doneSince: 0 };
  for (const { progress } of subjects) for (const key of Object.keys(sum) as (keyof Progress)[]) sum[key] += progress[key];
  return sum;
}

/** What needs the person first, then the most recent result. */
function byUrgency(a: SubjectStatus, b: SubjectStatus) {
  const rank = ({ states }: SubjectStatus) => SUBJECT_STATES.indexOf(states[0]);
  return rank(a) - rank(b) || (b.latest?.at ?? "").localeCompare(a.latest?.at ?? "") || a.title.localeCompare(b.title);
}

/** The active subjects by goal; those without a known goal come last, in their own group. */
export function groupByGoal(subjects: readonly SubjectStatus[], goals: readonly { id: string; title: string }[]): SubjectGroup[] {
  const active = subjects.filter(({ state }) => state === "active").sort(byUrgency);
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
