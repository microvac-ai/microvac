import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Blocks } from "lucide-react";
import { MICROVAC_PLUGIN_SETTINGS_SLOT, type MicrovacPluginSettings } from "@paperclipai/shared";
import { adaptersApi } from "@/api/adapters";
import { ApiError } from "@/api/client";
import { describeError } from "@/api/errors";
import { microvacHermesAdapterApi } from "@/api/microvacHermesAdapter";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { pluginsApi } from "@/api/plugins";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { t, useTranslation } from "@/i18n";
import { installedRows, SETTINGS_PLUGINS_PATH, stateLabel, type InstalledRow } from "./installed";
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

function saveErrorMessage(error: unknown): { body: string; issues: string[] } {
  const details = error instanceof ApiError && typeof error.body === "object" && error.body !== null
    ? (error.body as { details?: { issues?: unknown } }).details
    : undefined;
  const issues = Array.isArray(details?.issues) ? details.issues.filter((issue): issue is string => typeof issue === "string") : [];
  return { body: describeError(error, { action: t("microvac.pluginDetail.saveAction") }).body, issues };
}

function MicrovacPluginDetail({ plugin }: { plugin: MicrovacPluginSettings }) {
  const { t } = useTranslation();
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
          <Badge variant={plugin.state === "failed" ? "destructive" : "outline"}>{stateLabel(plugin.state)}</Badge>
          {plugin.disabled ? <Badge variant="secondary">{t("microvac.plugins.status.disabled")}</Badge> : null}
          {plugin.restartRequired ? <Badge variant="secondary">{t("microvac.pluginDetail.restartNeeded")}</Badge> : null}
          <TrustBadge level={plugin.trustLevel} />
        </div>
        {plugin.description ? <p className="text-sm text-muted-foreground">{plugin.description}</p> : null}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("microvac.pluginDetail.settings")}</CardTitle>
          <CardDescription>{t("microvac.pluginDetail.settingsHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {clientFailure ? (
            <p role="alert" className="text-sm text-destructive">
              {t("microvac.pluginDetail.clientFailure", { error: clientFailure })}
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
                ? t("microvac.pluginDetail.noSettings")
                : t("microvac.pluginDetail.settingsLater")}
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
              {t("microvac.pluginDetail.discard")}
            </Button>
            <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? t("microvac.common.saving") : t("microvac.pluginDetail.save")}
            </Button>
          </CardFooter>
        ) : null}
      </Card>
      <PluginLifecycleCard plugin={plugin} />
      <details className="rounded-md border border-border px-4 py-3 text-sm" data-testid="plugin-technical-details">
        <summary className="cursor-pointer font-medium">{t("microvac.pluginDetail.technical")}</summary>
        <dl className="mt-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
          <dt className="text-muted-foreground">{t("microvac.install.package")}</dt>
          <dd className="font-mono break-all">{plugin.name}</dd>
          <dt className="text-muted-foreground">{t("microvac.pluginDetail.entryId")}</dt>
          <dd className="font-mono break-all">{plugin.id}</dd>
          <dt className="text-muted-foreground">{t("microvac.install.integrity")}</dt>
          <dd className="font-mono break-all">{plugin.integrity ?? (plugin.source === "npm" ? t("microvac.pluginDetail.unknown") : t("microvac.plugins.shipsWithMicrovac"))}</dd>
          <dt className="text-muted-foreground">{t("microvac.pluginDetail.lastError")}</dt>
          <dd className="font-mono break-all whitespace-pre-wrap">{plugin.lastError ?? t("microvac.install.noScripts")}</dd>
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
  const { t } = useTranslation();
  if (errors.length === 0) return null;
  return <p role="status" className="text-sm text-muted-foreground">{t("microvac.pluginsPage.notListed", { lists: errors.join("; ") })}</p>;
}

