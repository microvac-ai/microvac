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
 *   notify(companyId: string, title: string, body: string, topic: string, taskId?: string): Promise<void>,
 *   newId(): string,
 *   now(): Date,
 * }} SubjectPort
 */
import { decideAttachment, isNewAlert, isRequest, needsSubject, overview, visibleSubjects } from "./domain/subjects.js";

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

const RESULT_INSTRUCTION = `## Result for the home page

When this work gives something that a person can use or know, say it: \`microvac subject result <task> --text "..."\`. Write one or two short sentences in the language of the task. Say what changed for the person. Do not name commits, pull requests, files or tests. Do not report a step that changes nothing for the person.`;

const ALERT_INSTRUCTION = `## Notify a person

Microvac sends a notification for three emergencies only. Do not use it for a question or a result: these wait on the Decisions page and the home page.

\`microvac subject alert <task> --emergency production_down|security_hole|deadline_today --text "..."\`

Use \`production_down\` when people cannot use a service in production, \`security_hole\` for a hole that someone can use now, \`deadline_today\` when something is lost if the person does nothing today. Write one short sentence in the language of the task.`;

const EMERGENCY_LABELS = { production_down: "Production down", security_hole: "Security hole", deadline_today: "Deadline today" };

/** @param {Record<string, unknown> | null} state @returns {Subjects} */
function subjectsOf(state) {
  return { subjects: {}, links: {}, results: {}, alerts: {}, ...state };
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
    const sections = [ALERT_INSTRUCTION];
    if (isRequest(root.originKind)) sections.unshift(RESULT_INSTRUCTION);
    if (needsSubject(state.links[root.id], root.originKind)) sections.unshift(ATTACH_INSTRUCTION);
    return sections.join("\n\n");
  }

  /**
   * What the home page shows since the last visit.
   * @param {string} companyId @param {string} since
   * @param {{ roots(ids: string[]): Promise<import("./domain/subjects.js").Task[]>, treeStates(ids: string[]): Promise<Record<string, import("./domain/subjects.js").TaskState[]>> }} tasks reads the tasks the caller can read
   */
  async overview(companyId, since, tasks) {
    const state = subjectsOf(await this.port.read(companyId));
    const linked = Object.keys(state.links).filter((taskId) => state.links[taskId].subjectId !== null);
    const [roots, trees] = await Promise.all([tasks.roots([...new Set([...Object.keys(state.links), ...Object.keys(state.results)])]), tasks.treeStates(linked)]);
    return overview(state, roots, trees, since);
  }

  /** The root tasks of a subject. @param {string} companyId @param {string} subjectId */
  async rootsOf(companyId, subjectId) {
    const state = subjectsOf(await this.port.read(companyId));
    needSubject(state, subjectId);
    return Object.keys(state.links).filter((taskId) => state.links[taskId].subjectId === subjectId);
  }

  /** The subject of each task that has one, from the root of each task. @param {string} companyId @param {Record<string, string>} roots */
  async subjectsOfTasks(companyId, roots) {
    const state = subjectsOf(await this.port.read(companyId));
    /** @type {Record<string, { id: string, title: string }>} */
    const found = {};
    for (const [taskId, rootId] of Object.entries(roots)) {
      const subjectId = state.links[rootId]?.subjectId;
      if (subjectId) found[taskId] = { id: subjectId, title: needSubject(state, subjectId).title };
    }
    return found;
  }

  /** Keeps the latest result of a root task. @param {string} companyId @param {string} rootId @param {string} text @param {Author} by */
  async report(companyId, rootId, text, by) {
    const result = { text, by, at: this.port.now().toISOString() };
    await this.change(companyId, (state) => ({ ...state, results: { ...state.results, [rootId]: result } }));
    return { taskId: rootId, ...result };
  }

  /**
   * Notifies the board of an emergency; false when the same one was just sent.
   * @param {string} companyId @param {string} rootId @param {import("./domain/subjects.js").Emergency} emergency @param {string} text
   */
  async alert(companyId, rootId, emergency, text) {
    const now = this.port.now();
    let isNew = false;
    await this.change(companyId, (state) => {
      isNew = isNewAlert(state.alerts[rootId], emergency, now);
      return isNew ? { ...state, alerts: { ...state.alerts, [rootId]: { emergency, at: now.toISOString() } } } : state;
    });
    if (isNew) await this.port.notify(companyId, text, EMERGENCY_LABELS[emergency], "emergency", rootId);
    return isNew;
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
