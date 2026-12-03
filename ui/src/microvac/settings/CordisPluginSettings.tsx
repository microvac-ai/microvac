import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Blocks } from "lucide-react";
import { MICROVAC_PLUGIN_SETTINGS_SLOT, type MicrovacPluginSettings } from "@paperclipai/shared";
import { adaptersApi } from "@/api/adapters";
import { ApiError } from "@/api/client";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { pluginsApi } from "@/api/plugins";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { queryKeys } from "@/lib/queryKeys";
import { Link, useSearchParams } from "@/lib/router";
import { clientPluginFailures, subscribeClientPluginFailures } from "../kernel/failures";
import { MicrovacSlotHost } from "../kernel/paperclip-slots";
import { PluginConfigForm } from "./PluginConfigForm";
import { PluginInstallCard } from "./PluginInstallCard";
import { PluginLifecycleCard } from "./PluginLifecycleCard";
import { InstalledPluginList } from "./InstalledPluginList";
import { MarketplaceTab } from "./MarketplaceTab";
import { ConfigJournalTab } from "./ConfigJournalTab";
import { ConfigGuardrailsTab } from "./ConfigGuardrailsTab";
import { installedRows, SETTINGS_PLUGINS_PATH } from "./installed";
import { TrustBadge } from "./TrustBadge";

/**
 * Settings > Plugins (ADR 0011). The Installed tab lists every plugin the
 * instance runs: the Microvac plugins of `microvac.yml`, the read-only
 * built-ins, the isolated plugins and the npm adapters, each with its trust
 * level. A Microvac plugin opens a detail page: its header, a form generated
 * from its config schema (saved back to the file, applied without a
 * restart), the slot where its client plugin adds a panel of its own, its
 * lifecycle (disable, change version, remove) and its technical details.
 */

const STATE_LABELS: Record<MicrovacPluginSettings["state"], string> = {
  running: "Running",
  starting: "Starting",
  failed: "Failed",
  stopped: "Stopped",
};

function saveErrorMessage(error: unknown): { body: string; issues: string[] } {
  const details = error instanceof ApiError && typeof error.body === "object" && error.body !== null
    ? (error.body as { details?: { issues?: unknown } }).details
    : undefined;
  const issues = Array.isArray(details?.issues) ? details.issues.filter((issue): issue is string => typeof issue === "string") : [];
  return { body: describeError(error, { action: "save the plugin config" }).body, issues };
}

