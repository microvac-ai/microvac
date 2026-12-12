/**
 * The Microvac Blocked page (`docs/microvac/decisions.md`): one card per
 * root cause (MON-1195) — a chain of N blocked tickets leading to the same
 * cause collapses into a single card, titled by the ticket at the end of the
 * chain, with a badge, a tinted background and a clickable breadcrumb — each
 * with its detail and the actions Retry run, Reassign, Unblock and Report to
 * agent (applied to the deepest blocked ticket in the chain).
 */
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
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
  StatusIcon,
  tasks,
  useQuery,
  useQueryClient,
  useSelectedCompany,
  useToast,
} from "@microvac/ui";
import { useT } from "./i18n.js";
import {
  causeBadgeLabel,
  causeReasonLabel,
  isActionRequired,
  readSortMode,
  reportSubtask,
  writeSortMode,
  type CauseBadge,
  type CauseCard,
  type CauseCardGroup,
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

function formattedDate(value: string | Date): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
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

const CompanyPrefixContext = createContext<string | null>(null);

type BlockedCompany = { id: string; name: string; issuePrefix: string };

function CompanyBlockedList({ company }: { company: BlockedCompany }) {
  const daneelAgentId = useDaneelAgentId(company.id, true);
  return <section><h2 className="text-lg font-semibold">{company.name}</h2><CompanyPrefixContext.Provider value={company.issuePrefix}><BlockedList companyId={company.id} reportAgentId={daneelAgentId} /></CompanyPrefixContext.Provider></section>;
}

export function createBlockedPage(target: ReportTarget = NO_TARGET) {
  return function BlockedPage({ companies }: { companies?: BlockedCompany[] }) {
    const t = useT();
    const { companyId } = useSelectedCompany();
    const configuredAgentId = useReportAgentId(target);
    const daneelAgentId = useDaneelAgentId(companyId, companies === undefined && configuredAgentId === null);
    if (companies) return <div className="space-y-6">{companies.map((company) => <CompanyBlockedList key={company.id} company={company} />)}</div>;
    const reportAgentId = configuredAgentId ?? daneelAgentId;
    if (!companyId) return <p className="p-4 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;
    return <BlockedList companyId={companyId} reportAgentId={reportAgentId} />;
  };
}

function BlockedList({ companyId, reportAgentId }: { companyId: string; reportAgentId: string | null }) {
  const t = useT();
  const state = useBlockedTasks(companyId);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<Record<string, string | undefined>>({});
  const [sortMode, setSortMode] = useSortMode(companyId);
  const needsAttention = state.chronological.filter(isActionRequired);
  const normalWaiting = state.chronological.filter((card) => !isActionRequired(card));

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
          toast(outcome.started ? { title: t("toast.runRestarted"), tone: "success" } : { title: t("toast.nothingStarted"), body: outcome.message ?? undefined, tone: "warn" });
        } catch (error) {
          toast({ title: t("toast.retryFailed"), body: errorMessage(error), tone: "error" });
        }
      }),
    reassign: (task, next) =>
      run(task, "reassign", async () => {
        try {
          await tasks.update(task.id, { ...next });
          toast({ title: t("toast.reassigned"), tone: "success" });
        } catch (error) {
          toast({ title: t("toast.reassignFailed"), body: errorMessage(error), tone: "error" });
        }
      }),
    unblock: (task) =>
      run(task, "unblock", async () => {
        try {
          await tasks.update(task.id, { status: "todo" });
          toast({ title: t("toast.unblocked"), body: t("toast.unblockedBody"), tone: "success" });
        } catch (error) {
          toast({ title: t("toast.unblockFailed"), body: errorMessage(error), tone: "error" });
        }
      }),
    report: reportAgentId
      ? (task) =>
          run(task, "report", async () => {
            try {
              const reason = task.blockReason ? blockReasons.description(task.blockReason) : null;
              const created = await tasks.create(companyId, reportSubtask(task, reportAgentId, reason));
              toast({
                title: created.identifier ? t("toast.reported", { identifier: created.identifier }) : t("toast.reportedSubtask"),
                tone: "success",
              });
            } catch (error) {
              toast({ title: t("toast.reportFailed"), body: errorMessage(error), tone: "error" });
            }
          })
      : null,
  };

  return (
    <div className="max-w-3xl space-y-4" data-microvac-blocked="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="text-xl font-bold">{t("page.title")}</h1>
          {!state.isLoading && !state.error ? (
            <span className="text-sm text-muted-foreground" data-testid="blocked-total">
              <span data-testid="blocked-stuck-total">{t("page.stuck", { count: state.stuckTotal })}</span>, {t("page.total", { count: state.total })}
            </span>
          ) : null}
        </div>
        <SortModeToggle mode={sortMode} onChange={setSortMode} />
      </div>

      {state.error ? (
        <div className="flex items-center gap-2 rounded-md border border-destructive/40 p-3 text-sm">
          <span>{t("page.loadError", { error: state.error.message })}</span>
          <Button variant="outline" size="sm" onClick={state.refetch}>
            {t("page.retry")}
          </Button>
        </div>
      ) : state.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("page.loading")}</p>
      ) : state.total === 0 ? (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">{t("page.empty")}</p>
      ) : (
        <>
          {needsAttention.length > 0 ? (
            <section className="space-y-2" data-blocked-section="needs_attention">
              <h2 className="text-sm font-semibold text-muted-foreground">{t("page.toHandle")}</h2>
              {sortMode === "chronological" ? (
                <ul className="space-y-2" data-testid="blocked-chronological-list">
                  {needsAttention.map((card) => <CauseCardItem key={card.id} card={card} companyId={companyId} busy={busy} actions={actions} />)}
                </ul>
              ) : (
                state.groups.map((group) => ({ ...group, cards: group.cards.filter(isActionRequired) }))
                  .filter((group) => group.cards.length > 0)
                  .map((group) => <Group key={group.badge} group={group} companyId={companyId} busy={busy} actions={actions} />)
              )}
            </section>
          ) : null}
          {normalWaiting.length > 0 ? (
            <details className="space-y-2" data-blocked-section="normal_waiting">
              <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-muted-foreground">
                {t("page.waiting")} <Badge variant="secondary">{normalWaiting.length}</Badge>
              </summary>
              {sortMode === "chronological" ? (
                <ul className="mt-2 space-y-2" data-testid="blocked-chronological-list">
                  {normalWaiting.map((card) => <CauseCardItem key={card.id} card={card} companyId={companyId} busy={busy} actions={actions} />)}
                </ul>
              ) : (
                <div className="mt-2 space-y-2">
                  {state.groups.map((group) => ({ ...group, cards: group.cards.filter((card) => !isActionRequired(card)) }))
                    .filter((group) => group.cards.length > 0)
                    .map((group) => <Group key={group.badge} group={group} companyId={companyId} busy={busy} actions={actions} />)}
                </div>
              )}
            </details>
          ) : null}
        </>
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

const SORT_MODES: Array<{ value: SortMode; labelKey: string }> = [
  { value: "by_type", labelKey: "sort.byType" },
  { value: "chronological", labelKey: "sort.chronological" },
];

/**
 * By type (default, grouped by badge) or chronological (one flat list, most
 * recent first): the page's sort choice (MON-1157), same segmented control
 * pattern as the notification position setting (MON-1161).
 */
function SortModeToggle({ mode, onChange }: { mode: SortMode; onChange: (mode: SortMode) => void }) {
  const t = useT();
  return (
    <div className="inline-flex rounded-md border p-1" role="group" aria-label={t("sort.label")} data-testid="blocked-sort-mode">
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
          {t(option.labelKey)}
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
  group: CauseCardGroup;
  companyId: string;
  busy: Record<string, string | undefined>;
  actions: TaskActions;
}) {
  useT();
  return (
    <section className="space-y-2" data-blocked-group={group.badge}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
        {group.label}
        <Badge variant="secondary">{group.cards.length}</Badge>
      </h2>
      <ul className="space-y-2">
        {group.cards.map((card) => (
          <CauseCardItem key={card.id} card={card} companyId={companyId} busy={busy} actions={actions} />
        ))}
      </ul>
    </section>
  );
}

/** Background/border tint per badge (MON-1195): discrete, reusing the theme's existing status tokens. */
const CARD_TINT_CLASS: Record<CauseBadge, string> = {
  agent_failed: "border-l-destructive bg-destructive/5 dark:bg-destructive/10",
  awaiting_human: "border-l-amber-500 bg-amber-50/60 dark:border-l-amber-400 dark:bg-amber-500/10",
  agent_running: "border-l-blue-500 bg-blue-50/60 dark:border-l-blue-400 dark:bg-blue-500/10",
  project_paused: "border-l-muted-foreground/40 bg-muted/40",
};

const BADGE_TEXT_CLASS: Partial<Record<CauseBadge, string>> = {
  awaiting_human: "text-amber-700 dark:text-amber-300",
  agent_running: "text-blue-700 dark:text-blue-300",
};

function CauseCardItem({
  card,
  companyId,
  busy,
  actions,
}: {
  card: CauseCard;
  companyId: string;
  busy: Record<string, string | undefined>;
  actions: TaskActions;
}) {
  // The deepest blocked ticket in the chain is the one the actions apply to:
  // it is the one still open in the system, closest to the root cause.
  const t = useT();
  const prefix = useContext(CompanyPrefixContext);
  const actionTask = card.tasks[card.tasks.length - 1]!;
  const disabled = Boolean(busy[actionTask.id]);
  const busyAction = busy[actionTask.id];
  const { RotateCcw, LockOpen, MessageSquareWarning } = icons;
  const reasonLabel = causeReasonLabel(card.reason);
  const terminal = card.chain[card.chain.length - 1];
  const nextCheckAt = card.tasks.find((task) => task.blockerAttention?.terminalBlocker?.id === terminal?.id)?.blockerAttention?.terminalBlocker?.monitorNextCheckAt
    ?? card.tasks.find((task) => task.monitorNextCheckAt)?.monitorNextCheckAt;
  const nextCheckDate = nextCheckAt ? new Date(nextCheckAt) : null;
  const hasNextCheckDate = nextCheckDate && !Number.isNaN(nextCheckDate.getTime());
  const showTerminalDetail = card.reason === "active_child" || card.reason === "active_dependency" || card.reason === "pending_decision";
  const hasSpecificDetail = (card.reason === "scheduled_monitor" && hasNextCheckDate) || (showTerminalDetail && terminal);
  return (
    <li
      className={cn("rounded-lg border-l-4 border bg-card p-3", CARD_TINT_CLASS[card.badge])}
      data-blocked-cause={card.id}
      data-cause-badge={card.badge}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <Link to={`${prefix ? `/${prefix}` : ""}/issues/${card.identifier ?? card.id}`} className="min-w-0 break-words font-medium hover:underline">
          {card.identifier ? <span className="mr-1.5 font-mono text-xs text-muted-foreground">{card.identifier}</span> : null}
          {card.title}
        </Link>
        <Badge
          variant={card.badge === "agent_failed" ? "destructive" : "secondary"}
          className={BADGE_TEXT_CLASS[card.badge]}
          data-testid="blocked-cause-badge"
        >
          {reasonLabel ?? causeBadgeLabel(card.badge)}
        </Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(new Date(card.updatedAtMs))}</span>
      </div>
      {card.chain.length > 1 ? (
        <nav
          className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted-foreground"
          aria-label={t("card.chain")}
          data-testid="blocked-cause-chain"
        >
          {card.chain.map((link, index) => (
            <span key={link.id} className="flex items-center gap-1">
              {index > 0 ? <span aria-hidden="true">→</span> : null}
              {link.status ? <StatusIcon status={link.status} blockerAttention={link.blockerAttention} size="sm" /> : null}
              <Link to={`${prefix ? `/${prefix}` : ""}/issues/${link.identifier ?? link.id}`} className="hover:underline">
                {link.identifier ?? link.title ?? link.id}
              </Link>
            </span>
          ))}
        </nav>
      ) : null}
      {reasonLabel || actionTask.blockReason ? (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="blocked-cause-detail">
          {reasonLabel}
          {hasNextCheckDate ? (
            <> · <time dateTime={nextCheckDate.toISOString()}>{t("reason.nextCheck", { date: formattedDate(nextCheckDate) })}</time></>
          ) : null}
          {showTerminalDetail && terminal ? (
            <> · <Link to={`/issues/${terminal.identifier ?? terminal.id}`} className="hover:underline">{terminal.identifier ?? terminal.title ?? terminal.id}</Link></>
          ) : null}
          {!reasonLabel || !hasSpecificDetail ? (
            actionTask.blockReason ? <> · {blockReasons.description(actionTask.blockReason)}</> : null
          ) : null}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {card.badge === "project_paused" ? null : (
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => void actions.retry(actionTask)}>
            <RotateCcw className="size-3.5" />
            {busyAction === "retry" ? t("card.retrying") : t("card.retryRun")}
          </Button>
        )}
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => void actions.unblock(actionTask)}>
          <LockOpen className="size-3.5" />
          {busyAction === "unblock" ? t("card.unblocking") : t("card.unblock")}
        </Button>
        {actions.report ? (
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => void actions.report!(actionTask)}>
            <MessageSquareWarning className="size-3.5" />
            {busyAction === "report" ? t("card.reporting") : t("card.report")}
          </Button>
        ) : null}
        <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-label={t("card.reassign")}>
          {t("card.reassign")}
          <AssigneePicker
            companyId={companyId}
            disabled={disabled}
            value={{ assigneeAgentId: actionTask.assigneeAgentId, assigneeUserId: actionTask.assigneeUserId }}
            onChange={(next) => void actions.reassign(actionTask, next)}
          />
        </span>
      </div>
    </li>
  );
}

export { blockedTasksQueryKey };
