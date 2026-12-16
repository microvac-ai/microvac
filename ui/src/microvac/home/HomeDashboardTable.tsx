import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/EmptyState";
import { PageSkeleton } from "@/components/PageSkeleton";
import { QueryErrorState } from "@/components/QueryView";
import { useTranslation } from "@/i18n";
import { Link } from "@/lib/router";
import { Layers } from "lucide-react";
import type { HomeDashboardGroupBy, HomeDashboardResult, HomeDashboardRow } from "@paperclipai/shared";
import { applyHomeDisplayPrefs, DEFAULT_HOME_DISPLAY_PREFS, type HomeDisplayPrefs } from "./displayPrefs";

const EMPTY_STARRED_IDS: ReadonlySet<string> = new Set();

function rowHref(row: HomeDashboardRow): string {
  if (row.kind === "project") return `/projects/${row.id}`;
  if (row.kind === "agent") return `/agents/${row.id}`;
  return `/goals/${row.id}`;
}

/**
 * MON-1636: the progress table body (delivered / closed / open / blocked per
 * row), shared between the single-company home page and the All companies
 * home blocks (`AllCompaniesHomePage`) so both read the same aggregation the
 * same way.
 */
export function HomeDashboardTable({
  data,
  groupBy,
  isPending,
  isError,
  error,
  onRetry,
  columnHeader,
  displayPrefs = DEFAULT_HOME_DISPLAY_PREFS,
  starredIds = EMPTY_STARRED_IDS,
}: {
  data: HomeDashboardResult | undefined;
  groupBy: HomeDashboardGroupBy;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  onRetry: () => void;
  columnHeader: string;
  displayPrefs?: HomeDisplayPrefs;
  starredIds?: ReadonlySet<string>;
}) {
  const { t } = useTranslation();
  if (isPending) return <PageSkeleton variant="dashboard" />;
  if (isError) return <QueryErrorState error={error} size="inline" onRetry={onRetry} />;
  if (!data) return null;
  if (data.rows.length === 0) return <EmptyState icon={Layers} message={t("microvac.home.progress.empty")} />;
  const rows = applyHomeDisplayPrefs(data.rows, displayPrefs, starredIds);
  if (rows.length === 0) return <EmptyState icon={Layers} message={t("microvac.home.progress.allFilteredOut")} />;
  return (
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
          {rows.map((row) => (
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
  );
}
