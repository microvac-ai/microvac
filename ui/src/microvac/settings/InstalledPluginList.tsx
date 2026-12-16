import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { Link } from "@/lib/router";
import { useTranslation } from "@/i18n";
import { kindLabel, type InstalledRow } from "./installed";
import { TrustBadge } from "./TrustBadge";

function RowBody({ row, update }: { row: InstalledRow; update?: string }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{row.name}</span>
          {row.version ? <span className="font-mono text-xs text-muted-foreground">{row.version}</span> : null}
          <Badge variant={row.failing ? "destructive" : "outline"}>{row.status}</Badge>
          {update ? <Badge variant="secondary">{t("microvac.plugins.updateAvailable", { version: update })}</Badge> : null}
        </div>
        {row.description ? <p className="truncate text-sm text-muted-foreground">{row.description}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="hidden text-xs text-muted-foreground sm:inline">{kindLabel(row.kind)}</span>
        <TrustBadge level={row.trustLevel} />
        {row.href ? <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /> : null}
      </div>
    </>
  );
}

/**
 * Compact list of every installed plugin: one line each, linking to its
 * detail. `updates` maps a row key to the newer registry version, if any.
 * A bundled plugin not yet in `microvac.yml` (ADR 0011) carries no detail
 * link; it gets a toggle instead, enabling it in place via `onEnableBundled`.
 * Any other row with a `toggleId` (Microvac, isolated or adapter plugin, or
 * the Hermes adapter built-in, ADR 0008 / ADR 0011) gets a live enable/disable
 * toggle via `onToggleDisabled`, next to its link when it has one.
 */
export function InstalledPluginList({
  rows,
  updates = {},
  onEnableBundled,
  enablingBundledName = null,
  onToggleDisabled,
  togglingRowKey = null,
}: {
  rows: InstalledRow[];
  updates?: Record<string, string>;
  onEnableBundled?: (name: string) => void;
  enablingBundledName?: string | null;
  onToggleDisabled?: (row: InstalledRow) => void;
  togglingRowKey?: string | null;
}) {
  const { t } = useTranslation();
  return (
    <ul className="divide-y divide-border rounded-md border border-border" aria-label={t("microvac.plugins.installedList")}>
      {rows.map((row) => (
        <li key={row.key} data-plugin-row={row.key}>
          {row.href ? (
            <div className="flex items-center gap-2 px-4 py-3 hover:bg-accent/50">
              <Link to={row.href} className="flex min-w-0 flex-1 items-center gap-4">
                <RowBody row={row} update={updates[row.key]} />
              </Link>
              {row.toggleId !== null ? (
                <ToggleSwitch
                  checked={!row.disabled}
                  disabled={togglingRowKey === row.key}
                  aria-label={t("microvac.plugins.toggleLine", { name: row.name })}
                  onCheckedChange={() => onToggleDisabled?.(row)}
                />
              ) : null}
            </div>
          ) : row.toggleId !== null ? (
            <div className="flex items-center gap-4 px-4 py-3">
              <RowBody row={row} update={updates[row.key]} />
              <ToggleSwitch
                checked={!row.disabled}
                disabled={togglingRowKey === row.key}
                aria-label={t("microvac.plugins.toggleLine", { name: row.name })}
                onCheckedChange={() => onToggleDisabled?.(row)}
              />
            </div>
          ) : row.bundledName ? (
            <div className="flex items-center gap-4 px-4 py-3">
              <RowBody row={row} />
              <ToggleSwitch
                checked={false}
                disabled={enablingBundledName === row.bundledName}
                aria-label={t("microvac.plugins.enableBundled", { name: row.name })}
                onCheckedChange={() => onEnableBundled?.(row.bundledName!)}
              />
            </div>
          ) : (
            <div className="flex items-center gap-4 px-4 py-3" title={t("microvac.plugins.shipsWithMicrovac")}>
              <RowBody row={row} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
