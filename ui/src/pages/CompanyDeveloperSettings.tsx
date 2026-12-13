import { useEffect } from "react";
import { AlertTriangle, Code2, Play } from "lucide-react";
import type { InstanceExperimentalSettings } from "@paperclipai/shared";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { useExperimentalSettings } from "@/hooks/useExperimentalSettings";
import { getWorktreeInstanceId, isWorktreeRuntime } from "../lib/worktree-branding";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { Card } from "@/components/ui/card";
import { ManagedByCloudBadge, SettingToggleCard as ExperimentalToggleCard } from "@/components/SettingToggleCard";
import { t as T } from "@/i18n";

type WorktreeRunExecutionDisplayState =
  | { kind: "off" }
  | { kind: "armed"; activatedAt: string }
  | { kind: "fail_closed"; reason: "missing_cutoff" | "missing_instance_id" | "instance_mismatch" };

/**
 * Mirror of the server's `resolveWorktreeRunExecutionActivation` fail-closed
 * ladder (server/src/services/instance-settings.ts) so the card never claims a
 * copied/legacy row is arming execution. The derived fields are display-only —
 * the PATCH the toggle sends still writes just the boolean.
 */
function resolveWorktreeRunExecutionDisplayState(
  settings:
    | Pick<
        InstanceExperimentalSettings,
        | "enableWorktreeRunExecution"
        | "worktreeRunExecutionActivatedAt"
        | "worktreeRunExecutionActivationInstanceId"
      >
    | undefined,
  currentInstanceId: string | null,
): WorktreeRunExecutionDisplayState {
  if (settings?.enableWorktreeRunExecution !== true) return { kind: "off" };
  if (!settings.worktreeRunExecutionActivatedAt) return { kind: "fail_closed", reason: "missing_cutoff" };
  if (!currentInstanceId) return { kind: "fail_closed", reason: "missing_instance_id" };
  if (settings.worktreeRunExecutionActivationInstanceId !== currentInstanceId) {
    return { kind: "fail_closed", reason: "instance_mismatch" };
  }
  return { kind: "armed", activatedAt: settings.worktreeRunExecutionActivatedAt };
}

function formatActivationTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * Settings > Developer (MON-1632.6): enablePaperclipDeveloperMode,
 * enableServerInfoDebugView, enableSmokeLab, autoRestartDevServerWhenIdle and
 * the worktree run execution section, moved off Settings > Experimental per
 * the taxonomy in settingsTaxonomy.ts (MON-1632.1). Same
 * `/instance/settings/experimental` API and storage; only the rendering page
 * moves.
 */