function MicrovacPluginDetail({ plugin }: { plugin: MicrovacPluginSettings }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(plugin.config);
  const [dirty, setDirty] = useState(false);

  // A save or a hand edit of microvac.yml refreshes the plugin: show it unless the form holds unsaved changes.
  useEffect(() => {
    if (!dirty) setDraft(plugin.config);
  }, [plugin.config, dirty]);

  const save = useMutation({
    mutationFn: () => microvacPluginsApi.updateConfig(plugin.id, { config: draft }),
    onSuccess: async (updated) => {
      setDirty(false);
      setDraft(updated.config);
      await queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins });
    },
  });
  const saveError = save.error ? saveErrorMessage(save.error) : null;
  const pluginContext = useMemo(() => ({ pluginName: plugin.name }), [plugin.name]);
  // Why this page could not start the plugin's client face (e.g. a Microvac UI version it cannot satisfy).
  const clientFailure = useSyncExternalStore(subscribeClientPluginFailures, clientPluginFailures).get(plugin.name);

  return (
    <div className="space-y-6">
      <div className="space-y-2" data-testid="plugin-detail-header">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">{plugin.displayName}</h2>
          {plugin.version ? <span className="font-mono text-sm text-muted-foreground">{plugin.version}</span> : null}
          <Badge variant={plugin.state === "failed" ? "destructive" : "outline"}>{STATE_LABELS[plugin.state]}</Badge>
          {plugin.disabled ? <Badge variant="secondary">Disabled</Badge> : null}
          {plugin.restartRequired ? <Badge variant="secondary">Restart needed</Badge> : null}
          <TrustBadge level={plugin.trustLevel} />
        </div>
        {plugin.description ? <p className="text-sm text-muted-foreground">{plugin.description}</p> : null}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
          <CardDescription>Saved to microvac.yml and applied without a restart.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {clientFailure ? (
            <p role="alert" className="text-sm text-destructive">
              Its page code did not start: {clientFailure}
            </p>
          ) : null}
          {plugin.schema ? (
            <PluginConfigForm
              idPrefix={`plugin-${plugin.id}`}
              schema={plugin.schema}
              value={draft}
              secretsSet={plugin.secretsSet}
              disabled={save.isPending}
              onChange={(next) => {
                setDraft(next);
                setDirty(true);
                save.reset();
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {plugin.state === "running"
                ? "This plugin has no settings."
                : "Settings appear once the plugin runs."}
            </p>
          )}
          <MicrovacSlotHost slotKey={MICROVAC_PLUGIN_SETTINGS_SLOT} context={pluginContext} />
          {saveError ? (
            <div role="alert" className="space-y-1 text-sm text-destructive">
              <p>{saveError.body}</p>
              {saveError.issues.length > 0 ? (
                <ul className="list-disc pl-5 font-mono">
                  {saveError.issues.map((issue) => <li key={issue}>{issue}</li>)}
                </ul>
              ) : null}
            </div>
          ) : null}
        </CardContent>
        {plugin.schema ? (
          <CardFooter className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setDraft(plugin.config);
                setDirty(false);
                save.reset();
              }}
            >
              Discard changes
            </Button>
            <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save settings"}
            </Button>
          </CardFooter>
        ) : null}
      </Card>
      <PluginLifecycleCard plugin={plugin} />
      <details className="rounded-md border border-border px-4 py-3 text-sm" data-testid="plugin-technical-details">
        <summary className="cursor-pointer font-medium">Technical details</summary>
        <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
          <dt className="text-muted-foreground">Package</dt>
          <dd className="font-mono break-all">{plugin.name}</dd>
          <dt className="text-muted-foreground">Entry id</dt>
          <dd className="font-mono break-all">{plugin.id}</dd>
          <dt className="text-muted-foreground">Integrity</dt>
          <dd className="font-mono break-all">{plugin.integrity ?? (plugin.source === "npm" ? "Unknown" : "Ships with Microvac")}</dd>
          <dt className="text-muted-foreground">Last error</dt>
          <dd className="font-mono break-all whitespace-pre-wrap">{plugin.lastError ?? "None"}</dd>
        </dl>
      </details>
    </div>
  );
}

/** Row keys of the Installed list for the entry ids `GET /microvac/marketplace/updates` returns. */
function updateBadges(updates: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(updates ?? {}).map(([id, version]) => [`microvac:${id}`, version]));
}

/** Package names already installed, so a listing shows "Installed" rather than an install button. */
function installedNames(
  microvac: MicrovacPluginSettings[],
  isolated: { packageName: string }[] | undefined,
  adapters: { packageName?: string | null }[] | undefined,
): Set<string> {
  return new Set([
    ...microvac.map((plugin) => plugin.name),
    ...(isolated ?? []).map((plugin) => plugin.packageName),
    ...(adapters ?? []).flatMap((adapter) => (adapter.packageName ? [adapter.packageName] : [])),
  ]);
}

