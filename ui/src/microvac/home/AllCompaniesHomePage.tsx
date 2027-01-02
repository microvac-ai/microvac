import { useEffect, useState, type ReactNode } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CircleDot } from "lucide-react";
import type { HomeDashboardGroupBy, HomeDashboardResult, HomeDashboardSince } from "@paperclipai/shared";
import { HOME_DASHBOARD_SINCE_VALUES } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { MetricCard } from "@/components/MetricCard";
import { EmptyState } from "@/components/EmptyState";
import { useCompany } from "@/context/CompanyContext";
import { useTranslation } from "@/i18n";
import { useResourceMemberships, starredResourceIds } from "@/hooks/useResourceMemberships";
import { homeDashboardApi, homeDashboardQueryKeys } from "./api";
import { loadHomeDisplayPrefs, loadHomeGroupBy, loadHomeSince, saveHomeDisplayPrefs, saveHomeGroupBy, saveHomeSince } from "./preferences";
import { HomeDashboardTable } from "./HomeDashboardTable";
import { HomeDisplayFilterButton } from "./HomeDisplayFilterButton";
import { resolveHomeGrouping, type HomeDisplayPrefs, type HomeGroupBy, type HomeSubjectsView } from "./displayPrefs";
import { CompanyChip } from "@/microvac/all-companies/CompanyChip";

/**
 * MON-1636: the All companies home (ADR 0026, decision #6 of the 2026-12-12
 * grill): one block per non-archived company, each reading the same
 * per-company aggregation (MON-1635) as the single-company home page
 * (`HomePage.tsx`), with one shared Grouping/Period selector applied to every
 * block. The visit is recorded per company on leaving, same as the
 * single-company page.
 */
export function AllCompaniesHomePage({ SubjectsView }: { SubjectsView?: HomeSubjectsView }) {
  const { t } = useTranslation();
  const { companies } = useCompany();
  const queryClient = useQueryClient();
  const activeCompanies = companies.filter((company) => company.status !== "archived");
  const [chosenGroupBy, setGroupBy] = useState<HomeGroupBy>(() => loadHomeGroupBy());
  const { values: groupByValues, shown: shownGroupBy, table: groupBy } = resolveHomeGrouping(chosenGroupBy, SubjectsView);
  const [since, setSince] = useState<HomeDashboardSince>(() => loadHomeSince());
  const [displayPrefs, setDisplayPrefs] = useState<HomeDisplayPrefs>(() => loadHomeDisplayPrefs());

  const results = useQueries({
    queries: activeCompanies.map((company) => ({
      queryKey: homeDashboardQueryKeys.get(company.id, { groupBy, since }),
      queryFn: () => homeDashboardApi.get(company.id, { groupBy, since }),
    })),
  });

  const groupByLabels: Record<HomeGroupBy, string> = {
    subject: t("microvac.home.groupBy.subject"),
    project: t("microvac.home.groupBy.project"),
    agent: t("microvac.home.groupBy.agent"),
    goal: t("microvac.home.groupBy.goal"),
  };
  const sinceLabels: Record<HomeDashboardSince, string> = {
    last_visit: t("microvac.home.period.lastVisit"),
    "24h": t("microvac.home.period.h24"),
    "7d": t("microvac.home.period.d7"),
  };
  const columnHeader = groupByLabels[groupBy];
  const bySubject = SubjectsView !== undefined && shownGroupBy === "subject";

  const setGroupByAndSave = (value: HomeGroupBy) => {
    setGroupBy(value);
    saveHomeGroupBy(value);
  };
  const setSinceAndSave = (value: HomeDashboardSince) => {
    setSince(value);
    saveHomeSince(value);
  };
  const setDisplayPrefsAndSave = (value: HomeDisplayPrefs) => {
    setDisplayPrefs(value);
    saveHomeDisplayPrefs(value);
  };

  if (activeCompanies.length === 0) {
    return (
      <div className="flex flex-col gap-6" data-all-companies-home-page="">
        <h1 className="text-lg font-semibold text-foreground">{t("microvac.home.title")}</h1>
        <EmptyState icon={CircleDot} message={t("microvac.allCompanies.empty.decisions")} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6" data-all-companies-home-page="">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-semibold text-foreground">{t("microvac.home.title")}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-1" role="group" aria-label={t("microvac.home.groupBy.label")}>
          <span className="mr-1 text-xs text-muted-foreground">{t("microvac.home.groupBy.label")}</span>
          {groupByValues.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={shownGroupBy === value ? "secondary" : "ghost"}
              aria-pressed={shownGroupBy === value}
              onClick={() => setGroupByAndSave(value)}
              data-home-group-by={value}
            >
              {groupByLabels[value]}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-1" role="group" aria-label={t("microvac.home.period.label")}>
          <span className="mr-1 text-xs text-muted-foreground">{t("microvac.home.period.label")}</span>
          {HOME_DASHBOARD_SINCE_VALUES.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={since === value ? "secondary" : "ghost"}
              aria-pressed={since === value}
              onClick={() => setSinceAndSave(value)}
              data-home-period={value}
            >
              {sinceLabels[value]}
            </Button>
          ))}
        </div>
        {bySubject ? null : <HomeDisplayFilterButton prefs={displayPrefs} onChange={setDisplayPrefsAndSave} />}
      </div>

      {activeCompanies.map((company, index) => {
        const query = results[index];
        const data = query?.data;
        const quotaAlert = data?.quotaAlert;
        return (
          <CompanyHomeBlock
            key={company.id}
            companyId={company.id}
            companyName={company.name}
            companyChip={<CompanyChip company={company} />}
            subjects={SubjectsView && bySubject ? <SubjectsView companyId={company.id} companyPrefix={company.issuePrefix} since={data?.sinceFrom} period={since} /> : null}
            data={data}
            isPending={query?.isPending ?? true}
            isError={query?.isError ?? false}
            error={query?.error}
            onRetry={() => void query?.refetch()}
            groupBy={groupBy}
            columnHeader={columnHeader}
            quotaTriggered={quotaAlert?.triggered === true}
            quotaProvider={quotaAlert?.provider}
            quotaPercent={quotaAlert?.usedPercent}
            queryClient={queryClient}
            displayPrefs={displayPrefs}
          />
        );
      })}
    </div>
  );
}

