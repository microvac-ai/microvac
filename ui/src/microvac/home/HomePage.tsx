import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CircleDot } from "lucide-react";
import type { HomeDashboardSince } from "@paperclipai/shared";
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

/**
 * MON-1636: the home page (vue macro), replacing the Dashboard as the
 * company's default landing page (decision #2 of the 2026-12-12 grill).
 * Reads the aggregation built in MON-1635 (`GET /companies/:id/dashboard`).
 * See `doc/microvac/home-dashboard.md` for the full decision record.
 */
export function HomePage({ SubjectsView }: { SubjectsView?: HomeSubjectsView }) {
  const { t } = useTranslation();
  const { selectedCompanyId, selectedCompany } = useCompany();
  const queryClient = useQueryClient();
  const [chosenGroupBy, setGroupBy] = useState<HomeGroupBy>(() => loadHomeGroupBy());
  const { values: groupByValues, shown: shownGroupBy, table: groupBy } = resolveHomeGrouping(chosenGroupBy, SubjectsView);
  const [since, setSince] = useState<HomeDashboardSince>(() => loadHomeSince());
  const [quotaDismissed, setQuotaDismissed] = useState(false);
  const [displayPrefs, setDisplayPrefs] = useState<HomeDisplayPrefs>(() => loadHomeDisplayPrefs());

  const membershipsQuery = useResourceMemberships(selectedCompanyId);
  const starredIds = useMemo(() => {
    const resourceType = groupBy === "agent" ? "agent" : groupBy === "project" ? "project" : null;
    return resourceType ? new Set(starredResourceIds(membershipsQuery.data, resourceType)) : new Set<string>();
  }, [membershipsQuery.data, groupBy]);

  const query = useQuery({
    queryKey: selectedCompanyId ? homeDashboardQueryKeys.get(selectedCompanyId, { groupBy, since }) : ["microvac", "home-dashboard", "none"],
    queryFn: () => homeDashboardApi.get(selectedCompanyId as string, { groupBy, since }),
    enabled: selectedCompanyId != null,
  });

  // Decision #7: the visit is recorded when the person *leaves* the home
  // view, not on arrival, so "since my last visit" still covers this session.
  useEffect(() => {
    if (!selectedCompanyId) return;
    const companyId = selectedCompanyId;
    return () => {
      void homeDashboardApi.recordVisit(companyId).then(() => {
        void queryClient.invalidateQueries({ queryKey: ["microvac", "home-dashboard", companyId] });
      });
    };
  }, [selectedCompanyId, queryClient]);

  const data = query.data;
  const quotaAlert = data?.quotaAlert;
  const showQuotaAlert = !quotaDismissed && quotaAlert?.triggered === true;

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

  const periodLabel = useMemo(() => sinceLabels[since], [since, sinceLabels]);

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

  if (!selectedCompanyId) return null;

  const periodButtons = (
    <div className="ml-auto flex gap-1" role="group" aria-label={t("microvac.home.period.label")}>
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
  );

  return (
    <div className="flex flex-col gap-6" data-home-page="">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-semibold text-foreground">{t("microvac.home.title")}</h1>
      </div>

      {showQuotaAlert ? (
        <div role="status" data-home-quota-alert="" className="flex items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">
            {t("microvac.home.quotaAlert.text", { provider: quotaAlert?.provider ?? "", percent: quotaAlert?.usedPercent ?? 0 })}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setQuotaDismissed(true)} aria-label={t("microvac.home.quotaAlert.dismiss")}>
            ✕
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        {/* This count has approvals only; the view by subject counts every decision itself. */}
        {bySubject ? null : (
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

      <section className="flex flex-col gap-2" aria-labelledby="home-progress-heading">
        <div className="flex items-center gap-2">
          <h2 id="home-progress-heading" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("microvac.home.progress.heading")}
          </h2>
          <div className="ml-auto flex items-center gap-1" role="group" aria-label={t("microvac.home.groupBy.label")}>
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
            {bySubject ? null : <HomeDisplayFilterButton prefs={displayPrefs} onChange={setDisplayPrefsAndSave} />}
          </div>
        </div>
        {SubjectsView && bySubject ? (
          <>
            <div className="flex">{periodButtons}</div>
            {query.isError ? <p role="alert" className="text-sm text-destructive">{query.error.message}</p> : null}
            <SubjectsView companyId={selectedCompanyId} companyPrefix={selectedCompany?.issuePrefix ?? ""} since={data?.sinceFrom} period={since} />
          </>
        ) : (
          <HomeDashboardTable
            data={data}
            groupBy={groupBy}
            isPending={query.isPending}
            isError={query.isError}
            error={query.error}
            onRetry={() => void query.refetch()}
            columnHeader={columnHeader}
            displayPrefs={displayPrefs}
            starredIds={starredIds}
          />
        )}
      </section>

      {bySubject ? null : (
        <section className="flex flex-col gap-2" aria-labelledby="home-since-heading">
          <div className="flex items-center gap-2">
            <h2 id="home-since-heading" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("microvac.home.since.heading")}
              {data ? <span className="ml-2 normal-case text-foreground">{t("microvac.home.since.count", { count: data.closedTasksSince })}</span> : null}
            </h2>
            {periodButtons}
          </div>
          {!query.isPending && !query.isError && data && data.closedTasksSince === 0 ? (
            <EmptyState icon={CircleDot} message={t("microvac.home.since.empty", { period: periodLabel.toLowerCase() })} />
          ) : null}
        </section>
      )}
    </div>
  );
}
