/**
 * The Microvac Blocked page (`docs/microvac/decisions.md`): blocked tasks,
 * one group per block reason, each with its detail, a link to the issue and
 * the actions Retry run, Reassign, Unblock and Report to agent.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  api,
  AssigneePicker,
  Badge,
  blockReasons,
  Button,
  cn,
  icons,
  Link,
  relativeTime,
  tasks,
  useQuery,
  useQueryClient,
  useSelectedCompany,
  useToast,
} from "@microvac/ui";
import {
  blockedDetail,
  blockStatus,
  readSortMode,
  reportSubtask,
  waitingOnText,
  writeSortMode,
  type BlockedGroup,
  type SortMode,
} from "./model.js";
import type { AssigneeValue, BlockedTask } from "./types.js";
import { blockedTasksQueryKey, useBlockedTasks } from "./useBlockedTasks.js";

/** The configured "Report to agent" target, synced from the host face. */
export interface ReportTarget {
  get(): string | undefined;
  subscribe?(listener: () => void): () => void;
}

const NO_TARGET: ReportTarget = { get: () => undefined };
const noSubscription = () => () => {};

export function useReportAgentId(target: ReportTarget): string | null {
  const value = useSyncExternalStore(target.subscribe ?? noSubscription, () => target.get(), () => target.get());
  const id = typeof value === "string" ? value.trim() : "";
  return id || null;
}

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined;
}

/**
 * The page's sort mode (MON-1157), persisted per company (`sortModeStorageKey`
 * in `model.ts`) so it survives a reload; defaults to `by_type` until a choice
 * is saved.
 */
function useSortMode(companyId: string): [SortMode, (mode: SortMode) => void] {
  const [mode, setMode] = useState<SortMode>(() => readSortMode(companyId));
  useEffect(() => {
    setMode(readSortMode(companyId));
  }, [companyId]);
  const update = useCallback(
    (next: SortMode) => {
      writeSortMode(companyId, next);
      setMode(next);
    },
    [companyId],
  );
  return [mode, update];
}

/**
 * The company's Daneel (ADR 0013), the default "Report to agent" target when
 * the setting is empty. `null` when the Daneel plugin does not run.
 */
export function useDaneelAgentId(companyId: string | null, enabled: boolean): string | null {
  const query = useQuery({
    queryKey: ["microvac-daneel", companyId ?? ""],
    queryFn: () =>
      api
        .get<{ agent: { id: string } | null }>(`/microvac/daneel/companies/${encodeURIComponent(companyId!)}`)
        .catch(() => ({ agent: null })),
    enabled: enabled && Boolean(companyId),
  });
  return enabled ? (query.data?.agent?.id ?? null) : null;
}

export function createBlockedPage(target: ReportTarget = NO_TARGET) {
  return function BlockedPage() {
    const { companyId } = useSelectedCompany();
    const configuredAgentId = useReportAgentId(target);
    const daneelAgentId = useDaneelAgentId(companyId, configuredAgentId === null);
    const reportAgentId = configuredAgentId ?? daneelAgentId;
    if (!companyId) return <p className="p-4 text-sm text-muted-foreground">Select a company to see its blocked tasks.</p>;
    return <BlockedList companyId={companyId} reportAgentId={reportAgentId} />;
  };
}

function BlockedList({ companyId, reportAgentId }: { companyId: string; reportAgentId: string | null }) {
  const state = useBlockedTasks(companyId);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<Record<string, string | undefined>>({});
  const [sortMode, setSortMode] = useSortMode(companyId);

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["issues", companyId] }),
    [queryClient, companyId],
  );

  const run = useCallback(
    async (task: BlockedTask, action: string, work: () => Promise<void>) => {
      setBusy((current) => ({ ...current, [task.id]: action }));
      try {
        await work();
        await refresh();
      } finally {
        setBusy((current) => ({ ...current, [task.id]: undefined }));
      }
    },
    [refresh],
  );

  const actions: TaskActions = {
    retry: (task) =>
      run(task, "retry", async () => {
        try {
          const outcome = await tasks.retry(task);
          toast(outcome.started ? { title: "Run restarted", tone: "success" } : { title: "Nothing started", body: outcome.message ?? undefined, tone: "warn" });
        } catch (error) {
          toast({ title: "Retry failed", body: errorMessage(error), tone: "error" });
        }
      }),
    reassign: (task, next) =>
      run(task, "reassign", async () => {
        try {
          await tasks.update(task.id, { ...next });
          toast({ title: "Task reassigned", tone: "success" });
        } catch (error) {
          toast({ title: "Reassign failed", body: errorMessage(error), tone: "error" });
        }
      }),
    unblock: (task) =>
      run(task, "unblock", async () => {
        try {
          await tasks.update(task.id, { status: "todo" });
          toast({ title: "Task unblocked", body: "It is back in To do.", tone: "success" });
        } catch (error) {
          toast({ title: "Unblock failed", body: errorMessage(error), tone: "error" });
        }
      }),
    report: reportAgentId
      ? (task) =>
          run(task, "report", async () => {
            try {
              const reason = task.blockReason ? blockReasons.description(task.blockReason) : blockedDetail(task);
              const created = await tasks.create(companyId, reportSubtask(task, reportAgentId, reason));
              toast({ title: `Reported in ${created.identifier ?? "a subtask"}`, tone: "success" });
            } catch (error) {
              toast({ title: "Report failed", body: errorMessage(error), tone: "error" });
            }
          })
      : null,
  };

  return (
    <div className="max-w-3xl space-y-4" data-microvac-blocked="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="text-xl font-bold">Blocked</h1>
          {!state.isLoading && !state.error ? (
            <span className="text-sm text-muted-foreground" data-testid="blocked-total">
              <span data-testid="blocked-stuck-total">{state.stuckTotal} stuck</span>, {state.total} {state.total === 1 ? "task" : "tasks"} total
            </span>
          ) : null}
        </div>
        <SortModeToggle mode={sortMode} onChange={setSortMode} />
      </div>

      {state.error ? (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>Blocked tasks could not load: {state.error.message}</span>
          <Button variant="outline" size="sm" onClick={state.refetch}>
            Retry
          </Button>
        </div>
      ) : state.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading blocked tasks…</p>
      ) : state.total === 0 ? (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing is blocked.</p>
      ) : sortMode === "chronological" ? (
        <ul className="space-y-2" data-testid="blocked-chronological-list">
          {state.chronological.map((task) => (
            <TaskRow key={task.id} task={task} companyId={companyId} busy={busy[task.id]} actions={actions} />
          ))}
        </ul>
      ) : (
        state.groups.map((group) => (
          <Group key={group.id} group={group} companyId={companyId} busy={busy} actions={actions} />
        ))
      )}
    </div>
  );
}