function CompanyHomeBlock({
  companyId,
  companyName,
  companyChip,
  subjects,
  data,
  isPending,
  isError,
  error,
  onRetry,
  groupBy,
  columnHeader,
  quotaTriggered,
  quotaProvider,
  quotaPercent,
  queryClient,
  displayPrefs,
}: {
  companyId: string;
  companyName: string;
  companyChip: ReactNode;
  /** The view by subject; it takes the place of the table. */
  subjects: ReactNode;
  data: HomeDashboardResult | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  groupBy: HomeDashboardGroupBy;
  columnHeader: string;
  quotaTriggered: boolean;
  quotaProvider: string | null | undefined;
  quotaPercent: number | null | undefined;
  queryClient: ReturnType<typeof useQueryClient>;
  displayPrefs: HomeDisplayPrefs;
}) {
  const { t } = useTranslation();
  const [quotaDismissed, setQuotaDismissed] = useState(false);
  const showQuotaAlert = quotaTriggered && !quotaDismissed;
  const membershipsQuery = useResourceMemberships(companyId);
  const starredIds = (() => {
    const resourceType = groupBy === "agent" ? "agent" : groupBy === "project" ? "project" : null;
    return resourceType ? new Set(starredResourceIds(membershipsQuery.data, resourceType)) : new Set<string>();
  })();

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-4" data-all-companies-home-block={companyId}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        {companyChip}
        {companyName}
      </h2>

      {showQuotaAlert ? (
        <div role="status" data-home-quota-alert="" className="flex items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            {t("microvac.home.quotaAlert.text", { provider: quotaProvider ?? "", percent: quotaPercent ?? 0 })}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setQuotaDismissed(true)} aria-label={t("microvac.home.quotaAlert.dismiss")}>
            ✕
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        {/* This count has approvals only; the view by subject counts every decision itself. */}
        {subjects ? null : (
          <MetricCard
            icon={CircleDot}
            value={data ? data.counts.pendingDecisions : "—"}
            label={t("microvac.home.counters.decisions")}
            to="/decisions"
          />
        )}
        <MetricCard
          icon={AlertTriangle}
          value={data ? data.counts.blockedTasks : "—"}
          label={t("microvac.home.counters.blocked")}
          to="/blocked"
        />
      </div>

      {subjects && !isError ? subjects : (
        <HomeDashboardTable
          data={data}
          groupBy={groupBy}
          isPending={isPending}
          isError={isError}
          error={error}
          onRetry={onRetry}
          columnHeader={columnHeader}
          displayPrefs={displayPrefs}
          starredIds={starredIds}
        />
      )}

      <VisitRecorder companyId={companyId} queryClient={queryClient} />
    </section>
  );
}

/** Records the visit for this company when the whole All companies home unmounts (leaving the page). */
function VisitRecorder({ companyId, queryClient }: { companyId: string; queryClient: ReturnType<typeof useQueryClient> }) {
  // Mirrors HomePage's visit recording (decision #7): recorded on leaving, not on arrival.
  useEffect(() => {
    return () => {
      void homeDashboardApi.recordVisit(companyId).then(() => {
        void queryClient.invalidateQueries({ queryKey: ["microvac", "home-dashboard", companyId] });
      });
    };
  }, [companyId, queryClient]);
  return null;
}
