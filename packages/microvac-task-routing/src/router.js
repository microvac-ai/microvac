// @ts-check
/**
 * The routing loop of the `task-routing` plugin: reacts to task events,
 * sweeps for missed tasks, asks the decider and applies the answers through
 * the server's task routing port (`server/src/microvac/task-routing/port.ts`).
 */
import {
  adapterConfigFor,
  buildRequest,
  candidatesFor,
  isConfident,
  isReservedElsewhere,
  NO_PROJECT,
  normalizeSettings,
  percent,
  questionsFor,
  readChoice,
  routedComment,
} from "./routing.js";
import { chooseRunSettings, providersInPlay, runSettingsLabel } from "./run-settings.js";

/**
 * @typedef {import("./routing.js").Task} Task
 * @typedef {import("./routing.js").Agent} Agent
 * @typedef {import("./routing.js").Project} Project
 * @typedef {import("./routing.js").CompanySettings} CompanySettings
 * @typedef {import("./routing.js").AllowlistEntry} AllowlistEntry
 * @typedef {{ assigneeAgentId?: string, projectId?: string, adapterConfig?: Record<string, unknown>, runSettingsFor?: string }} RoutingPatch
 *   `runSettingsFor`: the assignee the run settings were chosen for; the port
 *   applies nothing if the task changed hands meanwhile.
 * @typedef {{ action: string, comment: string | null, details: Record<string, unknown> }} RoutingTrace
 * @typedef {{ questionId: string, optionIds: string[] }} CardAnswer
 * @typedef {{
 *   status: "succeeded", invocationId: string, answers: Record<string, import("./routing.js").Answer>,
 * } | { status: "unavailable", reason: string } | { status: "failed", invocationId: string, errorCode: string }} DecisionResult
 * @typedef {{
 *   companies(): Promise<string[]>,
 *   settings(companyId: string): Promise<unknown>,
 *   task(companyId: string, issueId: string): Promise<Task | null>,
 *   eligibleTaskIds(companyId: string, limit: number, options?: { modelForAssigned?: { excludedAgentIds: string[] } | null }): Promise<string[]>,
 *   ancestorProjectId(companyId: string, issueId: string): Promise<string | null>,
 *   lastUnassignedAgentId(companyId: string, issueId: string): Promise<string | null>,
 *   refusedAgentIds(companyId: string, issueId: string): Promise<string[]>,
 *   routedBefore(companyId: string, issueId: string): Promise<boolean>,
 *   pendingCard(companyId: string, issueId: string): Promise<boolean>,
 *   agents(companyId: string): Promise<Agent[]>,
 *   projects(companyId: string): Promise<Project[]>,
 *   decide(companyId: string, issueId: string, request: unknown): Promise<DecisionResult>,
 *   apply(companyId: string, issueId: string, patch: RoutingPatch, trace: RoutingTrace): Promise<boolean>,
 *   postCard(companyId: string, issueId: string, card: { idempotencyKey: string, title: string, payload: unknown }): Promise<string | null>,
 *   card(companyId: string, interactionId: string): Promise<{ issueId: string, idempotencyKey: string | null, answers: CardAnswer[] } | null>,
 *   hesitation(companyId: string, issueId: string, interactionId: string): Promise<Record<string, unknown> | null>,
 *   log(companyId: string, issueId: string, action: string, details: Record<string, unknown>): Promise<void>,
 * }} TaskRoutingPort
 * @typedef {"applied" | "hesitated" | "failed" | "unavailable" | "skipped"} Outcome
 */

export const CARD_KEY_PREFIX = "task-routing:";
const SWEEP_BATCH = 25;
const CARD_OPTIONS = 3;
/** Refusals of the same task that turn its next routing into a hesitation. */
export const MAX_REFUSALS = 2;
/** Activity actions this plugin writes. */
export const ACTIONS = Object.freeze({
  applied: "task_routing.applied",
  hesitated: "task_routing.hesitated",
  failed: "task_routing.failed",
});

