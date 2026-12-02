import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Blocks } from "lucide-react";
import { MICROVAC_PLUGIN_SETTINGS_SLOT, type MicrovacPluginSettings } from "@paperclipai/shared";
import { ApiError } from "@/api/client";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { queryKeys } from "@/lib/queryKeys";
import { clientPluginFailures, subscribeClientPluginFailures } from "../kernel/failures";
import { MicrovacSlotHost } from "../kernel/paperclip-slots";
import { PluginConfigForm } from "./PluginConfigForm";
import { PluginInstallCard } from "./PluginInstallCard";

/**
 * Settings screen of the Cordis plugins listed in `microvac.yml`: a form per
 * plugin, generated from its config schema, saved back to the file (the
 * kernel applies it without a restart), and a slot where the plugin's client
 * plugin adds a panel of its own.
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

function PluginSettingsCard({ plugin }: { plugin: MicrovacPluginSettings }) {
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
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="font-mono">{plugin.name}</span>
          <Badge variant={plugin.state === "failed" ? "destructive" : "outline"}>{STATE_LABELS[plugin.state]}</Badge>
          {plugin.disabled ? <Badge variant="secondary">Disabled</Badge> : null}
        </CardTitle>
        <CardDescription>
          Entry <span className="font-mono">{plugin.id}</span> in microvac.yml
        </CardDescription>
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
  );
}

export function CordisPluginSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  useEffect(() => {
    setBreadcrumbs([{ label: "Settings", href: "/company/settings" }, { label: "Cordis plugins" }]);
  }, [setBreadcrumbs]);

  const pluginsQuery = useQuery({
    queryKey: queryKeys.instance.cordisPlugins,
    queryFn: () => microvacPluginsApi.list(),
  });
  const view = useQueryView(pluginsQuery);

  return (
    <div className="max-w-4xl space-y-8">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Blocks className="h-5 w-5 text-muted-foreground" />
          <h1 className="text-lg font-semibold">Cordis plugins</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Configure the plugins listed in microvac.yml. Saved changes apply without a restart.
        </p>
      </div>
      <PluginInstallCard />
      {pluginsQuery.error ? (
        <QueryErrorState
          size="page"
          error={pluginsQuery.error}
          action="load the Cordis plugins"
          onRetry={view.retry}
          retrying={view.isFetching}
        />
      ) : pluginsQuery.data ? (
        pluginsQuery.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No plugin is listed in microvac.yml. Install one above or add an entry to the file.</p>
        ) : (
          <div className="space-y-6">
            {pluginsQuery.data.map((plugin) => <PluginSettingsCard key={plugin.id} plugin={plugin} />)}
          </div>
        )
      ) : (
        <p className="text-sm text-muted-foreground">Loading plugins…</p>
      )}
    </div>
  );
}
