// @ts-check
/**
 * The subjects of a company (ADR 0048): reads and changes the state of the
 * plugin, and leaves every rule to `domain/subjects.js`.
 *
 * @typedef {import("./domain/subjects.js").Subjects} Subjects
 * @typedef {import("./domain/subjects.js").Subject} Subject
 * @typedef {import("./domain/subjects.js").Author} Author
 * @typedef {{
 *   read(companyId: string): Promise<Record<string, unknown> | null>,
 *   update(companyId: string, change: (state: Record<string, unknown> | null) => Record<string, unknown>): Promise<Record<string, unknown>>,
 *   goalExists(companyId: string, goalId: string): Promise<boolean>,
 *   comment(companyId: string, taskId: string, body: string, reason: string): Promise<void>,
 *   newId(): string,
 *   now(): Date,
 * }} SubjectPort
 */
import { decideAttachment, needsSubject, visibleSubjects } from "./domain/subjects.js";

export class SubjectError extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.name = "SubjectError";
    this.status = status;
    this.code = code;
  }
}

const REFUSALS = {
  person_chose: "A person already chose the subject of this task",
  subject_closed: "This subject is closed",
};

const ATTACH_INSTRUCTION = `## Subject of this task

This task has no subject yet. A subject is a piece of work that a person can accept in one go, with all the tasks that serve it. The home page shows one line for each subject.

1. Read the subjects: \`microvac subject list\`.
2. Attach this task to the subject that it continues: \`microvac subject attach <task> <subject-id>\`. If none fits, create one with a short title in the language of the task: \`microvac subject create --title "..."\`, then attach the task.

Microvac says your choice on the task. If the answer is \`person_chose\`, a person already chose: keep that choice.`;

/** @param {Record<string, unknown> | null} state @returns {Subjects} */
function subjectsOf(state) {
  return { subjects: {}, links: {}, ...state };
}

/** @param {Subjects} state @param {string} id @returns {Subject} */
function needSubject(state, id) {
  const subject = Object.hasOwn(state.subjects, id) ? state.subjects[id] : undefined;
  if (!subject) throw new SubjectError(404, "subject_not_found", "Subject not found");
  return subject;
}

export class SubjectDesk {
  /** @param {SubjectPort} port */
  constructor(port) {
    this.port = port;
  }

  /**
   * @param {string} companyId
   * @param {(ids: string[]) => Promise<string[]>} readable keeps the tasks the caller can read
   */
  async list(companyId, readable) {
    const state = subjectsOf(await this.port.read(companyId));
    const roots = new Set(await readable(Object.keys(state.links)));
    return {
      subjects: visibleSubjects(state, roots),
      links: Object.entries(state.links)
        .filter(([taskId]) => roots.has(taskId))
        .map(([taskId, link]) => ({ taskId, ...link })),
    };
  }

  /** The subject of a root task, and who chose it. @param {string} companyId @param {string} rootId */
  async subjectOf(companyId, rootId) {
    const state = subjectsOf(await this.port.read(companyId));
    const link = state.links[rootId];
    return { taskId: rootId, subject: link?.subjectId ? needSubject(state, link.subjectId) : null, by: link?.by ?? null };
  }

  /** @param {{ companyId: string, root: { id: string, originKind: string } }} wake */
  async wakeSection({ companyId, root }) {
    const state = subjectsOf(await this.port.read(companyId));
    return needsSubject(state.links[root.id], root.originKind) ? ATTACH_INSTRUCTION : null;
  }

  /** Says on the task which subject an agent chose, so that a person can correct it. @param {string} companyId @param {string} rootId @param {Subject | null} subject */
  async announce(companyId, rootId, subject) {
    const choice = subject ? `Subject: **${subject.title}**.` : "This task has no subject.";
    await this.port.comment(companyId, rootId, `${choice} An agent chose it. You can change it in the Subject menu of this task.`, "task_attached");
  }

  /** @param {string} companyId @param {{ title: string, goalId?: string | null }} input @returns {Promise<Subject>} */
  async create(companyId, { title, goalId = null }) {
    await this.needGoal(companyId, goalId);
    /** @type {Subject} */
    const subject = { id: this.port.newId(), title, goalId, state: "active", createdAt: this.port.now().toISOString() };
    await this.change(companyId, (state) => ({ ...state, subjects: { ...state.subjects, [subject.id]: subject } }));
    return subject;
  }

  /** @param {string} companyId @param {string} id @param {Partial<Pick<Subject, "title" | "goalId" | "state">>} changes @returns {Promise<Subject>} */
  async edit(companyId, id, changes) {
    await this.needGoal(companyId, changes.goalId ?? null);
    const next = await this.change(companyId, (state) => ({
      ...state,
      subjects: { ...state.subjects, [id]: { ...needSubject(state, id), ...changes } },
    }));
    return next.subjects[id];
  }

  /**
   * Links a root task to a subject, or to no subject.
   * @param {string} companyId @param {string} rootId @param {string | null} subjectId @param {Author} by
   */
  async attach(companyId, rootId, subjectId, by) {
    let changed = false;
    const next = await this.change(companyId, (state) => {
      const subject = subjectId === null ? null : needSubject(state, subjectId);
      const decision = decideAttachment(state.links[rootId], subject, by);
      if (decision === "unchanged") return state;
      if (decision !== "attach") throw new SubjectError(409, decision, REFUSALS[decision]);
      changed = true;
      return { ...state, links: { ...state.links, [rootId]: { subjectId, by, at: this.port.now().toISOString() } } };
    });
    return { changed, subject: subjectId === null ? null : next.subjects[subjectId] };
  }

  /** @private @param {string} companyId @param {string | null} goalId */
  async needGoal(companyId, goalId) {
    if (goalId !== null && !(await this.port.goalExists(companyId, goalId))) {
      throw new SubjectError(404, "goal_not_found", "Goal not found");
    }
  }

  /** @private @param {string} companyId @param {(state: Subjects) => Subjects} change */
  async change(companyId, change) {
    return subjectsOf(await this.port.update(companyId, (state) => change(subjectsOf(state))));
  }
}
