/**
 * The Map of a Wayfinder task, as data: its children grouped by mode, the open
 * questions (pending question cards of its Grilling children), the plan, and
 * progress. Pure, so it is tested without a page.
 */

export interface MapChild {
  id: string;
  identifier: string | null;
  title: string;
  status: string;
  workMode: string | null;
}

export interface MapInteraction {
  id: string;
  kind: string;
  status: string;
  payload?: { title?: string | null; questions?: readonly { prompt: string }[] } | null;
}

export interface MapPlanDocument {
  issueId: string;
  document: { title: string | null; updatedAt?: string | Date | null } | null;
}

export interface MapTask {
  id: string;
  ref: string;
  title: string;
  status: string;
  finished: boolean;
}

export interface MapGroup {
  mode: string;
  /** Message key of the group's label (`group.*` in `messages.ts`). */
  labelKey: string;
  tasks: MapTask[];
}

export interface MapQuestion {
  interactionId: string;
  task: MapTask;
  title: string;
  prompts: string[];
}

export interface MapPlan {
  task: MapTask;
  /** Title of the plan document (empty when untitled), or null when the task is a Plan task without one yet. */
  documentTitle: string | null;
}

export interface WayfinderMap {
  groups: MapGroup[];
  questions: MapQuestion[];
  plans: MapPlan[];
  progress: { done: number; total: number };
}

/** Mode order on the Map, with message keys of the labels (`group.*`); anything else goes under "Other". */
export const MAP_GROUPS: readonly { mode: string; labelKey: string }[] = [
  { mode: "wayfinder.grilling", labelKey: "group.grilling" },
  { mode: "wayfinder.research", labelKey: "group.research" },
  { mode: "planning", labelKey: "group.plan" },
  { mode: "wayfinder.delivery", labelKey: "group.delivery" },
];

const OTHER = { mode: "other", labelKey: "group.other" };

const FINISHED = new Set(["done", "cancelled"]);

function toTask(child: MapChild): MapTask {
  return {
    id: child.id,
    ref: child.identifier ?? child.id,
    title: child.title,
    status: child.status,
    finished: FINISHED.has(child.status),
  };
}

/** Pending question cards (`ask_user_questions`) of the Grilling children. */
export function openQuestions(
  children: readonly MapChild[],
  interactionsByIssue: ReadonlyMap<string, readonly MapInteraction[]>,
): MapQuestion[] {
  const questions: MapQuestion[] = [];
  for (const child of children) {
    if (child.workMode !== "wayfinder.grilling" || FINISHED.has(child.status)) continue;
    for (const interaction of interactionsByIssue.get(child.id) ?? []) {
      if (interaction.kind !== "ask_user_questions" || interaction.status !== "pending") continue;
      const prompts = (interaction.payload?.questions ?? []).map((question) => question.prompt);
      questions.push({
        interactionId: interaction.id,
        task: toTask(child),
        title: interaction.payload?.title?.trim() || child.title,
        prompts,
      });
    }
  }
  return questions;
}

/** Children whose questions the Map reads: unfinished Grilling children. */
export function grillingChildren(children: readonly MapChild[]): MapChild[] {
  return children.filter((child) => child.workMode === "wayfinder.grilling" && !FINISHED.has(child.status));
}

export function buildMap(
  children: readonly MapChild[],
  interactionsByIssue: ReadonlyMap<string, readonly MapInteraction[]>,
  planDocuments: readonly MapPlanDocument[],
): WayfinderMap {
  const groups = new Map<string, MapGroup>();
  for (const { mode, labelKey } of [...MAP_GROUPS, OTHER]) groups.set(mode, { mode, labelKey, tasks: [] });
  for (const child of children) {
    const mode = child.workMode && groups.has(child.workMode) ? child.workMode : OTHER.mode;
    groups.get(mode)!.tasks.push(toTask(child));
  }

  const plansByIssue = new Map(planDocuments.filter((entry) => entry.document).map((entry) => [entry.issueId, entry.document!]));
  const plans: MapPlan[] = [];
  for (const child of children) {
    const document = plansByIssue.get(child.id);
    if (document || child.workMode === "planning") {
      plans.push({ task: toTask(child), documentTitle: document ? document.title ?? "" : null });
    }
  }

  const counted = children.filter((child) => child.status !== "cancelled");
  return {
    groups: [...groups.values()].filter((group) => group.tasks.length > 0),
    questions: openQuestions(children, interactionsByIssue),
    plans,
    progress: { done: counted.filter((child) => child.status === "done").length, total: counted.length },
  };
}
