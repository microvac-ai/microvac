// @ts-check
/**
 * Pure routing rules of the `task-routing` plugin (`docs/microvac/task-routing.md`):
 * eligibility, candidates, the decider request, reading its answers against
 * the thresholds, and the English trace. No I/O here: `router.js` drives it.
 */

/**
 * @typedef {{ model: string, effort: string | null, provider?: string, whenToUse?: string, agentIds?: string[] }} AllowlistEntry
 *   `agentIds`: the only agents the entry may be chosen for; absent = every agent.
 * @typedef {{
 *   enabled: boolean,
 *   minProbability: number,
 *   minMargin: number,
 *   hesitation: "decision-card" | "fallback-agent",
 *   fallbackAgentId: string | null,
 *   allowlist: AllowlistEntry[],
 *   projectRouting: boolean,
 *   reservedProjects: boolean,
 *   reservations: Record<string, string[]>,
 *   decisionOrder: "project-first" | "together",
 *   pinnedModelAgentIds: string[],
 *   quotaLimit: number,
 *   routeModelForAssigned: boolean,
 * }} CompanySettings
 *   `routeModelForAssigned` (MON-1664): also choose the run settings of a
 *   task created already assigned to an agent, never its agent.
 * @typedef {{
 *   id: string, companyId: string, identifier: string | null, title: string, description: string | null,
 *   status: string, assigneeAgentId: string | null, assigneeUserId: string | null,
 *   projectId: string | null, parentId: string | null, originKind: string, labels: string[],
 *   hidden: boolean, runSettingsSetByHuman: boolean, conversation?: boolean, started?: boolean,
 * }} Task
 *   `runSettingsSetByHuman`: run settings already on the task, whoever set them
 *   (a human, the creating agent, a task mode); `conversation`: an agent chat;
 *   `started`: a run has taken the task.
 * @typedef {{ id: string, name: string, title: string | null, capabilities: string | null, status: string, model: string | null, effort: string | null, provider?: string | null }} Agent
 * @typedef {{ id: string, name: string, description: string | null }} Project
 * @typedef {{ assignee: boolean, project: boolean, runSettings: boolean }} Questions
 */

export const NO_AUTO_ROUTE_LABEL = "no-auto-route";
export const ROUTINE_EXECUTION = "routine_execution";
export const NO_PROJECT = "none";
export const KEEP_MODEL = "keep";
/** Decision model service limit on the serialized request. */
export const MAX_REQUEST_BYTES = 32_000;
/** Service limits on one `choice` question. */
const MAX_OPTIONS = 20;
const MAX_CRITERION_CHARS = 2000;
const MAX_OPTION_KEY_CHARS = 100;
const MAX_STATE_TEXT_CHARS = 6000;

