import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Link } from "@/lib/router";
import { KIND_LABELS, type InstalledRow } from "./installed";
import { TrustBadge } from "./TrustBadge";

function RowBody({ row, update }: { row: InstalledRow; update?: string }) {
  return (
    <>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{row.name}</span>
          {row.version ? <span className="font-mono text-xs text-muted-foreground">{row.version}</span> : null}
          <Badge variant={row.failing ? "destructive" : "outline"}>{row.status}</Badge>
          {update ? <Badge variant="secondary">Update available: {update}</Badge> : null}
        </div>
        {row.description ? <p className="truncate text-sm text-muted-foreground">{row.description}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="hidden text-xs text-muted-foreground sm:inline">{KIND_LABELS[row.kind]}</span>
        <TrustBadge level={row.trustLevel} />
        {row.href ? <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /> : null}
      </div>
    </>
  );
}

/**
 * Compact list of every installed plugin: one line each, linking to its
 * detail. `updates` maps a row key to the newer registry version, if any.
 */
export function InstalledPluginList({ rows, updates = {} }: { rows: InstalledRow[]; updates?: Record<string, string> }) {
  return (
    <ul className="divide-y divide-border rounded-md border border-border" aria-label="Installed plugins">
      {rows.map((row) => (
        <li key={row.key} data-plugin-row={row.key}>
          {row.href ? (
            <Link to={row.href} className="flex items-center gap-4 px-4 py-3 hover:bg-accent/50">
              <RowBody row={row} update={updates[row.key]} />
            </Link>
          ) : (
            <div className="flex items-center gap-4 px-4 py-3" title="Ships with Microvac">
              <RowBody row={row} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
