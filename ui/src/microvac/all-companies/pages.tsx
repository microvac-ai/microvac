import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Bot, CircleDot, Clock, Layers, ListTodo, ShieldCheck, Target } from "lucide-react";
import type { AttentionItem, Company, CompactIssue, Issue } from "@paperclipai/shared";
import { GoalTree } from "@/components/GoalTree";
import { IssueRow } from "@/components/IssueRow";
import { MetricCard } from "@/components/MetricCard";
import { EmptyState } from "@/components/EmptyState";
import { PageSkeleton } from "@/components/PageSkeleton";
import { Button } from "@/components/ui/button";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useTranslation } from "@/i18n";
import { Link, useNavigate } from "@/lib/router";
import { allCompaniesApi, allCompaniesQueryKeys, type AllCompaniesIssueFilters } from "./api";
import { AllCompaniesIcon, CompanyChip } from "./CompanyChip";
import { allCompaniesPath, writeAllCompaniesMode } from "./mode";

const PAGE_SIZE = 50;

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

/** A task list mixing every company, newest activity first, one company chip per row. */
export function AllCompaniesIssueList({ filters, emptyMessage }: { filters: AllCompaniesIssueFilters; emptyMessage: string }) {
  const { t } = useTranslation();
  const companiesById = useCompaniesById();
  const query = useInfiniteQuery({
    queryKey: allCompaniesQueryKeys.issues(filters),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => allCompaniesApi.issues({ ...filters, offset: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: (page) => page.nextOffset ?? undefined,
  });
  const rows: CompactIssue[] = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  if (query.isPending) return <PageSkeleton variant="list" />;
  if (query.isError) return <LoadError onRetry={() => void query.refetch()} />;
  if (rows.length === 0) return <EmptyState icon={ListTodo} message={emptyMessage} />;
  return (
    <div className="flex flex-col">
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {rows.map((issue) => {
          const chip = <CompanyChip company={companiesById.get(issue.companyId)} />;
          return (
            <IssueRow
              key={issue.id}
              issue={issue as unknown as Issue}
              desktopMetaLeading={chip}
              mobileMeta={chip}
            />
          );
        })}
      </div>
      {query.hasNextPage ? (
        <Button className="mt-3 self-center" variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {t("microvac.allCompanies.loadMore")}
        </Button>
      ) : null}
    </div>
  );
}

export function AllCompaniesIssuesPage() {
  const { t } = useTranslation();
  return (
    <PageFrame title={t("microvac.allCompanies.pages.issues")}>
      <AllCompaniesIssueList filters={{ sortField: "updated", sortDir: "desc" }} emptyMessage={t("microvac.allCompanies.empty.issues")} />
    </PageFrame>
  );
}

/** The person's own work across companies: the tasks they touched, as the Inbox « Mine » tab. */
export function AllCompaniesInboxPage() {
  const { t } = useTranslation();
  return (
    <PageFrame title={t("microvac.allCompanies.pages.inbox")}>
      <AllCompaniesIssueList
        filters={{ touchedByUserId: "me", inboxArchivedByUserId: "me", view: "index", sortField: "updated", sortDir: "desc" }}
        emptyMessage={t("microvac.allCompanies.empty.inbox")}
      />
    </PageFrame>
  );
}

function decisionLink(item: AttentionItem, company: Company | undefined): string | null {
  const subject = item.relatedIssue ?? item.subject;
  if (subject.identifier && company) return `/${company.issuePrefix}/issues/${subject.identifier}`;
  return subject.href ?? null;
}

const DECISIONS_GROUP_BY_STORAGE_KEY = "microvac.allCompanies.decisions.groupBy";
type DecisionsGroupBy = "none" | "company";

function loadDecisionsGroupBy(): DecisionsGroupBy {
  try {
    const stored = globalThis.localStorage?.getItem(DECISIONS_GROUP_BY_STORAGE_KEY);
    return stored === "company" ? "company" : "none";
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

function DecisionRow({ item, company }: { item: AttentionItem; company: Company | undefined }) {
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
      {href ? (
        <Link to={href} className="flex items-center gap-3 px-3 py-2.5 hover:bg-accent/40">{body}</Link>
      ) : (
        <div className="flex items-center gap-3 px-3 py-2.5">{body}</div>
      )}
    </li>
  );
}

export function AllCompaniesDecisionsPage() {
  const { t } = useTranslation();
  const companiesById = useCompaniesById();
  const query = useQuery({ queryKey: allCompaniesQueryKeys.decisions, queryFn: () => allCompaniesApi.decisions() });
  const [groupBy, setGroupBy] = useState<DecisionsGroupBy>(() => loadDecisionsGroupBy());
  const items = query.data?.items ?? [];

  const setGroupByAndSave = (value: DecisionsGroupBy) => {
    setGroupBy(value);
    saveDecisionsGroupBy(value);
  };

  const groups = useMemo(() => {
    if (groupBy !== "company") return null;
    const byCompany = new Map<string, AttentionItem[]>();
    for (const item of items) byCompany.set(item.companyId, [...(byCompany.get(item.companyId) ?? []), item]);
    return [...byCompany.entries()];
  }, [groupBy, items]);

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
              {(["none", "company"] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={groupBy === value ? "secondary" : "ghost"}
                  aria-pressed={groupBy === value}
                  onClick={() => setGroupByAndSave(value)}
                  data-decisions-group-by={value}
                >
                  {t(`microvac.allCompanies.groupBy.${value}`)}
                </Button>
              ))}
            </div>
          </div>
          {groups ? (
            <div className="flex flex-col gap-4">
              {groups.map(([companyId, groupItems]) => {
                const company = companiesById.get(companyId);
                return (
                  <section key={companyId} className="flex flex-col gap-2" data-decision-group-company={company?.issuePrefix}>
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <CompanyChip company={company} />
                      {company?.name}
                    </h2>
                    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                      {groupItems.map((item) => (
                        <DecisionRow key={`${item.companyId}:${item.id}`} item={item} company={company} />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              {items.map((item) => (
                <DecisionRow key={`${item.companyId}:${item.id}`} item={item} company={companiesById.get(item.companyId)} />
              ))}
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
