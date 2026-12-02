import { BLOCK_REASON_QUERY_PARAM, type Issue } from "@paperclipai/shared";
import { api } from "@/api/client";
import { issuesApi } from "@/api/issues";
import { taskRetryNotStartedReason } from "@/hooks/useTaskRetry";
import { createUuid } from "@/lib/uuid";

/**
 * Task access for client plugins (Microvac UI 1.2). Thin wrappers over the
 * board API client, so a plugin never builds request paths itself and
 * upstream changes to the client are absorbed here.
 */

export interface TaskListFilters {
  /** Statuses, comma separated (e.g. `blocked`). */
  status?: string;
  /** Block reason ids (`*`: any registered reason); see `docs/microvac/block-reasons.md`. */
  blockReason?: string | readonly string[];
  /** Adds `blockedBy` (the tasks blocking each one) to the rows. */
  includeBlockedBy?: boolean;
}

const PAGE_SIZE = 500;

/** Every task of the company matching `filters`, all pages read (oldest id first). */
async function list(companyId: string, filters: TaskListFilters = {}): Promise<Issue[]> {
  const tasks = new Map<string, Issue>();
  let afterId: string | undefined;
  for (;;) {
    const params = new URLSearchParams();
    if (filters.status) params.set("status", filters.status);
    const blockReason = typeof filters.blockReason === "string" ? filters.blockReason : filters.blockReason?.join(",");
    if (blockReason) params.set(BLOCK_REASON_QUERY_PARAM, blockReason);
    if (filters.includeBlockedBy) params.set("includeBlockedBy", "true");
    params.set("limit", String(PAGE_SIZE));
    params.set("sortField", "id");
    params.set("sortDir", "asc");
    if (afterId) params.set("afterId", afterId);
    const page = await api.get<Issue[]>(`/companies/${encodeURIComponent(companyId)}/issues?${params.toString()}`);
    for (const task of page) tasks.set(task.id, task);
    if (page.length < PAGE_SIZE) return [...tasks.values()];
    afterId = page[page.length - 1]!.id;
  }
}

/** Changes a task (`PATCH /issues/:id`): status, assignee, ... */
function update(id: string, patch: Record<string, unknown>) {
  return issuesApi.update(id, patch);
}

/** Creates a task in the company (`parentId` makes it a subtask). */
function create(companyId: string, data: Record<string, unknown>): Promise<Issue> {
  return issuesApi.create(companyId, data);
}

export interface TaskRetryOutcome {
  /** Whether a new run was started (or queued). */
  started: boolean;
  /** Why nothing started, in words for the user; `null` when it started. */
  message: string | null;
}

/**
 * Retries the task's last run (`POST /issues/:id/retry`), observing the run the
 * task shows now, as the task page's Retry button does.
 */
async function retry(
  task: Pick<Issue, "id"> & Partial<Pick<Issue, "interruption" | "executionBlocker">>,
): Promise<TaskRetryOutcome> {
  const result = await issuesApi.retryTask(task.id, {
    idempotencyKey: createUuid(),
    observedRunId: task.interruption?.observedRunId ?? task.executionBlocker?.runId ?? null,
    ...(task.interruption?.retryAction === "move_forward" ? { retryAction: "move_forward" as const } : {}),
  });
  const message = taskRetryNotStartedReason(result);
  return { started: message === null, message };
}

export const tasks = Object.freeze({ list, update, create, retry });
