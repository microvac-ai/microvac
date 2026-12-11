import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bot, ChevronDown, ChevronRight, CircleDot, Clock, Layers, ListTodo, ShieldCheck, Target } from "lucide-react";
import type { AttentionItem, Company, Issue } from "@paperclipai/shared";
import { AttentionInteractionResolver } from "@/components/AttentionInteractionResolver";
import { ApprovalResolver, JoinRequestResolver } from "@/components/AttentionQueueRow";
import { BudgetAlertActions } from "@/components/AttentionInlineVerbs";
import { DecisionResolver } from "@/components/DecisionResolver";
import { GoalTree } from "@/components/GoalTree";
import { TaskList, type TaskListItem } from "@/components/TaskList";
import { TaskListToolbar } from "@/components/TaskListToolbar";
import { KanbanBoard } from "@/components/KanbanBoard";
import { useTaskListCollection } from "@/hooks/useTaskListCollection";
import { useTaskArchiveAction } from "@/hooks/useTaskArchiveAction";
import { useDialogActions } from "@/context/DialogContext";
import { issuesApi } from "@/api/issues";
import { MetricCard } from "@/components/MetricCard";
import { EmptyState } from "@/components/EmptyState";
import { PageSkeleton } from "@/components/PageSkeleton";
import { Button } from "@/components/ui/button";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useResolvedViewerId } from "@/hooks/useResolvedViewerId";
import { useTranslation } from "@/i18n";
import { PageSlot } from "@/microvac/pages/PageSlot";
import { InboxCompanyScopeProvider } from "@/hooks/useInboxCompanyScope";
import { Inbox } from "@/pages/Inbox";
import { Link, useNavigate, useSearchParams } from "@/lib/router";
import { allCompaniesApi, allCompaniesQueryKeys } from "./api";
import { AllCompaniesIcon, CompanyChip } from "./CompanyChip";
import { allCompaniesPath, writeAllCompaniesMode } from "./mode";


function useCompaniesById() {
  const { companies } = useCompany();
  return useMemo(() => new Map(companies.map((company) => [company.id, company])), [companies]);
}

function usePageCrumb(label: string) {
  const { t } = useTranslation();
  const { setBreadcrumbs } = useBreadcrumbs();
  useEffect(() => {
    setBreadcrumbs([{ label: t("microvac.allCompanies.label") }, { label }]);
  }, [label, setBreadcrumbs, t]);
}