/** @type {CompanySettings} */
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  minProbability: 0.7,
  minMargin: 0.15,
  hesitation: "decision-card",
  fallbackAgentId: null,
  allowlist: [],
  projectRouting: true,
  reservedProjects: true,
  reservations: Object.freeze({}),
  decisionOrder: "project-first",
  pinnedModelAgentIds: [],
  quotaLimit: 90,
  routeModelForAssigned: true,
});

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @param {number} fallback */
function unitInterval(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

/** @param {unknown} value @returns {string | null} */
function text(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * A company's stored settings with defaults filled in; anything malformed
 * falls back to its default.
 * @param {unknown} raw
 * @returns {CompanySettings}
 */
export function normalizeSettings(raw) {
  const value = isRecord(raw) ? raw : {};
  /** @type {AllowlistEntry[]} */
  const allowlist = [];
  if (Array.isArray(value.allowlist)) {
    for (const entry of value.allowlist) {
      if (!isRecord(entry)) continue;
      const model = text(entry.model);
      if (!model) continue;
      const whenToUse = text(entry.whenToUse);
      const provider = text(entry.provider);
      const agentIds = Array.isArray(entry.agentIds) ? [...new Set(entry.agentIds.map(text).filter((id) => id !== null))] : [];
      allowlist.push({
        model,
        effort: text(entry.effort),
        ...(provider ? { provider } : {}),
        ...(whenToUse ? { whenToUse } : {}),
        ...(agentIds.length > 0 ? { agentIds } : {}),
      });
    }
  }
  /** @type {Record<string, string[]>} */
  const reservations = {};
  if (isRecord(value.reservations)) {
    for (const [agentId, list] of Object.entries(value.reservations)) {
      if (!Array.isArray(list)) continue;
      const projectIds = [...new Set(list.map(text).filter((id) => id !== null))];
      if (projectIds.length > 0) reservations[agentId] = projectIds;
    }
  }
  return {
    enabled: value.enabled === true,
    minProbability: unitInterval(value.minProbability, DEFAULT_SETTINGS.minProbability),
    minMargin: unitInterval(value.minMargin, DEFAULT_SETTINGS.minMargin),
    hesitation: value.hesitation === "fallback-agent" ? "fallback-agent" : "decision-card",
    fallbackAgentId: text(value.fallbackAgentId),
    allowlist,
    projectRouting: value.projectRouting !== false,
    reservedProjects: value.reservedProjects !== false,
    reservations,
    decisionOrder: value.decisionOrder === "together" ? "together" : "project-first",
    pinnedModelAgentIds: Array.isArray(value.pinnedModelAgentIds)
      ? [...new Set(value.pinnedModelAgentIds.map(text).filter((id) => id !== null))]
      : [],
    quotaLimit:
      typeof value.quotaLimit === "number" && Number.isFinite(value.quotaLimit) && value.quotaLimit > 0 && value.quotaLimit <= 100
        ? value.quotaLimit
        : DEFAULT_SETTINGS.quotaLimit,
    routeModelForAssigned: value.routeModelForAssigned !== false,
  };
}

/**
 * Whether routing chooses the run settings of a task already assigned to an
 * agent (MON-1664): the switch on, an allowlist, no run settings yet (any
 * already there are final: a human's, the creating agent's, a task mode's),
 * no chat, not started, and an agent whose model is not fixed.
 * @param {Task} task
 * @param {CompanySettings} settings
 */
export function choosesAssignedModel(task, settings) {
  return (
    settings.routeModelForAssigned &&
    settings.allowlist.length > 0 &&
    Boolean(task.assigneeAgentId) &&
    !task.assigneeUserId &&
    !task.runSettingsSetByHuman &&
    !task.conversation &&
    !task.started &&
    !settings.pinnedModelAgentIds.includes(task.assigneeAgentId ?? "")
  );
}

/**
 * Which questions a task needs, or null when routing leaves it alone.
 * `alreadyTriedProject`: the task was routed before (a `task_routing.*`
 * trace): an assigned task gets its project and run settings questions once.
 * @param {Task} task
 * @param {{ settings: CompanySettings, alreadyTriedProject: boolean }} options
 * @returns {Questions | null}
 */
export function questionsFor(task, { settings, alreadyTriedProject }) {
  if (task.hidden || task.originKind === ROUTINE_EXECUTION) return null;
  if (task.labels.some((label) => label.trim().toLowerCase() === NO_AUTO_ROUTE_LABEL)) return null;
  if (task.status !== "todo") return null;
  const askProject = settings.projectRouting && !task.projectId && !task.parentId;
  if (task.assigneeAgentId || task.assigneeUserId) {
    // A task already assigned: never its agent. The project when it is a root
    // task without one, the run settings when none were set (MON-1664), once.
    if (alreadyTriedProject) return null;
    const runSettings = choosesAssignedModel(task, settings);
    return askProject || runSettings ? { assignee: false, project: askProject, runSettings } : null;
  }
  return {
    assignee: true,
    project: askProject,
    runSettings: settings.allowlist.length > 0 && !task.runSettingsSetByHuman,
  };
}

/**
 * Whether an agent is reserved to projects that exclude `projectId` (ADR 0021).
 * A task without project, an agent without reservations or the switch off: no.
 * @param {string} agentId
 * @param {string | null} projectId
 * @param {Pick<CompanySettings, "reservedProjects" | "reservations">} settings
 */
export function isReservedElsewhere(agentId, projectId, settings) {
  if (!projectId || !settings.reservedProjects) return false;
  const reserved = settings.reservations[agentId];
  return Array.isArray(reserved) && reserved.length > 0 && !reserved.includes(projectId);
}

/**
 * Whether an agent is reserved to some projects (ADR 0021), the switch on.
 * @param {string} agentId
 * @param {Pick<CompanySettings, "reservedProjects" | "reservations">} settings
 */
export function isReserved(agentId, settings) {
  const reserved = settings.reservations[agentId];
  return settings.reservedProjects && Array.isArray(reserved) && reserved.length > 0;
}

/**
 * Agents a task can go to: every company agent but paused, terminated or
 * pending approval ones (agents in error stay), minus the excluded ones and,
 * for a task with a project, minus the agents reserved to other projects.
 * A task without project never goes to a reserved agent (ADR 0025).
 * @param {Agent[]} agents
 * @param {Iterable<string>} excluded
 * @param {{ projectId: string | null, settings: Pick<CompanySettings, "reservedProjects" | "reservations"> }} [scope]
 */
export function candidatesFor(agents, excluded, scope) {
  const skip = new Set(excluded);
  return agents.filter(
    (agent) =>
      !skip.has(agent.id) &&
      agent.status !== "paused" &&
      agent.status !== "terminated" &&
      agent.status !== "pending_approval" &&
      !(scope && (scope.projectId ? isReservedElsewhere(agent.id, scope.projectId, scope.settings) : isReserved(agent.id, scope.settings))),
  );
}

/** @param {string} value @param {number} max */
function truncate(value, max) {
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** @param {Agent} agent @param {number} cap */
export function routingCard(agent, cap) {
  const head = agent.title ? `${agent.name} — ${agent.title}` : agent.name;
  const body = agent.capabilities?.trim() || "No routing card.";
  return truncate(`${head}. ${body}`, cap);
}

/** @param {AllowlistEntry} entry */
export function allowlistKey(entry) {
  return truncate(entry.effort ? `${entry.model}@${entry.effort}` : entry.model, MAX_OPTION_KEY_CHARS);
}

/**
 * Whether an entry may be chosen for an agent: entries without `agentIds`
 * serve every agent; an unknown agent (null) only gets those.
 * @param {AllowlistEntry} entry
 * @param {string | null} agentId
 */
export function entryServes(entry, agentId) {
  return !entry.agentIds || entry.agentIds.length === 0 || (agentId !== null && entry.agentIds.includes(agentId));
}

/** @param {AllowlistEntry} entry */
export function allowlistLabel(entry) {
  return entry.effort ? `${entry.model} · ${entry.effort}` : entry.model;
}

/**
 * The decider request: one `choice` question per needed decision, routing
 * cards capped so the whole request stays under the service limit. `project`:
 * the task's own project, sent as authoritative (ADR 0021).
 * @param {{ task: Task, questions: Questions, candidates: Agent[], projects: Project[], allowlist: AllowlistEntry[], project?: Project | null }} input
 */
export function buildRequest({ task, questions, candidates, projects, allowlist, project = null }) {
  /** @type {{ task: { identifier: string | null, title: string, description: string }, project?: { name: string, description: string | null } }} */
  const state = {
    task: {
      identifier: task.identifier,
      title: task.title,
      description: truncate(task.description ?? "", MAX_STATE_TEXT_CHARS),
    },
  };
  if (project) {
    state.project = {
      name: project.name,
      description: project.description ? truncate(project.description, MAX_CRITERION_CHARS) : null,
    };
  }
  const assigneeInstructions = project
    ? "Pick the agent best suited to do this task, from their routing cards. The task belongs to the project given in the state: that project is authoritative, so prefer the agent whose mission covers this project and the request; answer with the agent's key."
    : "Pick the agent best suited to do this task, from their routing cards. Prefer the agent whose mission covers the request; answer with the agent's key.";
  /** @param {number} cardCap */
  const build = (cardCap) => {
    /** @type {Record<string, { type: "choice", instructions: string, criteria: Record<string, string> }>} */
    const decisionQuestions = {};
    if (questions.assignee) {
      decisionQuestions.assignee = {
        type: "choice",
        instructions: assigneeInstructions,
        criteria: Object.fromEntries(candidates.slice(0, MAX_OPTIONS).map((agent) => [agent.id, routingCard(agent, cardCap)])),
      };
    }
    if (questions.project) {
      const listed = projects.slice(0, MAX_OPTIONS - 1);
      decisionQuestions.project = {
        type: "choice",
        instructions: `Pick the project this task belongs to. Answer "${NO_PROJECT}" when no project clearly matches.`,
        criteria: {
          ...Object.fromEntries(
            listed.map((project) => [
              project.id,
              truncate(project.description ? `${project.name}: ${project.description}` : project.name, Math.min(cardCap, MAX_CRITERION_CHARS)),
            ]),
          ),
          [NO_PROJECT]: "No listed project matches this task.",
        },
      };
    }
    if (questions.runSettings) {
      const names = new Map(candidates.map((agent) => [agent.id, agent.name]));
      /** @param {AllowlistEntry} entry */
      const reserved = (entry) => (entry.agentIds ?? []).filter((id) => names.has(id)).map((id) => names.get(id));
      const listed = allowlist
        .filter((entry) => !entry.agentIds || candidates.length === 0 || reserved(entry).length > 0)
        .slice(0, MAX_OPTIONS - 1);
      /** @param {AllowlistEntry} entry */
      const only = (entry) => (entry.agentIds && reserved(entry).length > 0 ? ` (only for ${reserved(entry).join(", ")})` : "");
      decisionQuestions.runSettings = {
        type: "choice",
        instructions: `Pick the cheapest model and reasoning effort that can do this task well: a simple task (triage, check, comment) does not need a strong model; design or hard development does. Options run cheapest first. An option marked "only for" fits only the agents it names. Answer "${KEEP_MODEL}" when the agent's own model fits.`,
        criteria: {
          ...Object.fromEntries(
            listed.map((entry) => [
              allowlistKey(entry),
              truncate(`${allowlistLabel(entry)}${only(entry)}${entry.whenToUse ? `: ${entry.whenToUse}` : ""}`, MAX_CRITERION_CHARS),
            ]),
          ),
          [KEEP_MODEL]: "Keep the agent's model and effort.",
        },
      };
    }
    return { state, questions: decisionQuestions };
  };
  let cap = MAX_CRITERION_CHARS;
  let request = build(cap);
  while (byteLength(request) > MAX_REQUEST_BYTES && cap > 80) {
    cap = Math.floor(cap * 0.75);
    request = build(cap);
  }
  if (byteLength(request) > MAX_REQUEST_BYTES) {
    state.task.description = truncate(state.task.description, 500);
    request = build(cap);
  }
  return request;
}

/** @param {unknown} value */
export function byteLength(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/**
 * @typedef {{ type: string, choice?: string, probabilities?: Record<string, number>, confidence?: number }} Answer
 * @typedef {{ choice: string, top: number, ranked: { key: string, probability: number }[] }} Reading
 */

/**
 * Reads a `choice` answer: the chosen key must be one of the options;
 * probabilities rank the options (missing ones: the confidence, else 0).
 * Returns null for an invalid answer.
 * @param {Answer | undefined} answer
 * @param {string[]} options
 * @returns {Reading | null}
 */
export function readChoice(answer, options) {
  if (!answer || answer.type !== "choice" || typeof answer.choice !== "string" || !options.includes(answer.choice)) return null;
  const probabilities = isRecord(answer.probabilities) ? answer.probabilities : {};
  const ranked = options
    .map((key) => ({ key, probability: typeof probabilities[key] === "number" ? probabilities[key] : 0 }))
    .sort((a, b) => b.probability - a.probability);
  const chosen = ranked.find((entry) => entry.key === answer.choice);
  let top = chosen?.probability ?? 0;
  if (top === 0 && typeof answer.confidence === "number") top = answer.confidence;
  return { choice: answer.choice, top, ranked };
}

/**
 * Whether an answer clears the thresholds: top probability and margin over
 * the best other option.
 * @param {Reading} reading
 * @param {Pick<CompanySettings, "minProbability" | "minMargin">} thresholds
 */
export function isConfident(reading, thresholds) {
  const second = reading.ranked.find((entry) => entry.key !== reading.choice)?.probability ?? 0;
  return reading.top >= thresholds.minProbability && reading.top - second >= thresholds.minMargin;
}

/**
 * The run settings an allowlist answer puts in `assigneeAdapterOverrides.adapterConfig`.
 * The Hermes adapter reads `reasoningEffort`, and `provider` over the agent's own.
 * @param {AllowlistEntry} entry
 */
export function adapterConfigFor(entry) {
  return {
    model: entry.model,
    ...(entry.effort ? { reasoningEffort: entry.effort } : {}),
    ...(entry.provider ? { provider: entry.provider } : {}),
  };
}

/** @param {number} value */
export function percent(value) {
  return `${Math.round(value * 100)} %`;
}

/**
 * The short English comment left on a routed task.
 * `model`: the run settings label (`runSettingsLabel`), the model the run uses.
 * @param {{ agent?: { name: string, probability: number } | null, next?: { name: string, probability: number } | null, project?: string | null, model?: string | null, fallback?: boolean }} trace
 */
export function routedComment(trace) {
  const parts = [];
  if (trace.agent) {
    const head = trace.fallback
      ? `Routed to ${trace.agent.name} (fallback: no confident match)`
      : `Routed to ${trace.agent.name} (${percent(trace.agent.probability)}${trace.next ? `, next: ${trace.next.name} ${percent(trace.next.probability)}` : ""})`;
    parts.push(head);
  }
  if (trace.project) parts.push(trace.agent ? `project ${trace.project}` : `Routed to project ${trace.project}`);
  if (trace.model) parts.push(trace.model);
  return parts.join(" · ");
}
