// @ts-check
/**
 * The rules of subjects (ADR 0048), as pure functions: plain data in, plain data out.
 *
 * @typedef {"active" | "set_aside" | "closed"} SubjectState
 * @typedef {{ id: string, title: string, goalId: string | null, state: SubjectState, createdAt: string }} Subject
 * @typedef {"agent" | "person"} Author
 * @typedef {{ subjectId: string | null, by: Author, at: string }} Link A null subject is a choice: "no subject".
 * @typedef {{ subjects: Record<string, Subject>, links: Record<string, Link> }} Subjects Links are keyed by root task.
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
  return link === undefined && originKind === "manual";
}