function PageFrame({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  usePageCrumb(title);
  return (
    <div className="flex flex-col gap-4" data-all-companies-page={title}>
      <div className="flex items-center gap-2">
        <AllCompaniesIcon className="size-6" />
        <h1 className="text-lg font-semibold text-foreground">{title}</h1>
        <span className="text-sm text-muted-foreground">· {t("microvac.allCompanies.label")}</span>
      </div>
      {children}
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
      <AlertTriangle className="size-4 shrink-0" />
      <span className="flex-1">{t("microvac.allCompanies.loadError")}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>{t("microvac.allCompanies.retry")}</Button>
    </div>
  );
}

const TASKS_PAGE_SIZE = 50;
const ALL_COMPANIES_TASKS_KEY = ["microvac", "all-companies", "native-tasks"] as const;

/** All companies uses the same task collection controls and rows as Tasks.
 * The server aggregate supplies authorized pages; collection state remains the
 * existing native list/board controller rather than a second listing design. */
export function AllCompaniesIssuesPage() {
  const { t } = useTranslation();
  const { userId } = useResolvedViewerId();
  const { openNewIssue } = useDialogActions();
  const [searchParams] = useSearchParams();
  const attention = searchParams.get("attention") ?? (["blocked", "needs_attention"].includes(searchParams.get("view") ?? "") ? "blocked" : undefined);
  const getArchiveAction = useTaskArchiveAction(null, userId ?? null, true);
  const queryClient = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: [...ALL_COMPANIES_TASKS_KEY, attention ?? null],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => allCompaniesApi.issues({
      offset: pageParam,
      limit: TASKS_PAGE_SIZE,
      sortField: "updated",
      sortDir: "desc",
      ...(attention ? { attention } : {}),
      includeRoutineExecutions: 1,
      includeAgentCreatedTasks: 1,
    }),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const rows = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  const items: TaskListItem[] = rows.map((row) => ({ issue: row as unknown as Issue }));
  const collection = useTaskListCollection({
    items,
    companyId: null,
    userId: userId ?? null,
    viewStorageKey: `paperclip:all-companies-tasks:${userId ?? "local-board"}`,
    multiCompany: true,
  });
  const updateIssue = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => issuesApi.update(id, data),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ALL_COMPANIES_TASKS_KEY }); },
  });
  const retry = () => {
    updateIssue.reset();
    void query.refetch();
  };
  if (query.isPending) return <PageFrame title={t("microvac.allCompanies.pages.issues")}><PageSkeleton variant="list" /></PageFrame>;
  if (query.isError) return <PageFrame title={t("microvac.allCompanies.pages.issues")}><LoadError onRetry={retry} /></PageFrame>;

  return (
    <PageFrame title={t("microvac.allCompanies.pages.issues")}>
      <TaskListToolbar
        view={collection.view}
        onViewChange={collection.setView}
        query={collection.query}
        onQueryChange={collection.setQuery}
        layout={collection.layout}
        onLayoutChange={collection.setLayout}
        allExpanded={collection.allExpanded}
        onToggleExpanded={collection.toggleExpanded}
        onNewTask={openNewIssue}
        filters={{ state: collection.filters, onChange: collection.updateFilters, activeFilterCount: collection.activeFilterCount,
          agents: [], projects: [], labels: [], currentUserId: userId ?? null, creators: collection.creators }}
      />
      {updateIssue.error ? <LoadError onRetry={retry} /> : null}
      {collection.narrowed ? <p role="status" className="text-sm text-muted-foreground">{t("microvac.allCompanies.tasksLoaded", { count: items.length })}</p> : null}
      <div hidden={collection.layout !== "list"}>
        <TaskList
          items={collection.visibleItems}
          allItems={collection.companyItems}
          collapsedIds={collection.collapsedIds}
          onCollapsedIdsChange={collection.setCollapsedIds}
          getArchiveAction={getArchiveAction}
          emptyState={<EmptyState icon={ListTodo} message={t("microvac.allCompanies.empty.issues")} />}
          collectionKey={JSON.stringify(["all-companies", collection.view, collection.filters])}
        />
      </div>
      {collection.layout === "board" ? collection.matchingItems.length ? (
        <KanbanBoard
          showOverflowFades
          issues={collection.matchingItems.map((item) => item.issue)}
          onUpdateIssue={(id, data) => updateIssue.mutate({ id, data })}
        />
      ) : <EmptyState icon={ListTodo} message={t("microvac.allCompanies.empty.issues")} /> : null}
      {query.hasNextPage ? (
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
            {query.isFetchingNextPage ? t("microvac.allCompanies.loading") : t("microvac.allCompanies.loadMore")}
          </Button>
        </div>
      ) : null}
    </PageFrame>
  );
}

/**
 * The real Inbox, reading every company the person can open (ADR 0026): same
 * tabs, sorting and actions as a company Inbox, each row read, acted on and
 * refreshed in the company that owns it.
 */
export function AllCompaniesInboxPage() {
  const { companies } = useCompany();
  const companyIds = useMemo(
    () => companies.filter((company) => company.status !== "archived").map((company) => company.id),
    [companies],
  );
  return (
    <InboxCompanyScopeProvider companyIds={companyIds}>
      <Inbox />
    </InboxCompanyScopeProvider>
  );
}

function decisionLink(item: AttentionItem, company: Company | undefined): string | null {
  const subject = item.relatedIssue ?? item.subject;
  if (subject.identifier && company) return `/${company.issuePrefix}/issues/${subject.identifier}`;
  return subject.href ?? null;
}

const DECISIONS_GROUP_BY_STORAGE_KEY = "microvac.allCompanies.decisions.groupBy";
type DecisionsGroupBy = "none" | "company" | "project";
const DECISIONS_GROUP_BY_VALUES: readonly DecisionsGroupBy[] = ["none", "company", "project"];

function loadDecisionsGroupBy(): DecisionsGroupBy {
  try {
    const stored = globalThis.localStorage?.getItem(DECISIONS_GROUP_BY_STORAGE_KEY);
    return (DECISIONS_GROUP_BY_VALUES as readonly string[]).includes(stored ?? "") ? (stored as DecisionsGroupBy) : "none";
  } catch {
    return "none";
  }
}