interface TaskActions {
  retry(task: BlockedTask): Promise<void>;
  reassign(task: BlockedTask, next: AssigneeValue): Promise<void>;
  unblock(task: BlockedTask): Promise<void>;
  report: ((task: BlockedTask) => Promise<void>) | null;
}

const SORT_MODES: Array<{ value: SortMode; label: string }> = [
  { value: "by_type", label: "By type" },
  { value: "chronological", label: "Chronological" },
];

/**
 * By type (default, grouped by reason) or chronological (one flat list, most
 * recent first): the page's sort choice (MON-1157), same segmented control
 * pattern as the notification position setting (MON-1161).
 */
function SortModeToggle({ mode, onChange }: { mode: SortMode; onChange: (mode: SortMode) => void }) {
  return (
    <div className="inline-flex rounded-md border p-1" role="group" aria-label="Sort" data-testid="blocked-sort-mode">
      {SORT_MODES.map((option) => (
        <Button
          key={option.value}
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={mode === option.value}
          onClick={() => onChange(option.value)}
          className={cn("min-w-28", mode === option.value && "bg-accent text-accent-foreground")}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}

function Group({
  group,
  companyId,
  busy,
  actions,
}: {
  group: BlockedGroup;
  companyId: string;
  busy: Record<string, string | undefined>;
  actions: TaskActions;
}) {
  return (
    <section className="space-y-2" data-blocked-group={group.id}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        {group.label}
        <Badge variant="secondary">{group.tasks.length}</Badge>
      </h2>
      <ul className="space-y-2">
        {group.tasks.map((task) => (
          <TaskRow key={task.id} task={task} companyId={companyId} busy={busy[task.id]} actions={actions} />
        ))}
      </ul>
    </section>
  );
}

function TaskRow({
  task,
  companyId,
  busy,
  actions,
}: {
  task: BlockedTask;
  companyId: string;
  busy: string | undefined;
  actions: TaskActions;
}) {
  const status = blockStatus(task);
  const stuck = status === "stuck";
  const detail = stuck ? blockedDetail(task) : (waitingOnText(task) ?? blockedDetail(task));
  const disabled = Boolean(busy);
  const { RotateCcw, LockOpen, MessageSquareWarning } = icons;
  return (
    <li
      className={cn(
        "rounded-lg border-l-4 border bg-card p-3",
        stuck ? "border-l-destructive" : "border-l-blue-500 dark:border-l-blue-400",
      )}
      data-blocked-task={task.id}
      data-block-status={status}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <Link to={`/issues/${task.identifier ?? task.id}`} className="min-w-0 break-words font-medium hover:underline">
          {task.identifier ? <span className="mr-1.5 font-mono text-xs text-muted-foreground">{task.identifier}</span> : null}
          {task.title}
        </Link>
        <Badge
          variant={stuck ? "destructive" : "secondary"}
          className={stuck ? undefined : "text-blue-700 dark:text-blue-300"}
        >
          {stuck ? "Stuck" : "Waiting"}
        </Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(task.updatedAt)}</span>
      </div>
      {detail ? <p className="mt-1 text-sm text-muted-foreground">{detail}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void actions.retry(task)}>
          <RotateCcw className="size-3.5" />
          {busy === "retry" ? "Retrying…" : "Retry run"}
        </Button>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void actions.unblock(task)}>
          <LockOpen className="size-3.5" />
          {busy === "unblock" ? "Unblocking…" : "Unblock"}
        </Button>
        {actions.report ? (
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => void actions.report!(task)}>
            <MessageSquareWarning className="size-3.5" />
            {busy === "report" ? "Reporting…" : "Report to agent"}
          </Button>
        ) : null}
        <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-label="Reassign">
          Reassign
          <AssigneePicker
            companyId={companyId}
            disabled={disabled}
            value={{ assigneeAgentId: task.assigneeAgentId, assigneeUserId: task.assigneeUserId }}
            onChange={(next) => void actions.reassign(task, next)}
          />
        </span>
      </div>
    </li>
  );
}

export { blockedTasksQueryKey };
