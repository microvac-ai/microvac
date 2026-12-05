import { useState } from "react";
import { Link } from "@/lib/router";
import { useTranslation } from "@/i18n";
import { needsAttention, useCoreUpdates } from "./useCoreUpdates";

export const CORE_UPDATES_SETTINGS_PATH = "/company/settings/instance/updates";

/**
 * Admin notice for a new core version or an update that did not complete
 * (ADR 0012). Hidden for non-admins and on source installs.
 */
export function CoreUpdateBanner() {
  const { t } = useTranslation();
  const { status } = useCoreUpdates();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!needsAttention(status) || !status) return null;
  const key = `${status.latestVersion}:${status.run?.id ?? ""}:${status.run?.state ?? ""}`;
  if (dismissed === key) return null;
  const run = status.run;
  const message =
    run?.state === "drain_timeout"
      ? t("microvac.updates.banner.draining")
      : run?.state === "failed" || run?.state === "rolled_back"
        ? t("microvac.updates.banner.failed", { version: run.targetVersion })
        : t("microvac.updates.banner.available", { version: status.latestVersion });
  return (
    <div role="status" className="flex items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2 text-sm">
      <span>{message}</span>
      <span className="flex items-center gap-3">
        <Link className="font-medium underline" to={CORE_UPDATES_SETTINGS_PATH}>
          {t("microvac.updates.banner.open")}
        </Link>
        <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setDismissed(key)}>
          {t("microvac.common.dismiss")}
        </button>
      </span>
    </div>
  );
}