/** Task fields whose change can make a task (in)eligible. */
const ROUTING_FIELDS = ["status", "assigneeAgentId", "assigneeUserId"];

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class TaskRouter {
  /**
   * @param {TaskRoutingPort} port
   * @param {{
   *   debounceMs?: number,
   *   logger?: { warn(data: unknown, message?: string): void },
   *   usage?: (providers: string[]) => Promise<Record<string, number>>,
   * }} [options] `usage`: used percent per provider (`quotas.js`); none: quotas unknown.
   */
  constructor(port, options = {}) {
    this.port = port;
    this.usage = options.usage ?? (async () => ({}));
    this.debounceMs = options.debounceMs ?? 1500;
    this.logger = options.logger ?? console;
    /** @type {Map<string, Promise<Outcome>>} */
    this.inFlight = new Map();
    /** @type {Map<string, ReturnType<typeof setTimeout>>} */
    this.timers = new Map();
    this.stopped = false;
    /** @type {Promise<unknown> | null} */
    this.sweeping = null;
  }

  stop() {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  /**
   * A company live event. Task creations and status / assignee changes
   * schedule a routing; an answered task routing card applies its choice.
   * @param {{ companyId: string, type: string, payload: Record<string, unknown> }} event
   */
  handleEvent(event) {
    if (this.stopped || event.type !== "activity.logged") return;
    const payload = event.payload;
    if (payload.entityType !== "issue" || typeof payload.entityId !== "string") return;
    const details = isRecord(payload.details) ? payload.details : {};
    if (payload.action === "issue.created" || payload.action === "issue.released") {
      this.schedule(event.companyId, payload.entityId);
    } else if (payload.action === "issue.updated") {
      if (ROUTING_FIELDS.some((field) => field in details)) this.schedule(event.companyId, payload.entityId);
    } else if (payload.action === "issue.thread_interaction_answered" && typeof details.interactionId === "string") {
      void this.guard(this.answer(event.companyId, details.interactionId));
    }
  }

  /** @param {string} companyId @param {string} issueId */
  schedule(companyId, issueId) {
    const existing = this.timers.get(issueId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.timers.delete(issueId);
      void this.guard(this.route(companyId, issueId));
    }, this.debounceMs);
    /** @type {{ unref?: () => void }} */ (/** @type {unknown} */ (timer)).unref?.();
    this.timers.set(issueId, timer);
  }

  /** @template T @param {Promise<T>} work */
  async guard(work) {
    try {
      return await work;
    } catch (error) {
      this.logger.warn({ err: error }, "task routing failed");
      return undefined;
    }
  }

  /** Routes the eligible tasks of every enabled company, a batch per company. */
  sweep() {
    if (this.sweeping) return this.sweeping;
    this.sweeping = (async () => {
      try {
        for (const companyId of await this.port.companies()) {
          if (this.stopped) return;
          const settings = normalizeSettings(await this.port.settings(companyId));
          if (!settings.enabled) continue;
          // Assigned tasks without run settings too (MON-1664), but the
          // agents whose model is fixed.
          const modelForAssigned =
            settings.routeModelForAssigned && settings.allowlist.length > 0
              ? { excludedAgentIds: settings.pinnedModelAgentIds }
              : null;
          for (const issueId of await this.port.eligibleTaskIds(companyId, SWEEP_BATCH, { modelForAssigned })) {
            if (this.stopped) return;
            const outcome = await this.guard(this.route(companyId, issueId));
            // The decision model is off for this company: the next sweep retries.
            if (outcome === "unavailable") break;
          }
        }
      } finally {
        this.sweeping = null;
      }
    })();
    return this.sweeping;
  }

  /**
   * Routes one task: inherits a project, asks the decider (the project first,
   * then the agent, by default), applies its answers in one update or follows
   * the hesitation policy.
   * @param {string} companyId
   * @param {string} issueId
   * @returns {Promise<Outcome>}
   */
  async route(companyId, issueId) {
    if (this.inFlight.has(issueId)) return "skipped";
    const work = this.routeOnce(companyId, issueId);
    this.inFlight.set(issueId, work);
    try {
      return await work;
    } finally {
      this.inFlight.delete(issueId);
    }
  }

  /**
   * Routes a task just created and waits for it, joining a routing already
   * under way: the server holds the assignee's first wake on it (hook
   * `issue.assignmentWake.before`), so the first run uses the run settings
   * chosen (MON-1664). Never throws.
   * @param {string} companyId
   * @param {string} issueId
   * @returns {Promise<Outcome | undefined>}
   */
  async settle(companyId, issueId) {
    if (this.stopped) return "skipped";
    const pending = this.timers.get(issueId);
    if (pending) {
      clearTimeout(pending);
      this.timers.delete(issueId);
    }
    const running = this.inFlight.get(issueId);
    return this.guard(running ?? this.route(companyId, issueId));
  }

  /** @param {string} companyId @param {string} issueId @returns {Promise<Outcome>} */
  async routeOnce(companyId, issueId) {
    const settings = normalizeSettings(await this.port.settings(companyId));
    if (!settings.enabled) return "skipped";
    let task = await this.port.task(companyId, issueId);
    if (!task || task.status !== "todo") return "skipped";

    if (settings.projectRouting && task.parentId && !task.projectId && !task.hidden) {
      const inherited = await this.port.ancestorProjectId(companyId, issueId);
      if (inherited) {
        await this.port.apply(companyId, issueId, { projectId: inherited }, {
          action: ACTIONS.applied,
          comment: null,
          details: { projectId: inherited, source: "ancestor" },
        });
        task = await this.port.task(companyId, issueId);
        if (!task) return "skipped";
      }
    }

    const assigned = Boolean(task.assigneeAgentId || task.assigneeUserId);
    const alreadyTriedProject = assigned ? await this.port.routedBefore(companyId, issueId) : false;
    const questions = questionsFor(task, { settings, alreadyTriedProject });
    if (!questions) return "skipped";
    if (questions.assignee && (await this.port.pendingCard(companyId, issueId))) return "skipped";

    const agents = questions.assignee || questions.runSettings ? await this.port.agents(companyId) : [];
    const removed = questions.assignee ? await this.port.lastUnassignedAgentId(companyId, issueId) : null;
    // Agents that refused this task after a routing (ADR 0021): never again.
    const refused = questions.assignee ? await this.port.refusedAgentIds(companyId, issueId) : [];
    const excluded = [...new Set([...(removed ? [removed] : []), ...refused])];
    const needProjects = questions.project || (questions.assignee && Boolean(task.projectId));
    const projects = needProjects ? await this.port.projects(companyId) : [];
    if (questions.project && projects.length === 0) questions.project = false;

    // Decision order (ADR 0025): project first, then the agent among that
    // project's candidates, unless the company keeps one call for both.
    const projectFirst = settings.decisionOrder === "project-first" && questions.assignee && questions.project;
    /** @type {import("./routing.js").Reading | null} */
    let project = null;
    let projectInvocationId = "";
    if (projectFirst) {
      const projectQuestion = { assignee: false, project: true, runSettings: false };
      const first = buildRequest({ task, questions: projectQuestion, candidates: [], projects, allowlist: settings.allowlist });
      const decided = await this.port.decide(companyId, issueId, first);
      if (decided.status === "unavailable") return "unavailable";
      if (decided.status === "failed") {
        await this.port.log(companyId, issueId, ACTIONS.failed, { reason: decided.errorCode, invocationId: decided.invocationId });
        return "failed";
      }
      projectInvocationId = decided.invocationId;
      project = readChoice(decided.answers.project, Object.keys(first.questions.project?.criteria ?? {}));
      if (!project) {
        await this.port.log(companyId, issueId, ACTIONS.failed, { reason: "invalid_answer", invocationId: decided.invocationId });
        return "failed";
      }
    }
    const chosenProjectId =
      project && project.choice !== NO_PROJECT && isConfident(project, settings) ? project.choice : null;
    const scopeProjectId = chosenProjectId ?? task.projectId;

    // A task already assigned (MON-1664): its agent is the only one the run
    // settings are chosen for, and the decider sees no routing card.
    const owner = !questions.assignee && task.assigneeAgentId
      ? agents.find((agent) => agent.id === task.assigneeAgentId) ?? null
      : null;
    if (!questions.assignee && questions.runSettings && !owner) questions.runSettings = false;
    const candidates = questions.assignee
      ? candidatesFor(agents, excluded, { projectId: scopeProjectId, settings })
      : owner && questions.runSettings ? [owner] : [];
    if (questions.assignee && candidates.length === 0) {
      await this.port.log(companyId, issueId, ACTIONS.failed, { reason: "no_candidates", ...(projectInvocationId ? { invocationId: projectInvocationId } : {}) });
      return "failed";
    }
    const taskProject = scopeProjectId ? projects.find((entry) => entry.id === scopeProjectId) ?? null : null;
    // A single candidate needs no decision (a choice needs two options).
    const sole = questions.assignee && candidates.length === 1 ? candidates[0] : null;
    const routingAssignee = questions.assignee;
    const asked = { ...questions, project: questions.project && !projectFirst, assignee: questions.assignee && !sole };
    if (!routingAssignee && !asked.project && !asked.runSettings) return "skipped";

    const request = buildRequest({ task, questions: asked, candidates, projects, allowlist: settings.allowlist, project: taskProject });
    /** @type {DecisionResult} */
    let result = { status: "succeeded", invocationId: "", answers: {} };
    if (Object.keys(request.questions).length > 0) {
      result = await this.port.decide(companyId, issueId, request);
      if (result.status === "unavailable") return "unavailable";
      if (result.status === "failed") {
        await this.port.log(companyId, issueId, ACTIONS.failed, { reason: result.errorCode, invocationId: result.invocationId });
        return "failed";
      }
    }
    const answers = result.answers;

    const assignee = sole
      ? { choice: sole.id, top: 1, ranked: [{ key: sole.id, probability: 1 }] }
      : asked.assignee
        ? readChoice(answers.assignee, Object.keys(request.questions.assignee?.criteria ?? {}))
        : null;
    if (asked.project) project = readChoice(answers.project, Object.keys(request.questions.project?.criteria ?? {}));
    const runSettings = asked.runSettings
      ? readChoice(answers.runSettings, Object.keys(request.questions.runSettings?.criteria ?? {}))
      : null;
    if ((routingAssignee && !assignee) || (asked.project && !project) || (asked.runSettings && !runSettings)) {
      await this.port.log(companyId, issueId, ACTIONS.failed, { reason: "invalid_answer", invocationId: result.invocationId });
      return "failed";
    }

    /** @type {RoutingPatch} */
    const patch = {};
    /** @type {Record<string, unknown>} */
    const details = {
      ...(projectInvocationId ? { projectInvocationId } : {}),
      ...(result.invocationId ? { invocationId: result.invocationId } : {}),
    };
    let projectName = null;
    if (project && project.choice !== NO_PROJECT && isConfident(project, settings)) {
      patch.projectId = project.choice;
      projectName = projects.find((entry) => entry.id === project.choice)?.name ?? null;
      details.projectId = project.choice;
      details.projectProbability = project.top;
    }
    const usage = asked.runSettings ? await this.readUsage(settings, owner ? [owner] : agents) : {};
    /**
     * The run settings for the agent the task goes to: never over a fixed
     * model or a low quota (MON-1368). Sets the override and the trace.
     * @param {Agent} agent
     */
    const runSettingsFor = (agent) => {
      const choice = chooseRunSettings({ reading: runSettings, agent, settings, usage });
      if (choice.entry) patch.adapterConfig = adapterConfigFor(choice.entry);
      else delete patch.adapterConfig;
      if (choice.model) details.runSettings = { model: choice.model, effort: choice.effort, source: choice.source, ...(choice.quota ? { quota: choice.quota } : {}) };
      else delete details.runSettings;
      return runSettingsLabel(choice);
    };

    if (!assignee) {
      // An assigned task: the project question on a root task, the run
      // settings one (MON-1664), never its agent. A project the assignee is
      // reserved away from is inconsistent: not applied.
      /** @type {Record<string, unknown> | null} */
      let projectHesitation = null;
      if (patch.projectId && task.assigneeAgentId && isReservedElsewhere(task.assigneeAgentId, patch.projectId, settings)) {
        projectHesitation = { question: "project", reason: "inconsistent_project" };
      } else if (asked.project && !patch.projectId) {
        projectHesitation = { question: "project" };
      }
      if (owner && asked.runSettings) return this.applyAssigned(companyId, issueId, { owner, patch, details, projectName, projectHesitation, runSettingsFor });
      if (projectHesitation) {
        await this.port.log(companyId, issueId, ACTIONS.hesitated, { ...details, ...projectHesitation });
        return "hesitated";
      }
      if (!patch.projectId) return "skipped";
      const applied = await this.port.apply(companyId, issueId, patch, {
        action: ACTIONS.applied,
        comment: routedComment({ project: projectName }),
        details,
      });
      return applied ? "applied" : "skipped";
    }

    const nameOf = (/** @type {string} */ id) => agents.find((agent) => agent.id === id)?.name ?? id;
    const next = assignee.ranked.find((option) => option.key !== assignee.choice);
    details.agentProbability = assignee.top;
    // One decider call, then a consistency check (ADR 0021): a project paired
    // with an agent reserved to other projects is a hesitation, not a retry.
    const inconsistent = Boolean(patch.projectId) && isReservedElsewhere(assignee.choice, patch.projectId ?? null, settings);
    const refusedTwice = refused.length >= MAX_REFUSALS;
    if (inconsistent) details.reason = "inconsistent_project";
    else if (refusedTwice) details.reason = "refused_twice";
    const agentOf = (/** @type {string} */ id) =>
      agents.find((agent) => agent.id === id) ?? { id, name: id, title: null, capabilities: null, status: "idle", model: null, effort: null };
    if (!inconsistent && !refusedTwice && isConfident(assignee, settings)) {
      const model = runSettingsFor(agentOf(assignee.choice));
      const applied = await this.port.apply(companyId, issueId, { ...patch, assigneeAgentId: assignee.choice }, {
        action: ACTIONS.applied,
        comment: routedComment({
          agent: { name: nameOf(assignee.choice), probability: assignee.top },
          next: next && next.probability > 0 ? { name: nameOf(next.key), probability: next.probability } : null,
          project: projectName,
          model,
        }),
        details: { ...details, agentId: assignee.choice },
      });
      return applied ? "applied" : "skipped";
    }

    // The card and the fallback only offer agents consistent with the
    // project that goes with them, and never one that refused the task.
    const consistent = assignee.ranked.filter((option) => !isReservedElsewhere(option.key, patch.projectId ?? task.projectId, settings));
    const offered = consistent.length > 0 ? consistent : assignee.ranked;
    const ranking = offered.map((option) => ({ agentId: option.key, probability: option.probability }));
    const fallback =
      settings.hesitation === "fallback-agent" && settings.fallbackAgentId
        ? candidatesFor(agents, refused, { projectId: patch.projectId ?? task.projectId, settings }).find(
            (agent) => agent.id === settings.fallbackAgentId,
          ) ?? null
        : null;
    if (fallback) {
      const model = runSettingsFor(fallback);
      const applied = await this.port.apply(companyId, issueId, { ...patch, assigneeAgentId: fallback.id }, {
        action: ACTIONS.hesitated,
        comment: routedComment({ agent: { name: fallback.name, probability: assignee.top }, fallback: true, project: projectName, model }),
        details: { ...details, policy: "fallback-agent", agentId: fallback.id, ranking: ranking.slice(0, CARD_OPTIONS) },
      });
      return applied ? "applied" : "skipped";
    }

    // The agent is chosen on the card: its fixed model is honoured on the answer.
    runSettingsFor(agentOf(""));
    const top = offered.slice(0, CARD_OPTIONS);
    const reference = task.identifier ?? task.id;
    const taskTitle = task.title.slice(0, 500).replace(/[\\`*_\[\]<>]/g, "\\$&");
    const context = [
      projectName ?? taskProject?.name ? `Project: ${projectName ?? taskProject?.name}` : null,
      task.description?.trim().slice(0, 1500) || null,
    ].filter(Boolean).join("\n\n");
    const interactionId = await this.port.postCard(companyId, issueId, {
      idempotencyKey: `${CARD_KEY_PREFIX}${issueId}:${result.invocationId || projectInvocationId}`,
      title: "Who should take this task?",
      payload: {
        version: 1,
        title: "Who should take this task?",
        submitLabel: "Assign",
        questions: [
          {
            id: "assignee",
            prompt: `[${reference}](/issues/${encodeURIComponent(reference)}) — ${taskTitle}`,
            ...(context ? { helpText: context } : {}),
            selectionMode: "single",
            required: true,
            options: top.map((option) => {
              const agent = agents.find((candidate) => candidate.id === option.key);
              return {
                id: option.key,
                label: `${agent?.name ?? option.key} (${percent(option.probability)})`,
                ...(agent?.title ? { description: agent.title } : {}),
              };
            }),
          },
        ],
      },
    });
    await this.port.log(companyId, issueId, ACTIONS.hesitated, {
      ...details,
      policy: "decision-card",
      interactionId,
      ranking: ranking.slice(0, CARD_OPTIONS),
      ...(patch.adapterConfig ? { adapterConfig: patch.adapterConfig } : {}),
    });
    return "hesitated";
  }

  /**
   * Applies the run settings chosen for a task's own agent (MON-1664), with
   * its project when one was decided: never a new agent, never a wake (the
   * assignment woke it). Keeping the agent's model writes nothing but the
   * trace, which marks the task decided: neither the event path nor the
   * sweep asks again.
   * @param {string} companyId
   * @param {string} issueId
   * @param {{
   *   owner: Agent, patch: RoutingPatch, details: Record<string, unknown>, projectName: string | null,
   *   projectHesitation: Record<string, unknown> | null, runSettingsFor: (agent: Agent) => string | null,
   * }} input
   * @returns {Promise<Outcome>}
   */
  async applyAssigned(companyId, issueId, { owner, patch, details, projectName, projectHesitation, runSettingsFor }) {
    let project = projectName;
    if (projectHesitation) {
      delete patch.projectId;
      delete details.projectId;
      delete details.projectProbability;
      details.project = projectHesitation;
      project = null;
    }
    const model = runSettingsFor(owner);
    patch.runSettingsFor = owner.id;
    const trace = { ...details, runSettingsFor: owner.id };
    if (!patch.adapterConfig && !patch.projectId) {
      await this.port.log(companyId, issueId, ACTIONS.applied, trace);
      return "applied";
    }
    const head = project ? `Routed to project ${project}` : null;
    const runSettings = patch.adapterConfig && model ? `Run settings chosen by task routing: ${model}` : model;
    const applied = await this.port.apply(companyId, issueId, patch, {
      action: ACTIONS.applied,
      comment: [head, runSettings].filter(Boolean).join(" · ") || null,
      details: trace,
    });
    return applied ? "applied" : "skipped";
  }

  /**
   * Used percent per provider in play; unknown (empty) when it cannot be read.
   * @param {CompanySettings} settings
   * @param {Agent[]} agents
   * @returns {Promise<Record<string, number>>}
   */
  async readUsage(settings, agents) {
    const providers = providersInPlay(settings.allowlist, agents);
    if (providers.length === 0) return {};
    try {
      return await this.usage(providers);
    } catch (error) {
      this.logger.warn({ err: error }, "task routing: provider quota unreadable");
      return {};
    }
  }

  /**
   * An answered task routing card: assigns the chosen agent, with the
   * project and run settings decided at hesitation time, in one update.
   * @param {string} companyId
   * @param {string} interactionId
   * @returns {Promise<Outcome>}
   */
  async answer(companyId, interactionId) {
    const card = await this.port.card(companyId, interactionId);
    if (!card || !card.idempotencyKey?.startsWith(CARD_KEY_PREFIX)) return "skipped";
    const agentId = card.answers.find((answer) => answer.questionId === "assignee")?.optionIds[0];
    if (!agentId) return "skipped";
    const task = await this.port.task(companyId, card.issueId);
    if (!task || task.assigneeAgentId || task.assigneeUserId) return "skipped";
    const agent = (await this.port.agents(companyId)).find((candidate) => candidate.id === agentId);
    if (!agent) return "skipped";
    const hesitation = (await this.port.hesitation(companyId, card.issueId, interactionId)) ?? {};
    /** @type {RoutingPatch} */
    const patch = { assigneeAgentId: agent.id };
    if (typeof hesitation.projectId === "string" && !task.projectId) patch.projectId = hesitation.projectId;
    const settings = normalizeSettings(await this.port.settings(companyId));
    const pinned = settings.pinnedModelAgentIds.includes(agent.id);
    if (isRecord(hesitation.adapterConfig) && !pinned) patch.adapterConfig = hesitation.adapterConfig;
    const override = patch.adapterConfig;
    const model = runSettingsLabel(
      override && typeof override.model === "string"
        ? { entry: null, model: override.model, effort: typeof override.reasoningEffort === "string" ? override.reasoningEffort : null, source: "decider" }
        : { entry: null, model: agent.model, effort: agent.effort, source: pinned ? "pinned" : "agent" },
    );
    const applied = await this.port.apply(companyId, card.issueId, patch, {
      action: ACTIONS.applied,
      comment: `Routed to ${agent.name} (chosen on the decision card)${model ? ` · ${model}` : ""}`,
      details: { source: "decision-card", interactionId, agentId: agent.id, ...(patch.projectId ? { projectId: patch.projectId } : {}) },
    });
    return applied ? "applied" : "skipped";
  }
}
