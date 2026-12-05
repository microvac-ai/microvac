import { t as T } from "@/i18n";
import { useEffect, useMemo, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, RefreshCw } from "lucide-react";
import type { ToolConnection } from "@paperclipai/shared";
import { AGGREGATOR_APP_CATALOG } from "@paperclipai/shared/aggregator-app-catalog";
import { AGGREGATOR_NAMES, type AggregatorAppSnapshot, isAppAggregator } from "@paperclipai/shared/aggregator-apps";
import { useAccountIdentity } from "@/api/companies-query";
import { toolsApi } from "@/api/tools";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/queryKeys";
import { AppLogo } from "../AppLogo";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";

const catalogBySlug = new Map(AGGREGATOR_APP_CATALOG.map(app => [app.slug, app]));

export function ConnectedAggregatorApps({ connection }: { connection: ToolConnection }) {
  const queryClient = useQueryClient();
  const { userId, settled, failed } = useAccountIdentity();
  const queryKey = queryKeys.tools.aggregatorApps(connection.id, userId);
  const firstRefreshFor = useRef<string | null>(null);
  const identityKey = JSON.stringify([connection.id, userId]);
  const query = useQuery({
    queryKey,
    queryFn: () => toolsApi.listAggregatorApps(connection.id),
    enabled: settled,
    refetchOnWindowFocus: "always",
    refetchInterval: query => query.state.data?.sync.status === "syncing" ? 1500 : 60_000,
  });
  const queryView = useQueryView(query);
  const refresh = useMutation({
    mutationFn: (_viewingUserId: string | null) => toolsApi.syncAggregatorApps(connection.id, true),
    onSuccess: (result, viewingUserId) => queryClient.setQueryData(queryKeys.tools.aggregatorApps(connection.id, viewingUserId), result),
  });
  const data = settled ? query.data : undefined;
  const provider = data?.provider ?? connection.config?.sourceTemplateKey;
  const providerName = isAppAggregator(provider) ? AGGREGATOR_NAMES[provider] : "provider";
  const waitingForFirstRefresh = settled && data?.discovery.availability === "available" && firstRefreshFor.current !== identityKey;
  const syncing = waitingForFirstRefresh || refresh.isPending || data?.sync.status === "syncing";
  const queryPending = query.isLoading || queryView.kind === "reconnecting";
  // A transient refetch failure (`stale`) keeps the last loaded apps; only a real failure counts.
  const loadFailed = queryView.kind === "error" || failed;
  const syncFailed = Boolean(refresh.error) || data?.sync.status === "error";
  const unavailable = data && data.discovery.availability !== "available";
  const apps = useMemo(() => {
    const grouped = new Map<string, AggregatorAppSnapshot[]>();
    for (const snapshot of data?.apps ?? []) {
      if (!snapshot.accounts.length) continue;
      grouped.set(snapshot.appSlug, [...(grouped.get(snapshot.appSlug) ?? []), snapshot]);
    }
    return [...grouped.values()].sort((a, b) => a[0].appName.localeCompare(b[0].appName));
  }, [data?.apps]);
  useEffect(() => {
    if (!waitingForFirstRefresh) return;
    firstRefreshFor.current = identityKey;
    refresh.mutate(userId);
  }, [waitingForFirstRefresh, identityKey, refresh.mutate, userId]);

  return <section aria-labelledby="connected-aggregator-apps-heading" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="connected-aggregator-apps-heading" className="text-sm font-semibold">{T("pages.apps.appDetail.ConnectedAggregatorApps.connectedApps")}</h2>
      <Button variant="outline" size="sm" aria-label={T("pages.apps.appDetail.ConnectedAggregatorApps.refreshProvidername", { providerName })}
        disabled={!settled || queryPending || syncing || Boolean(unavailable)}
        onClick={() => refresh.mutate(userId)}>
        <RefreshCw className={syncing ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
        {syncing ? T("pages.apps.appDetail.ConnectedAggregatorApps.refreshing") : T("pages.apps.appDetail.ConnectedAggregatorApps.refreshProvidername", { providerName })}
      </Button>
    </div>
    {queryView.kind === "error" ? <QueryErrorState error={query.error} action={T("pages.apps.appDetail.ConnectedAggregatorApps.loadProvidernameApps", { providerName })} onRetry={queryView.retry} retrying={queryView.isFetching} /> : null}
    {failed || syncFailed ? <p role="alert" className="text-sm text-destructive">
      {T("pages.apps.appDetail.ConnectedAggregatorApps.couldnTRefreshProvidername", { providerName })}{apps.length ? T("pages.apps.appDetail.ConnectedAggregatorApps.lastKnownAppsAre") : T("pages.apps.appDetail.ConnectedAggregatorApps.tryRefreshingAgain")}
    </p> : null}
    {syncing ? <p role="status" className="text-sm text-muted-foreground">
      {T("pages.apps.appDetail.ConnectedAggregatorApps.refreshingApps")}{data?.sync.total ? ` ${data.sync.checked} of ${data.sync.total}` : ""}
    </p> : refresh.isSuccess && !syncFailed && !unavailable ? <p role="status" className="text-sm text-muted-foreground">{T("pages.apps.appDetail.ConnectedAggregatorApps.appsRefreshed")}</p> : null}
    {(!settled && !failed) || queryPending ? <p role="status" className="text-sm text-muted-foreground">{T("pages.apps.appDetail.ConnectedAggregatorApps.loadingApps")}</p>
      : apps.length ? <ul aria-label={T("pages.apps.appDetail.ConnectedAggregatorApps.connectedProvidernameApps", { providerName })} tabIndex={0}
        className="max-h-80 overflow-y-auto rounded-lg border border-border divide-y divide-border">
        {apps.map(snapshots => {
          const app = snapshots[0];
          const accounts = [...new Map(snapshots.flatMap(snapshot => snapshot.accounts).map(account => [account.id, account])).values()];
          const stale = loadFailed || syncFailed || unavailable || snapshots.some(snapshot => snapshot.freshness === "stale" || snapshot.errorAt);
          const connected = !stale && accounts.some(account => account.status === "ACTIVE");
          const status = stale ? T("pages.apps.appDetail.ConnectedAggregatorApps.notVerified") : connected ? T("pages.apps.appDetail.ConnectedAggregatorApps.connected")
            : accounts.some(account => account.status === "UNVERIFIED") ? T("pages.apps.appDetail.ConnectedAggregatorApps.notVerified")
            : accounts.some(account => account.status === "INITIATED") ? T("pages.apps.appDetail.ConnectedAggregatorApps.waitingForSignIn") : T("pages.apps.appDetail.ConnectedAggregatorApps.needsSignIn");
          const logoUrl = catalogBySlug.get(app.appSlug)?.routes.find(route => route.provider === provider)?.logoUrl;
          return <li key={app.appSlug} className="flex items-center gap-3 px-3 py-3">
            <AppLogo name={app.appName} brandKey={app.appSlug} logoUrl={logoUrl} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium" title={app.appName}>{app.appName}</p>
              {accounts.length > 1 ? <p className="text-xs text-muted-foreground">{accounts.length} {T("pages.apps.appDetail.ConnectedAggregatorApps.w.accounts")}</p>
                : accounts[0]?.alias ? <p className={`truncate text-xs text-muted-foreground ${ANALYTICS_MASK_CLASS}`}>{accounts[0].alias}</p> : null}
            </div>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              {connected ? <Check className="size-4 text-(--status-task-done)" aria-hidden="true" /> : null}
              {status}
            </span>
          </li>;
        })}
      </ul> : !loadFailed && !syncFailed && !syncing ? <p className="text-sm text-muted-foreground">
        {data?.discovery.message ?? T("pages.apps.appDetail.ConnectedAggregatorApps.noConnectedAppsFound", { providerName })}
      </p> : null}
  </section>;
}
