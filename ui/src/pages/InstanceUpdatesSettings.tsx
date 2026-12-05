import { useEffect } from "react";
import { Download } from "lucide-react";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { CoreUpdatesSection } from "@/microvac/updates/CoreUpdatesSection";
import { t as T } from "@/i18n";

/**
 * Settings > Updates: version, channel, update actions, rollback and restore
 * (ADR 0012). Split out of General into its own category (MON-1158) so the
 * update controls get real room instead of being squeezed into the General
 * page.
 */
export function InstanceUpdatesSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();

  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.InstanceUpdatesSettings.settings"), href: "/company/settings" },
      { label: T("pages.InstanceUpdatesSettings.updates") },
    ]);
  }, [setBreadcrumbs]);

  return (
    <div className="max-w-4xl space-y-8">
      <div className="flex items-center gap-2">
        <Download className="h-5 w-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{T("pages.InstanceUpdatesSettings.updates")}</h1>
      </div>
      <CoreUpdatesSection />
    </div>
  );
}
