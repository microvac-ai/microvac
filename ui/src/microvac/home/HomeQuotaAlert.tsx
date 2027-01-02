import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { HomeDashboardQuotaAlert } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

/** The quota warning of one company, until the person closes it. */
export function HomeQuotaAlert({ alert }: { alert: HomeDashboardQuotaAlert | undefined }) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed || !alert?.triggered) return null;
  return (
    <div role="status" data-home-quota-alert="" className="flex items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle className="size-4 shrink-0" />
      <span className="flex-1">{t("microvac.home.quotaAlert.text", { provider: alert.provider ?? "", percent: alert.usedPercent ?? 0 })}</span>
      <Button size="sm" variant="ghost" onClick={() => setDismissed(true)} aria-label={t("microvac.home.quotaAlert.dismiss")}>
        ✕
      </Button>
    </div>
  );
}
