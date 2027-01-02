import { AlertTriangle, CircleDot } from "lucide-react";
import type { HomeDashboardResult } from "@paperclipai/shared";
import { MetricCard } from "@/components/MetricCard";
import { useTranslation } from "@/i18n";

/**
 * The counters of the groupings that have a table. The view by subject has its
 * own; here, the count of decisions has approvals only.
 */
export function HomeCounters({ counts }: { counts: HomeDashboardResult["counts"] | undefined }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-2 gap-3 sm:max-w-md">
      <MetricCard icon={CircleDot} value={counts?.pendingDecisions ?? "—"} label={t("microvac.home.counters.decisions")} to="/decisions" />
      <MetricCard icon={AlertTriangle} value={counts?.blockedTasks ?? "—"} label={t("microvac.home.counters.blocked")} to="/blocked" />
    </div>
  );
}
