// @ts-check
/**
 * The rules of subjects (ADR 0048), as pure functions: plain data in, plain data out.
 *
 * @typedef {"active" | "set_aside" | "closed"} SubjectState
 * @typedef {{ id: string, title: string, goalId: string | null, state: SubjectState, createdAt: string }} Subject
 * @typedef {"agent" | "person"} Author
 * @typedef {{ subjectId: string | null, by: Author, at: string }} Link A null subject is a choice: "no subject".
 * @typedef {{ text: string, by: Author, at: string }} Result What a task delivered, in one sentence for a person.
 * @typedef {"production_down" | "security_hole" | "deadline_today"} Emergency The only reasons to notify a person (ADR 0047).
 * @typedef {{ emergency: Emergency, at: string }} Alert
 * @typedef {{ subjects: Record<string, Subject>, links: Record<string, Link>, results: Record<string, Result>, alerts: Record<string, Alert> }} Subjects Links, results and alerts are keyed by root task.
 * @typedef {{ id: string, identifier: string | null, title: string, status: string, originKind: string }} Task
 * @typedef {Result & { taskId: string, subjectId: string | null }} Delivery
 * @typedef {"attach" | "unchanged" | "person_chose" | "subject_closed"} Attachment
 */

/**
 * What happens when `by` asks to attach a root task to `subject` (null: to no subject).
 * @param {Link | undefined} current
 * @param {Subject | null} subject
 * @param {Author} by
 * @returns {Attachment}
 */
export function decideAttachment(current, subject, by) {
  const wanted = subject ? subject.id : null;
  const same = current !== undefined && current.subjectId === wanted;
  if (by === "agent") {
    if (same) return "unchanged";
    if (current?.by === "person") return "person_chose";
  } else if (same && current.by === "person") {
    return "unchanged";
  }
  return subject?.state === "closed" ? "subject_closed" : "attach";
}

/**
 * The subjects a reader sees: those without a task, and those with a task the reader can read.
 * @param {Subjects} state
 * @param {ReadonlySet<string>} readableRoots
 * @returns {Subject[]}
 */
export function visibleSubjects(state, readableRoots) {
  const linked = new Set();
  const readable = new Set();
  for (const [rootId, { subjectId }] of Object.entries(state.links)) {
    linked.add(subjectId);
    if (readableRoots.has(rootId)) readable.add(subjectId);
  }
  return Object.values(state.subjects).filter(({ id }) => !linked.has(id) || readable.has(id));
}

/**
 * True when an agent must choose the subject of a root task: nobody chose yet,
 * and the task is a real request, not a routine or an automatic recovery.
 * @param {Link | undefined} link
 * @param {string} originKind
 */
export function needsSubject(link, originKind) {
  return link === undefined && isRequest(originKind);
}

/** True for a task that a person or an agent asked for, not a routine or an automatic recovery. @param {string} originKind */
export function isRequest(originKind) {
  return originKind === "manual";
}

/**
 * What the home page shows, from the root tasks that the reader can read.
 * @param {Subjects} state
 * @param {Task[]} roots
 * @param {Record<string, number>} openCounts the open tasks in the tree of each root, the root included
 * @param {string} since ISO date of the last visit
 */
export function overview(state, roots, openCounts, since) {
  const byId = new Map(roots.map((task) => [task.id, task]));
  /** @type {Delivery[]} */
  const deliveries = Object.entries(state.results)
    .filter(([taskId]) => byId.has(taskId))
    .map(([taskId, result]) => ({ ...result, taskId, subjectId: state.links[taskId]?.subjectId ?? null }))
    .sort((a, b) => b.at.localeCompare(a.at));
  const isOpen = (/** @type {Task} */ { status }) => status !== "done" && status !== "cancelled";
  const open = roots.filter(isOpen);
  return {
    delivered: deliveries.filter(({ at }) => at >= since),
    subjects: visibleSubjects(state, new Set(byId.keys()))
      .filter(({ state: subjectState }) => subjectState !== "closed")
      .map((subject) => ({
        ...subject,
        openTasks: roots.reduce((sum, { id }) => sum + (state.links[id]?.subjectId === subject.id ? (openCounts[id] ?? 0) : 0), 0),
        latest: deliveries.find(({ subjectId }) => subjectId === subject.id) ?? null,
      })),
    unsorted: open.filter(({ id, originKind }) => isRequest(originKind) && !state.links[id]?.subjectId),
    automatic: roots.filter(({ id, originKind }) => !isRequest(originKind) && !state.links[id]?.subjectId),
  };
}

const ALERT_PAUSE_MS = 12 * 60 * 60 * 1000;

/** False when the same emergency of the same task was sent a short time ago. @param {Alert | undefined} last @param {Emergency} emergency @param {Date} now */
export function isNewAlert(last, emergency, now) {
  return last?.emergency !== emergency || now.getTime() - Date.parse(last.at) >= ALERT_PAUSE_MS;
}