function saveDecisionsGroupBy(value: DecisionsGroupBy): void {
  try {
    globalThis.localStorage?.setItem(DECISIONS_GROUP_BY_STORAGE_KEY, value);
  } catch {
    // Private mode or a full quota: the preference just is not remembered.
  }
}

/** Answers one card in place (PAP-775 pattern reused across companies): same
 * answer forms as the single-company Decisions / Needs You pages, keyed off
 * the card's own `sourceKind` and `companyId` so the mutation hits the right
 * company regardless of which one is selected in the sidebar. */
function DecisionAnswerPanel({ item, companyId, currentUserId }: { item: AttentionItem; companyId: string; currentUserId?: string | null }) {
  const { t } = useTranslation();
  switch (item.sourceKind) {
    case "issue_thread_interaction": {
      const issueId = (item.subject.metadata?.issueId as string | undefined) ?? item.relatedIssue?.id;
      if (!issueId) return <p className="px-3 py-2 text-xs text-muted-foreground">{t("microvac.allCompanies.decisionRow.missingIssue")}</p>;
      return (
        <AttentionInteractionResolver
          companyId={companyId}
          issueId={issueId}
          interactionId={item.subject.id}
          currentUserId={currentUserId}
          presentation="coordinator-decision"
          audienceStated
        />
      );
    }
    case "decision":
      return <DecisionResolver companyId={companyId} decisionId={item.subject.id} originIssue={item.relatedIssue} />;
    case "approval":
      return <ApprovalResolver item={item} companyId={companyId} toggle={null} presentation="card" />;
    case "join_request":
      return <JoinRequestResolver item={item} companyId={companyId} toggle={null} presentation="card" />;
    case "budget_alert":
      return <BudgetAlertActions item={item} companyId={companyId} presentation="card" />;
    default:
      return <p className="px-3 py-2 text-xs text-muted-foreground">{t("microvac.allCompanies.decisionRow.answerFromPage")}</p>;
  }
}

