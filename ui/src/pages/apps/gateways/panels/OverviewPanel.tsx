import { t as T } from "@/i18n";
import { Copy } from "lucide-react";
import type { ToolMcpGatewayWithTokens, ToolProfileWithDetails } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useToast } from "@/context/ToastContext";
import { cn } from "@/lib/utils";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  activeTokenCount,
  allowedToolsLabel,
  expiringTokenCount,
  formatScope,
  type GatewayAppRow,
  gatewayAppDisplayName,
  isGatewayOn,
} from "../gateway-helpers";

export function OverviewPanel({
  gateway,
  profile,
  apps,
  agentNames,
  projectNames,
  toggleDisabled,
  onToggle,
}: {
  gateway: ToolMcpGatewayWithTokens;
  profile: ToolProfileWithDetails | undefined;
  apps: GatewayAppRow[];
  agentNames: Map<string, string>;
  projectNames: Map<string, string>;
  toggleDisabled: boolean;
  onToggle: () => void;
}) {
  const { pushToast } = useToast();
  const endpoint = `${typeof window !== "undefined" ? window.location.origin : ""}${gateway.endpointPath}`;
  const active = activeTokenCount(gateway);
  const expiring = expiringTokenCount(gateway);
  const needsAttention = apps.filter((app) => app.needsAttention);
  const on = isGatewayOn(gateway);

  const snippet = [
    "{",
    '  "mcpServers": {',
    `    "paperclip-${gateway.displaySlug}": {`,
    `      "url": "${endpoint}",`,
    '      "headers": { "Authorization": "Bearer pcgw_•••_TOKEN" }',
    "    }",
    "  }",
    "}",
  ].join("\n");

  async function copy(value: string, label: string) {
    try {
      await copyTextToClipboard(value);
      pushToast({ title: T("pages.apps.gateways.panels.OverviewPanel.copied"), body: label, tone: "success" });
    } catch {
      pushToast({ title: T("pages.apps.gateways.panels.OverviewPanel.copyFailed"), body: T("pages.apps.gateways.panels.OverviewPanel.clipboardAccessIsUnavailable"), tone: "error" });
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border p-4">
          <div className="text-xs font-medium text-muted-foreground">{on ? T("pages.apps.gateways.panels.OverviewPanel.on") : T("pages.apps.gateways.panels.OverviewPanel.off")}</div>
          <div className="mt-2">
            <ToggleSwitch checked={on} disabled={toggleDisabled} onCheckedChange={onToggle} aria-label={T("pages.apps.gateways.panels.OverviewPanel.toggleGateway")} />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{T("pages.apps.gateways.panels.OverviewPanel.toggleTheWholeGateway")}</p>
        </div>
        <StatCard label={T("pages.apps.gateways.panels.OverviewPanel.apps")}>
          {apps.length} {apps.length === 1 ? T("words.app") : T("words.apps")}
          {profile ? ` · ${allowedToolsLabel(profile)}` : ""}
        </StatCard>
        <StatCard label={T("pages.apps.gateways.panels.OverviewPanel.tokens")}>
          {active} {T("pages.apps.gateways.panels.OverviewPanel.w.active")}{expiring > 0 ? ` · ${expiring} expiring` : ""}
        </StatCard>
        <StatCard label={T("pages.apps.gateways.panels.OverviewPanel.health")}>
          {needsAttention.length === 0 ? T("pages.apps.gateways.panels.OverviewPanel.allGreen") : T("pages.apps.gateways.panels.OverviewPanel.needsattentioncountNeedsAttention", { needsAttentionCount: needsAttention.length })}
        </StatCard>
      </div>

      <section className="rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">{T("pages.apps.gateways.panels.OverviewPanel.whoCanUseIt")}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {T("pages.apps.gateways.panels.OverviewPanel.anyoneHoldingAnActive")}
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Chip>{T("pages.apps.gateways.panels.OverviewPanel.scope")} {formatScope(gateway, projectNames, agentNames)}</Chip>
          <Chip>{T("pages.apps.gateways.panels.OverviewPanel.profile")} {profile?.name ?? T("pages.apps.gateways.panels.OverviewPanel.unavailable")}</Chip>
          <Chip>{active} {T("pages.apps.gateways.panels.OverviewPanel.w.active")} {active === 1 ? T("words.token") : T("words.tokens")}</Chip>
        </div>
      </section>

      <section className="rounded-lg border border-border p-4">
        <h3 className="text-sm font-semibold text-foreground">{T("pages.apps.gateways.panels.OverviewPanel.appsInThisGateway")}</h3>
        {apps.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            {T("pages.apps.gateways.panels.OverviewPanel.thisGatewaySProfile")}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {apps.map((app) => (
              <AppRow key={app.application.id} app={app} />
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-border bg-muted/30 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">{T("pages.apps.gateways.panels.OverviewPanel.howClientsConnect")}</h3>
          <Button variant="outline" size="sm" onClick={() => void copy(snippet, T("pages.apps.gateways.panels.OverviewPanel.clientConfig"))}>
            <Copy className="mr-1 h-3.5 w-3.5" />
            {T("pages.apps.gateways.panels.OverviewPanel.copy")}
          </Button>
        </div>
        <pre className="mt-3 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-3 font-mono text-xs text-muted-foreground">
          {snippet}
        </pre>
      </section>
    </div>
  );
}

function StatCard({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border p-4">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-2 text-sm font-semibold text-foreground">{children}</div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-border px-3 py-1 text-xs font-medium text-foreground">
      {children}
    </span>
  );
}

function AppRow({ app }: { app: GatewayAppRow }) {
  const href = app.connection
    ? `/apps/${app.connection.id}/permissions`
    : `/apps/app/${app.application.id}/permissions`;
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <Link to={href} className="font-medium text-foreground hover:underline">
          {gatewayAppDisplayName(app)}
        </Link>
        <div className="text-xs text-muted-foreground">
          {app.toolCount} {app.toolCount === 1 ? T("words.tool") : T("words.tools")}
          {app.needsAttention && app.attentionReason ? ` · ${app.attentionReason}` : ""}
        </div>
      </div>
      <span
        className={cn(
          "shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium",
          app.needsAttention
            ? "border-foreground bg-foreground text-background"
            : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
        )}
      >
        {app.needsAttention ? T("pages.apps.gateways.panels.OverviewPanel.needsAttention") : T("pages.apps.gateways.panels.OverviewPanel.healthy")}
      </span>
    </li>
  );
}