function OptionalListNote({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return <p role="status" className="text-sm text-muted-foreground">Not listed: {errors.join("; ")}.</p>;
}

export function CordisPluginSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("plugin");

  const pluginsQuery = useQuery({
    queryKey: queryKeys.instance.cordisPlugins,
    queryFn: () => microvacPluginsApi.list(),
  });
  // The other kinds are listed when their API answers; a failure only hides them.
  const builtInsQuery = useQuery({
    queryKey: queryKeys.instance.builtInPlugins,
    queryFn: () => microvacPluginsApi.listBuiltIns(),
    enabled: !selectedId,
  });
  const isolatedQuery = useQuery({ queryKey: queryKeys.plugins.all, queryFn: () => pluginsApi.list(), enabled: !selectedId });
  const adaptersQuery = useQuery({ queryKey: queryKeys.adapters.all, queryFn: () => adaptersApi.list(), enabled: !selectedId });
  const updatesQuery = useQuery({
    queryKey: [...queryKeys.instance.cordisPlugins, "updates"],
    queryFn: () => microvacPluginsApi.updates(),
    enabled: !selectedId,
    staleTime: 10 * 60_000,
  });
  const requestedTab = searchParams.get("tab");
  const tab = requestedTab === "marketplace" || requestedTab === "changes" || requestedTab === "guardrails" ? requestedTab : "installed";
  const setTab = (next: string) => setSearchParams(next === "installed" ? {} : { tab: next }, { replace: true });
  const view = useQueryView(pluginsQuery);
  const selected = selectedId ? pluginsQuery.data?.find((plugin) => plugin.id === selectedId) : undefined;

  useEffect(() => {
    setBreadcrumbs(
      selected
        ? [{ label: "Settings", href: "/company/settings" }, { label: "Plugins", href: SETTINGS_PLUGINS_PATH }, { label: selected.displayName }]
        : [{ label: "Settings", href: "/company/settings" }, { label: "Plugins" }],
    );
  }, [setBreadcrumbs, selected]);

  const rows = useMemo(
    () =>
      pluginsQuery.data
        ? installedRows({
            microvac: pluginsQuery.data,
            builtIns: builtInsQuery.data,
            isolated: isolatedQuery.data,
            adapters: adaptersQuery.data,
          })
        : [],
    [pluginsQuery.data, builtInsQuery.data, isolatedQuery.data, adaptersQuery.data],
  );
  const listErrors = [
    builtInsQuery.error ? "built-in plugins" : null,
    isolatedQuery.error ? "isolated plugins" : null,
    adaptersQuery.error ? "adapters" : null,
  ].filter((error): error is string => error !== null);

  return (
    <div className="max-w-4xl space-y-8">
      {selectedId ? (
        <Link to={SETTINGS_PLUGINS_PATH} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          All plugins
        </Link>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Blocks className="h-5 w-5 text-muted-foreground" />
            <h1 className="text-lg font-semibold">Plugins</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Everything this instance runs. Open a Microvac plugin to change its settings; saved changes apply without a restart.
          </p>
        </div>
      )}
      {pluginsQuery.error ? (
        <QueryErrorState
          size="page"
          error={pluginsQuery.error}
          action="load the plugins"
          onRetry={view.retry}
          retrying={view.isFetching}
        />
      ) : !pluginsQuery.data ? (
        <p className="text-sm text-muted-foreground">Loading plugins…</p>
      ) : selectedId ? (
        selected ? (
          <MicrovacPluginDetail key={selected.id} plugin={selected} />
        ) : (
          <p className="text-sm text-muted-foreground">No plugin with the id {selectedId} is listed in microvac.yml.</p>
        )
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="installed">Installed</TabsTrigger>
            <TabsTrigger value="marketplace">Marketplace</TabsTrigger>
            <TabsTrigger value="changes">Changes</TabsTrigger>
            <TabsTrigger value="guardrails">Guardrails</TabsTrigger>
          </TabsList>
          <TabsContent value="installed" className="space-y-4">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No plugin is installed. Find one in the marketplace or add an entry to microvac.yml.</p>
            ) : (
              <InstalledPluginList rows={rows} updates={updateBadges(updatesQuery.data)} />
            )}
            <OptionalListNote errors={listErrors} />
          </TabsContent>
          <TabsContent value="marketplace" className="space-y-6">
            <MarketplaceTab installedNames={installedNames(pluginsQuery.data, isolatedQuery.data, adaptersQuery.data)} />
            <PluginInstallCard />
          </TabsContent>
          <TabsContent value="changes" className="space-y-4">
            <ConfigJournalTab />
          </TabsContent>
          <TabsContent value="guardrails" className="space-y-4">
            <ConfigGuardrailsTab />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