export function CordisPluginSettings() {
  const { t } = useTranslation();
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
  const hermesAdapterQuery = useQuery({
    queryKey: [...queryKeys.instance.cordisPlugins, "hermes-adapter"],
    queryFn: () => microvacHermesAdapterApi.get(),
    enabled: !selectedId,
  });
  const isolatedQuery = useQuery({ queryKey: queryKeys.plugins.all, queryFn: () => pluginsApi.list(), enabled: !selectedId });
  const adaptersQuery = useQuery({ queryKey: queryKeys.adapters.all, queryFn: () => adaptersApi.list(), enabled: !selectedId });
  const availableBundledQuery = useQuery({
    queryKey: [...queryKeys.instance.cordisPlugins, "bundled-available"],
    queryFn: () => microvacPluginsApi.listAvailableBundled(),
    enabled: !selectedId,
  });
  const queryClient = useQueryClient();
  const enableBundled = useMutation({
    mutationFn: (name: string) => microvacPluginsApi.enableBundled({ name }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.builtInPlugins }),
      ]);
    },
  });
  // One row-scoped toggle for every disableable installed kind: Microvac
  // plugins, isolated plugins and npm adapters each keep their own
  // enable/disable endpoint and state shape (installed.ts normalizes them
  // into InstalledRow.disabled / toggleId).
  const toggleDisabled = useMutation<void, unknown, InstalledRow>({
    mutationFn: async (row) => {
      if (!row.toggleId) throw new Error(`Row ${row.key} has no toggle target`);
      switch (row.kind) {
        case "microvac":
          await microvacPluginsApi.setDisabled(row.toggleId, !row.disabled);
          return;
        case "hermes-adapter":
          await microvacHermesAdapterApi.setEnabled({ enabled: Boolean(row.disabled) });
          return;
        case "isolated":
          await (row.disabled ? pluginsApi.enable(row.toggleId) : pluginsApi.disable(row.toggleId));
          return;
        case "adapter":
          await adaptersApi.setDisabled(row.toggleId, !row.disabled);
          return;
        default:
          throw new Error(`Row kind ${row.kind} is not toggleable`);
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins }),
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.adapters.all }),
      ]);
    },
  });
  // Switching the Hermes adapter off can break every agent configured for
  // hermes_local/hermes_gateway (ADR 0008): confirm, naming them, before
  // the actual call. Any other row toggles straight away.
  const [confirmDisableHermesAdapter, setConfirmDisableHermesAdapter] = useState<InstalledRow | null>(null);
  const requestToggleDisabled = (row: InstalledRow) => {
    if (row.kind === "hermes-adapter" && !row.disabled) {
      setConfirmDisableHermesAdapter(row);
      return;
    }
    toggleDisabled.mutate(row);
  };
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
        ? [{ label: t("microvac.pluginsPage.settings"), href: "/company/settings" }, { label: t("microvac.pluginsPage.title"), href: SETTINGS_PLUGINS_PATH }, { label: selected.displayName }]
        : [{ label: t("microvac.pluginsPage.settings"), href: "/company/settings" }, { label: t("microvac.pluginsPage.title") }],
    );
  }, [setBreadcrumbs, selected, t]);

  const rows = useMemo(
    () =>
      pluginsQuery.data
        ? installedRows({
            microvac: pluginsQuery.data,
            builtIns: builtInsQuery.data,
            isolated: isolatedQuery.data,
            adapters: adaptersQuery.data,
            availableBundled: availableBundledQuery.data,
            hermesAdapter: hermesAdapterQuery.data,
          })
        : [],
    [pluginsQuery.data, builtInsQuery.data, isolatedQuery.data, adaptersQuery.data, availableBundledQuery.data, hermesAdapterQuery.data],
  );
  const listErrors = [
    builtInsQuery.error ? t("microvac.pluginsPage.list.builtIn") : null,
    isolatedQuery.error ? t("microvac.pluginsPage.list.isolated") : null,
    adaptersQuery.error ? t("microvac.pluginsPage.list.adapters") : null,
  ].filter((error): error is string => error !== null);

  return (
    <div className="max-w-4xl space-y-8">
      {selectedId ? (
        <Link to={SETTINGS_PLUGINS_PATH} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {t("microvac.pluginsPage.all")}
        </Link>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Blocks className="h-5 w-5 text-muted-foreground" />
            <h1 className="text-lg font-semibold">{t("microvac.pluginsPage.title")}</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("microvac.pluginsPage.intro")}
          </p>
        </div>
      )}
      {pluginsQuery.error ? (
        <QueryErrorState
          size="page"
          error={pluginsQuery.error}
          action={t("microvac.pluginsPage.loadAction")}
          onRetry={view.retry}
          retrying={view.isFetching}
        />
      ) : !pluginsQuery.data ? (
        <p className="text-sm text-muted-foreground">{t("microvac.pluginsPage.loading")}</p>
      ) : selectedId ? (
        selected ? (
          <MicrovacPluginDetail key={selected.id} plugin={selected} />
        ) : (
          <p className="text-sm text-muted-foreground">{t("microvac.pluginsPage.notFound", { id: selectedId })}</p>
        )
      ) : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="installed">{t("microvac.pluginsPage.tab.installed")}</TabsTrigger>
            <TabsTrigger value="marketplace">{t("microvac.pluginsPage.tab.marketplace")}</TabsTrigger>
            <TabsTrigger value="changes">{t("microvac.pluginsPage.tab.changes")}</TabsTrigger>
            <TabsTrigger value="guardrails">{t("microvac.pluginsPage.tab.guardrails")}</TabsTrigger>
          </TabsList>
          <TabsContent value="installed" className="space-y-4">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("microvac.pluginsPage.empty")}</p>
            ) : (
              <InstalledPluginList
                rows={rows}
                updates={updateBadges(updatesQuery.data)}
                onEnableBundled={(name) => enableBundled.mutate(name)}
                enablingBundledName={enableBundled.isPending ? (enableBundled.variables ?? null) : null}
                onToggleDisabled={(row) => requestToggleDisabled(row)}
                togglingRowKey={toggleDisabled.isPending ? (toggleDisabled.variables?.key ?? null) : null}
              />
            )}
            {enableBundled.error ? (
              <p role="alert" className="text-sm text-destructive">
                {describeError(enableBundled.error, { action: t("microvac.lifecycle.enableAction") }).body}
              </p>
            ) : null}
            {toggleDisabled.error ? (
              <p role="alert" className="text-sm text-destructive">
                {describeError(toggleDisabled.error, { action: t("microvac.lifecycle.enableAction") }).body}
              </p>
            ) : null}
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
      <AlertDialog
        open={confirmDisableHermesAdapter !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDisableHermesAdapter(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("microvac.hermesAdapter.confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("microvac.hermesAdapter.confirmBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="max-h-48 space-y-2 overflow-y-auto text-sm">
            {hermesAdapterQuery.data && hermesAdapterQuery.data.affectedAgents.length > 0 ? (
              <>
                <p className="font-medium">
                  {t("microvac.hermesAdapter.affectedCount", { count: hermesAdapterQuery.data.affectedAgents.length })}
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  {hermesAdapterQuery.data.affectedAgents.map((agent) => (
                    <li key={agent.id}>
                      {t("microvac.hermesAdapter.affectedAgent", { name: agent.name, company: agent.companyName })}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-muted-foreground">{t("microvac.hermesAdapter.noAffected")}</p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("microvac.common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmDisableHermesAdapter) toggleDisabled.mutate(confirmDisableHermesAdapter);
                setConfirmDisableHermesAdapter(null);
              }}
            >
              {t("microvac.hermesAdapter.disable")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
