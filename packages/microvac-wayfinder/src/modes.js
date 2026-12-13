// @ts-check
/**
 * The Wayfinder modes and their hooks. Directives follow Matt Pocock's skills
 * `wayfinder` and `grill-with-docs`; the skills themselves are attached to the
 * runs by the core when the company has them installed.
 */

/**
 * @typedef {"standard" | "ask" | "planning"} BaseMode
 * @typedef {{ id?: string | null, identifier?: string | null, title?: string | null, workMode: string }} Task
 * @typedef {{ companyId: string, workMode: string, parent: { id: string, workMode: string, assigneeAgentId: string | null } }} Child
 * @typedef {"parent" | "none" | "perMode"} ChildAssignment
 * @typedef {{ childAssignment: ChildAssignment, agents: Record<string, string> }} AssignmentSettings
 * @typedef {{ model: string, effort?: string | null, provider?: string | null }} RunSettings
 * @typedef {Record<string, RunSettings | null>} ModelByMode
 *   Run settings per mode id; null (or absent) leaves the model to the agent and task routing.
 * @typedef {Partial<AssignmentSettings> & { modelByMode?: ModelByMode }} CompanySettings
 *   A company's override: its child assignment replaces the instance's, its
 *   `modelByMode` entries replace the instance's one mode at a time.
 * @typedef {AssignmentSettings & { modelByMode: ModelByMode, companies: Record<string, CompanySettings> }} WayfinderConfig
 * @typedef {{ companyId: string, workMode: string }} ModeTask
 * @typedef {{
 *   promptSection?(task: Task): string[] | null,
 *   runLiveness?(task: Task): { planExempt?: boolean } | null,
 *   planReview?(task: Task): boolean,
 *   childAssignee?(child: Child): { assigneeAgentId: string | null } | undefined,
 *   runSettings?(task: ModeTask): RunSettings | null,
 * }} ModeHooks
 * @typedef {{ label?: string, description?: string, tabLabel?: string }} ModeTranslation
 * @typedef {{ id: string, label: string, baseMode: BaseMode, description?: string, skill?: string, tab?: { label: string }, translations?: Record<string, ModeTranslation>, hooks?: ModeHooks }} ModeDefinition
 */

/** The modes a Wayfinder task's children take; the Plan child is the core Plan mode. */
export const CHILD_MODES = /** @type {const} */ (["wayfinder.grilling", "wayfinder.research", "planning", "wayfinder.delivery"]);

/**
 * Default `modelByMode` (MON-1663): the modes where the reasoning is the work
 * run on Opus whatever agent holds them. Research, Plan and Delivery are left
 * to the agent's model and task routing's run settings choice.
 * @type {ModelByMode}
 */
export const DEFAULT_MODEL_BY_MODE = {
  "wayfinder.grilling": { model: "claude-opus-5-5", effort: "high", provider: "anthropic" },
  "wayfinder.map": { model: "claude-opus-5-5", effort: "high", provider: "anthropic" },
};

/** @type {readonly ModeDefinition[]} */
export const MODES = [
  {
    id: "wayfinder.map",
    label: "Wayfinder",
    baseMode: "standard",
    skill: "wayfinder",
    description: "Maps an initiative and creates its children: Grilling, Research, Plan, Delivery.",
    // The Map tab; the client face fills it (`src/client.tsx`).
    tab: { label: "Map" },
    translations: { fr: { description: "Cartographie une initiative et crée ses sous-tâches : Interrogatoire, Recherche, Plan, Livraison.", tabLabel: "Carte" } },
    hooks: {
      promptSection: () => [
        "Wayfinder mode directive:",
        "Map the initiative: the destination, what is known, what is open. Do not implement it yourself.",
        "Create sub-tasks of this task for the work, each in its mode: `wayfinder.grilling` to settle open questions with the human, " +
          "`wayfinder.research` for a spike or an investigation, `planning` for the plan, `wayfinder.delivery` for implementation.",
        "Keep the map current in this task's description as children finish, and mark the next step.",
      ],
    },
  },
  {
    id: "wayfinder.grilling",
    label: "Grilling",
    baseMode: "ask",
    skill: "grill-with-docs",
    description: "Asks the human in batches of question cards, writes the decisions down, ends with a plan.",
    translations: { fr: { label: "Interrogatoire", description: "Interroge l'humain par lots de cartes de questions, consigne les décisions, finit par un plan." } },
    hooks: {
      promptSection: () => [
        "Grilling mode directive:",
        "Interview the human relentlessly, in batches of question cards, one decision per question, each with your recommended answer. " +
          "Settle a question yourself when the code or the docs answer it.",
        "As answers come, write them into the repository: glossary terms, ADRs for hard-to-reverse decisions, specs.",
        "When no open question remains, write the plan as this task's plan document and stop: the plan card validates it. Do not implement.",
      ],
      // Asking questions is the work: a run that only asked is progress.
      runLiveness: () => ({ planExempt: true }),
      planReview: () => true,
    },
  },
  {
    id: "wayfinder.research",
    label: "Research",
    baseMode: "standard",
    description: "Spike or investigation; the result is a document on the task.",
    translations: { fr: { label: "Recherche", description: "Prototype jetable ou enquête ; le résultat est un document sur la tâche." } },
    hooks: {
      promptSection: () => [
        "Research mode directive:",
        "Investigate the question against primary sources or with a throwaway spike. Do not ship code.",
        "Write the result as a document on this task: the answer, the evidence, what stays open.",
      ],
    },
  },
  {
    id: "wayfinder.delivery",
    label: "Delivery",
    baseMode: "standard",
    description: "Implementation of a planned piece of the initiative.",
    translations: { fr: { label: "Livraison", description: "Réalisation d'une partie planifiée de l'initiative." } },
  },
];

/**
 * Who gets a child created without assignee under a Wayfinder task.
 * @param {Child} child
 * @param {Pick<WayfinderConfig, "childAssignment" | "agents" | "companies">} config
 * @returns {{ assigneeAgentId: string | null } | undefined}
 */
export function childAssignee(child, config) {
  const company = config.companies[child.companyId];
  // A company override without its own child assignment (only `modelByMode`) keeps the instance's.
  const settings = company?.childAssignment ? company : config;
  switch (settings.childAssignment) {
    case "parent":
      return child.parent.assigneeAgentId ? { assigneeAgentId: child.parent.assigneeAgentId } : undefined;
    case "perMode": {
      const agent = settings.agents?.[child.workMode];
      return agent ? { assigneeAgentId: agent } : undefined;
    }
    default:
      // none: left unassigned for task routing's decider (ADR 0016).
      return undefined;
  }
}

/**
 * The run settings a task of the mode gets in its company: the company's
 * entry for the mode when it has one (null turns it off), else the instance's.
 * @param {ModeTask} task
 * @param {Pick<WayfinderConfig, "modelByMode" | "companies">} config
 * @returns {RunSettings | null}
 */
export function modeRunSettings(task, config) {
  const own = config.companies[task.companyId]?.modelByMode;
  const entry = own && Object.hasOwn(own, task.workMode) ? own[task.workMode] : config.modelByMode[task.workMode];
  if (!entry || typeof entry.model !== "string" || !entry.model.trim()) return null;
  return {
    model: entry.model.trim(),
    effort: typeof entry.effort === "string" && entry.effort.trim() ? entry.effort.trim() : null,
    provider: typeof entry.provider === "string" && entry.provider.trim() ? entry.provider.trim() : null,
  };
}