function DecisionRow({
  item,
  company,
  currentUserId,
  expanded,
  onToggleExpanded,
}: {
  item: AttentionItem;
  company: Company | undefined;
  currentUserId?: string | null;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const { t } = useTranslation();
  const href = decisionLink(item, company);
  const body = (
    <>
      <CompanyChip company={company} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">
          {item.subject.title ?? item.subject.identifier ?? item.whyNow}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{item.whyNow}</span>
      </span>
      {item.subject.identifier ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{item.subject.identifier}</span> : null}
    </>
  );
  return (
    <li key={`${item.companyId}:${item.id}`} data-decision-row={item.id}>
      <div className="flex items-center gap-1 px-1">
        {href ? (
          <Link to={href} className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5 hover:bg-accent/40">{body}</Link>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2.5">{body}</div>
        )}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="shrink-0 gap-1 text-xs"
          aria-expanded={expanded}
          data-decision-row-toggle={item.id}
          onClick={onToggleExpanded}
        >
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          {expanded ? t("microvac.allCompanies.decisionRow.collapse") : t("microvac.allCompanies.decisionRow.reply")}
        </Button>
      </div>
      {expanded ? (
        <div className="border-t border-border bg-muted/20 px-2 py-2" data-decision-row-answer={item.id}>
          <DecisionAnswerPanel item={item} companyId={item.companyId} currentUserId={currentUserId} />
        </div>
      ) : null}
    </li>
  );
}

export function AllCompaniesDecisionsPage() {
  return <PageSlot slot="decisions" fallback={<AllCompaniesDecisionsFallback />} />;
}

/** Retained for installs without a Decisions page plugin. */
function AllCompaniesDecisionsFallback() {
  const { t } = useTranslation();
  const companiesById = useCompaniesById();
  const query = useQuery({ queryKey: allCompaniesQueryKeys.decisions, queryFn: () => allCompaniesApi.decisions() });
  const [groupBy, setGroupBy] = useState<DecisionsGroupBy>(() => loadDecisionsGroupBy());
  const { userId: currentUserId } = useResolvedViewerId();
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null);
  const items = query.data?.items ?? [];
  const toggleRow = (key: string) => setExpandedRowKey((current) => (current === key ? null : key));

  const setGroupByAndSave = (value: DecisionsGroupBy) => {
    setGroupBy(value);
    saveDecisionsGroupBy(value);
  };

  const noProjectLabel = t("microvac.allCompanies.groupBy.noProject");

  const groups = useMemo(() => {
    if (groupBy === "company") {
      const byCompany = new Map<string, AttentionItem[]>();
      for (const item of items) byCompany.set(item.companyId, [...(byCompany.get(item.companyId) ?? []), item]);
      return [...byCompany.entries()].map(([key, groupItems]) => ({
        key,
        label: companiesById.get(key)?.name ?? key,
        company: companiesById.get(key),
        items: groupItems,
      }));
    }
    if (groupBy === "project") {
      const byProject = new Map<string, { label: string; items: AttentionItem[] }>();
      for (const item of items) {
        const key = item.project?.id ?? "__no_project__";
        const label = item.project?.name ?? noProjectLabel;
        const existing = byProject.get(key);
        if (existing) existing.items.push(item);
        else byProject.set(key, { label, items: [item] });
      }
      return [...byProject.entries()].map(([key, { label, items: groupItems }]) => ({ key, label, company: undefined, items: groupItems }));
    }
    return null;
  }, [groupBy, items, companiesById, noProjectLabel]);

  const groupByLabels: Record<DecisionsGroupBy, string> = {
    none: t("microvac.allCompanies.groupBy.none"),
    company: t("microvac.allCompanies.groupBy.company"),
    project: t("microvac.allCompanies.groupBy.project"),
  };

  return (
    <PageFrame title={t("microvac.allCompanies.pages.decisions")}>
      {query.isPending ? <PageSkeleton variant="list" /> : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={CircleDot} message={t("microvac.allCompanies.empty.decisions")} />
      ) : (
        <>
          <div className="flex items-center gap-2 text-xs text-muted-foreground" role="group" aria-label={t("microvac.allCompanies.groupBy.label")}>
            <span>{t("microvac.allCompanies.groupBy.label")}</span>
            <div className="flex gap-1">
              {(["none", "company", "project"] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={groupBy === value ? "secondary" : "ghost"}
                  aria-pressed={groupBy === value}
                  onClick={() => setGroupByAndSave(value)}
                  data-decisions-group-by={value}
                >
                  {groupByLabels[value]}
                </Button>
              ))}
            </div>
          </div>
          {groups ? (
            <div className="flex flex-col gap-4">
              {groups.map(({ key, label, company, items: groupItems }) => {
                return (
                  <section
                    key={key}
                    className="flex flex-col gap-2"
                    data-decision-group={key}
                    data-decision-group-company={company ? company.issuePrefix : undefined}
                  >
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      {company ? <CompanyChip company={company} /> : null}
                      {label}
                    </h2>
                    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                      {groupItems.map((item) => {
                        const rowKey = `${item.companyId}:${item.id}`;
                        return (
                          <DecisionRow
                            key={rowKey}
                            item={item}
                            company={companiesById.get(item.companyId)}
                            currentUserId={currentUserId}
                            expanded={expandedRowKey === rowKey}
                            onToggleExpanded={() => toggleRow(rowKey)}
                          />
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              {items.map((item) => {
                const rowKey = `${item.companyId}:${item.id}`;
                return (
                  <DecisionRow
                    key={rowKey}
                    item={item}
                    company={companiesById.get(item.companyId)}
                    currentUserId={currentUserId}
                    expanded={expandedRowKey === rowKey}
                    onToggleExpanded={() => toggleRow(rowKey)}
                  />
                );
              })}
            </ul>
          )}
        </>
      )}
    </PageFrame>
  );
}

export function AllCompaniesGoalsPage() {
  const { t } = useTranslation();
  const companiesById = useCompaniesById();
  const query = useQuery({ queryKey: allCompaniesQueryKeys.goals, queryFn: () => allCompaniesApi.goals() });
  const groups = useMemo(() => {
    const byCompany = new Map<string, NonNullable<typeof query.data>["items"]>();
    for (const goal of query.data?.items ?? []) byCompany.set(goal.companyId, [...(byCompany.get(goal.companyId) ?? []), goal]);
    return [...byCompany.entries()];
  }, [query.data]);
  return (
    <PageFrame title={t("microvac.allCompanies.pages.goals")}>
      {query.isPending ? <PageSkeleton variant="list" /> : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState icon={Target} message={t("microvac.allCompanies.empty.goals")} />
      ) : (
        groups.map(([companyId, goals]) => {
          const company = companiesById.get(companyId);
          return (
            <section key={companyId} className="flex flex-col gap-2" data-goal-company={company?.issuePrefix}>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <CompanyChip company={company} />
                {company?.name}
              </h2>
              <GoalTree goals={goals} goalLink={(goal) => `/${company?.issuePrefix ?? ""}/goals/${goal.id}`} />
            </section>
          );
        })
      )}
    </PageFrame>
  );
}

export function AllCompaniesDashboardPage() {
  const { t } = useTranslation();
  const companiesById = useCompaniesById();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: allCompaniesQueryKeys.dashboard, queryFn: () => allCompaniesApi.dashboard() });
  const summaries = query.data?.items ?? [];
  const totals = summaries.reduce(
    (sum, item) => ({
      open: sum.open + item.tasks.open,
      inProgress: sum.inProgress + item.tasks.inProgress,
      blocked: sum.blocked + item.tasks.blocked,
      running: sum.running + item.agents.running,
      approvals: sum.approvals + item.pendingApprovals,
    }),
    { open: 0, inProgress: 0, blocked: 0, running: 0, approvals: 0 },
  );
  return (
    <PageFrame title={t("microvac.allCompanies.pages.dashboard")}>
      {query.isPending ? <PageSkeleton variant="dashboard" /> : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <MetricCard icon={ListTodo} value={totals.open} label={t("microvac.allCompanies.dashboard.open")} />
            <MetricCard icon={Clock} value={totals.inProgress} label={t("microvac.allCompanies.dashboard.inProgress")} />
            <MetricCard icon={AlertTriangle} value={totals.blocked} label={t("microvac.allCompanies.dashboard.blocked")} />
            <MetricCard icon={Bot} value={totals.running} label={t("microvac.allCompanies.dashboard.running")} />
            <MetricCard icon={ShieldCheck} value={totals.approvals} label={t("microvac.allCompanies.dashboard.approvals")} />
          </div>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {summaries.map((item) => {
              const company = companiesById.get(item.companyId);
              return (
                <button
                  key={item.companyId}
                  type="button"
                  data-dashboard-company={company?.issuePrefix}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent/40"
                  onClick={() => {
                    if (!company) return;
                    writeAllCompaniesMode(false);
                    navigate(`/${company.issuePrefix}/dashboard`);
                  }}
                >
                  <CompanyChip company={company} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{company?.name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {t("microvac.allCompanies.dashboard.companyLine", {
                      open: item.tasks.open,
                      inProgress: item.tasks.inProgress,
                      blocked: item.tasks.blocked,
                    })}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </PageFrame>
  );
}

/** A company page opened in All companies mode: pick the company to open it in. */
export function AllCompaniesPickCompanyPage({ segments, search }: { segments: string[]; search: string }) {
  const { t } = useTranslation();
  const { companies } = useCompany();
  const navigate = useNavigate();
  usePageCrumb(t("microvac.allCompanies.pickCompany.title"));
  const active = companies.filter((company) => company.status !== "archived");
  return (
    <div className="mx-auto flex max-w-md flex-col gap-3 py-10" data-all-companies-pick="">
      <div className="flex items-center gap-2">
        <Layers className="size-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold text-foreground">{t("microvac.allCompanies.pickCompany.title")}</h1>
      </div>
      <p className="text-sm text-muted-foreground">{t("microvac.allCompanies.pickCompany.message")}</p>
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {active.map((company) => (
          <button
            key={company.id}
            type="button"
            className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-accent/40"
            onClick={() => {
              writeAllCompaniesMode(false);
              navigate(`/${company.issuePrefix}/${segments.join("/")}${search}`);
            }}
          >
            <CompanyChip company={company} />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{company.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Above an item page reached in All companies mode: the item's company, and the way back. */
export function AllCompaniesItemBanner({ company }: { company: Company | null }) {
  const { t } = useTranslation();
  if (!company) return null;
  return (
    <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground" data-all-companies-item-company={company.issuePrefix}>
      <Link to={allCompaniesPath("dashboard")} className="inline-flex items-center gap-1 hover:text-foreground">
        <AllCompaniesIcon className="size-4" />
        {t("microvac.allCompanies.label")}
      </Link>
      <span aria-hidden>›</span>
      <CompanyChip company={company} />
      <span className="truncate text-foreground">{company.name}</span>
    </div>
  );
}