export function CompanyDeveloperSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const { query: experimentalQuery, toggleMutation, actionError } = useExperimentalSettings();

  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.CompanyDeveloperSettings.settings"), href: "/company/settings" },
      { label: T("pages.CompanyDeveloperSettings.developer") },
    ]);
  }, [setBreadcrumbs]);

  const inWorktree = isWorktreeRuntime();
  const managedKeys = experimentalQuery.data?.managedKeys ?? {};
  const enableWorktreeRunExecution = experimentalQuery.data?.enableWorktreeRunExecution === true;
  const worktreeRunExecutionManaged = managedKeys.enableWorktreeRunExecution?.managed === true;
  const worktreeRunExecutionState = resolveWorktreeRunExecutionDisplayState(
    experimentalQuery.data,
    getWorktreeInstanceId(),
  );
  const enableServerInfoDebugView = experimentalQuery.data?.enableServerInfoDebugView === true;
  const enablePaperclipDeveloperMode = experimentalQuery.data?.enablePaperclipDeveloperMode === true;
  const enableSmokeLab = experimentalQuery.data?.enableSmokeLab === true;
  const autoRestartDevServerWhenIdle = experimentalQuery.data?.autoRestartDevServerWhenIdle === true;
  const showWorktreeRunExecution = inWorktree;

  return (
    <div className="max-w-6xl space-y-6">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Code2 className="h-5 w-5 text-muted-foreground" />
          <h1 className="text-lg font-semibold">{T("pages.CompanyDeveloperSettings.developer")}</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          {T("pages.InstanceExperimentalSettings.internalToolsForDeveloping", { product: "Paperclip" })}
        </p>
      </div>

      {actionError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {actionError}
        </div>
      )}

      <section className="space-y-3" aria-labelledby="developer-mode-heading">
        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.autoRestartDevServer")}
          description={T("pages.InstanceExperimentalSettings.inPnpmDevOnce")}
          checked={autoRestartDevServerWhenIdle}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ autoRestartDevServerWhenIdle: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="autoRestartDevServerWhenIdle"
          managed={managedKeys.autoRestartDevServerWhenIdle}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleGuardedDevServer")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.productDeveloperMode", { product: "Paperclip" })}
          description={T("pages.InstanceExperimentalSettings.showInternalProductMaintainer", { product: "Paperclip" })}
          checked={enablePaperclipDeveloperMode}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enablePaperclipDeveloperMode: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enablePaperclipDeveloperMode"
          managed={managedKeys.enablePaperclipDeveloperMode}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleProductDeveloperMode", { product: "Paperclip" })}
        />

        {showWorktreeRunExecution ? (
          <Card className="block bg-transparent p-5">
            <div className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{T("pages.InstanceExperimentalSettings.runTasksInThis")}</h3>
                    {worktreeRunExecutionManaged ? <ManagedByCloudBadge /> : null}
                  </div>
                  <p className="max-w-2xl text-sm text-muted-foreground">
                    {T("pages.InstanceExperimentalSettings.thisIsAnIsolated")}
                  </p>
                </div>
                <ToggleSwitch
                  checked={enableWorktreeRunExecution}
                  onCheckedChange={(checked) => {
                    if (worktreeRunExecutionManaged) return;
                    toggleMutation.mutate({ enableWorktreeRunExecution: checked });
                  }}
                  disabled={toggleMutation.isPending || worktreeRunExecutionManaged}
                  aria-label={T("pages.InstanceExperimentalSettings.toggleWorktreeRunExecution")}
                />
              </div>

              {worktreeRunExecutionState.kind === "armed" ? (
                <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm text-foreground">
                  <Play className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>
                    {T("pages.InstanceExperimentalSettings.runningTasksCreatedAfter")}{" "}
                    <span className="font-medium">
                      {formatActivationTimestamp(worktreeRunExecutionState.activatedAt)}
                    </span>
                    .
                  </span>
                </div>
              ) : null}

              {worktreeRunExecutionState.kind === "fail_closed" ? (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div className="space-y-0.5">
                    <p className="font-medium text-foreground">{T("pages.InstanceExperimentalSettings.executionIsSuppressedEffectively")}</p>
                    <p className="text-muted-foreground">
                      {worktreeRunExecutionState.reason === "instance_mismatch"
                        ? T("pages.InstanceExperimentalSettings.thisSettingWasArmed")
                        : T("pages.InstanceExperimentalSettings.thisSettingIsMissing")}{" "}
                      {T("pages.InstanceExperimentalSettings.toggleItOffAnd")}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          </Card>
        ) : null}

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.serverInfoDebugView")}
          description={T("pages.InstanceExperimentalSettings.showAServerSection")}
          checked={enableServerInfoDebugView}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enableServerInfoDebugView: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enableServerInfoDebugView"
          managed={managedKeys.enableServerInfoDebugView}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleServerInfoDebug")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.smokeLab")}
          description={T("pages.InstanceExperimentalSettings.addASmokeLab")}
          checked={enableSmokeLab}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableSmokeLab: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableSmokeLab"
          managed={managedKeys.enableSmokeLab}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleSmokeLabExperimental")}
        />
      </section>
    </div>
  );
}
