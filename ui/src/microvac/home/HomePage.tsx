import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CircleDot, Layers } from "lucide-react";
import type { HomeDashboardGroupBy, HomeDashboardRow, HomeDashboardSince } from "@paperclipai/shared";
import { HOME_DASHBOARD_GROUP_BY_VALUES, HOME_DASHBOARD_SINCE_VALUES } from "@paperclipai/shared";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MetricCard } from "@/components/MetricCard";
import { EmptyState } from "@/components/EmptyState";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState } from "@/components/QueryView";
import { useCompany } from "@/context/CompanyContext";
import { useTranslation } from "@/i18n";
import { Link } from "@/lib/router";
import { homeDashboardApi, homeDashboardQueryKeys } from "./api";
import { loadHomeGroupBy, loadHomeSince, saveHomeGroupBy, saveHomeSince } from "./preferences";

function rowHref(row: HomeDashboardRow): string {
  if (row.kind === "project") return `/projects/${row.id}`;
  if (row.kind === "agent") return `/agents/${row.id}`;
  return `/goals/${row.id}`;
}

/**
 * MON-1636: the home page (vue macro), replacing the Dashboard as the
 * company's default landing page (decision #2 of the 2026-12-12 grill).
 * Reads the aggregation built in MON-1635 (`GET /companies/:id/dashboard`).
 * See `doc/microvac/home-dashboard.md` for the full decision record.
 */
export function HomePage() {
  const { t } = useTranslation();
  const { selectedCompanyId } = useCompany();
  const queryClient = useQueryClient();
  const [groupBy, setGroupBy] = useState<HomeDashboardGroupBy>(() => loadHomeGroupBy());
  const [since, setSince] = useState<HomeDashboardSince>(() => loadHomeSince());
  const [quotaDismissed, setQuotaDismissed] = useState(false);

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

  const groupByLabels: Record<HomeDashboardGroupBy, string> = {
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

  const periodLabel = useMemo(() => sinceLabels[since], [since, sinceLabels]);

  const setGroupByAndSave = (value: HomeDashboardGroupBy) => {
    setGroupBy(value);
    saveHomeGroupBy(value);
  };
  const setSinceAndSave = (value: HomeDashboardSince) => {
    setSince(value);
    saveHomeSince(value);
  };

  if (!selectedCompanyId) return null;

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
        <MetricCard
          icon={CircleDot}
          value={data ? data.counts.pendingDecisions : "—"}
          label={t("microvac.home.counters.decisions")}
          to="/decisions"
        />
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
          <div className="ml-auto flex gap-1" role="group" aria-label={t("microvac.home.groupBy.label")}>
            {HOME_DASHBOARD_GROUP_BY_VALUES.map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={groupBy === value ? "secondary" : "ghost"}
                aria-pressed={groupBy === value}
                onClick={() => setGroupByAndSave(value)}
                data-home-group-by={value}
              >
                {groupByLabels[value]}
              </Button>
            ))}
          </div>
        </div>
        {query.isPending ? (
          <PageSkeleton variant="dashboard" />
        ) : query.isError ? (
          <QueryErrorState error={query.error} size="inline" onRetry={() => void query.refetch()} />
        ) : data && data.rows.length === 0 ? (
          <EmptyState icon={Layers} message={t("microvac.home.progress.empty")} />
        ) : data ? (
          <Card className="overflow-hidden py-0" data-home-progress-table="">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="px-3 py-2 text-left font-medium">{columnHeader}</th>
                  {groupBy !== "agent" ? <th className="px-3 py-2 text-right font-medium">{t("microvac.home.progress.delivered7d")}</th> : null}
                  <th className="px-3 py-2 text-right font-medium">{t("microvac.home.progress.closed7d")}</th>
                  <th className="px-3 py-2 text-right font-medium hidden sm:table-cell">{t("microvac.home.progress.open")}</th>
                  <th className="px-3 py-2 text-right font-medium hidden sm:table-cell">{t("microvac.home.progress.blocked")}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={`${row.kind}:${row.id}`} className="border-b border-border last:border-0 hover:bg-accent/40" data-home-progress-row={row.id}>
                    <td className="px-3 py-2 align-top">
                      <Link to={rowHref(row)} className="font-medium text-foreground no-underline hover:underline">
                        {row.name}
                      </Link>
                    </td>
                    {groupBy !== "agent" ? (
                      <td className="px-3 py-2 text-right align-top tabular-nums">
                        {row.delivery.repoAvailable === false ? (
                          <span className="text-muted-foreground">—</span>
                        ) : row.delivery.githubUnavailable ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <>
                            {row.delivery.mergedPrCount7d != null
                              ? t("microvac.home.progress.prCount", { count: row.delivery.mergedPrCount7d })
                              : <span className="text-muted-foreground">—</span>}
                            {row.delivery.latestRelease ? (
                              <span className="block text-xs text-muted-foreground">{row.delivery.latestRelease.tag}</span>
                            ) : null}
                          </>
                        )}
                      </td>
                    ) : null}
                    <td className="px-3 py-2 text-right align-top tabular-nums">{row.closed7d}</td>
                    <td className="px-3 py-2 text-right align-top tabular-nums hidden sm:table-cell">{row.open}</td>
                    <td className={`px-3 py-2 text-right align-top tabular-nums hidden sm:table-cell ${row.blocked > 0 ? "text-destructive" : ""}`}>
                      {row.blocked > 0 ? row.blocked : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ) : null}
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="home-since-heading">
        <div className="flex items-center gap-2">
          <h2 id="home-since-heading" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("microvac.home.since.heading")}
            {data ? <span className="ml-2 normal-case text-foreground">{t("microvac.home.since.count", { count: data.closedTasksSince })}</span> : null}
          </h2>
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
        </div>
        {!query.isPending && !query.isError && data && data.closedTasksSince === 0 ? (
          <EmptyState icon={CircleDot} message={t("microvac.home.since.empty", { period: periodLabel.toLowerCase() })} />
        ) : null}
      </section>
    </div>
  );
}
