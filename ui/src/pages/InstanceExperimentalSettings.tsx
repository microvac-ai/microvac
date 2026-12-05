import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FlaskConical, Lock, Play } from "lucide-react";
import type {
  InstanceExperimentalSettings,
  InstanceExperimentalSettingsWithManaged,
  InstanceFeatureKey,
  ManagedSettingMetadata,
  PatchInstanceExperimentalSettings,
} from "@paperclipai/shared";
import { experimentalSettingKey } from "@paperclipai/shared";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { useHiddenSettings } from "@/hooks/useHiddenSettings";
import { getWorktreeInstanceId, isWorktreeRuntime } from "../lib/worktree-branding";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { queryKeys } from "../lib/queryKeys";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ClassicWorkspaceSetting } from "@/components/ClassicWorkspaceSetting";
import { describeError } from "@/api/errors";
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

// PAP-11233: keep Conference Room code intact, but hide the user-facing opt-in for now.
const SHOW_CONFERENCE_ROOM_EXPERIMENTAL_SETTING = false;

function ManagedByCloudBadge() {
  return (
    <Badge variant="outline" className="text-muted-foreground">
      <Lock aria-hidden="true" />
      {T("pages.InstanceExperimentalSettings.managedByProductCloud", { product: "Paperclip" })}
    </Badge>
  );
}

function ExperimentalToggleCard({
  title,
  description,
  footnote,
  checked,
  onCheckedChange,
  disabled,
  settingKey,
  managed,
  ariaLabel,
}: {
  title: string;
  description: string;
  footnote?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled: boolean;
  /** Flag key backing this card; operator-hidden keys render nothing. */
  settingKey: InstanceFeatureKey;
  managed?: ManagedSettingMetadata;
  ariaLabel: string;
}) {
  const { hidden: hiddenSettings } = useHiddenSettings();
  const isManaged = managed?.managed === true;
  if (hiddenSettings.has(experimentalSettingKey(settingKey))) return null;
  return (
    <Card id={`experimental-${settingKey}`} className="block scroll-mt-4 bg-transparent p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{title}</h3>
            {isManaged ? <ManagedByCloudBadge /> : null}
          </div>
          <p className="max-w-2xl text-sm text-muted-foreground">{description}</p>
          {footnote ? <p className="max-w-2xl text-xs text-muted-foreground">{footnote}</p> : null}
        </div>
        <ToggleSwitch
          checked={checked}
          onCheckedChange={(next) => {
            if (isManaged) return;
            onCheckedChange(next);
          }}
          disabled={disabled || isManaged}
          aria-label={ariaLabel}
        />
      </div>
    </Card>
  );
}

export function InstanceExperimentalSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();
  const { hidden: hiddenSettings } = useHiddenSettings();
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.InstanceExperimentalSettings.settings"), href: "/company/settings" },
      { label: T("pages.InstanceExperimentalSettings.experimental") },
    ]);
  }, [setBreadcrumbs]);

  const experimentalQuery = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const experimentalView = useQueryView(experimentalQuery);

  const toggleMutation = useMutation<
    InstanceExperimentalSettingsWithManaged,
    Error,
    PatchInstanceExperimentalSettings,
    { previousSettings?: InstanceExperimentalSettingsWithManaged }
  >({
    mutationFn: async (patch: PatchInstanceExperimentalSettings) =>
      instanceSettingsApi.updateExperimental(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.instance.experimentalSettings });
      const previousSettings = queryClient.getQueryData<InstanceExperimentalSettingsWithManaged>(
        queryKeys.instance.experimentalSettings,
      );
      if (previousSettings) {
        queryClient.setQueryData<InstanceExperimentalSettingsWithManaged>(
          queryKeys.instance.experimentalSettings,
          { ...previousSettings, ...patch },
        );
      }
      return { previousSettings };
    },
    onSuccess: async (updatedSettings) => {
      setActionError(null);
      queryClient.setQueryData(queryKeys.instance.experimentalSettings, updatedSettings);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.experimentalSettings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.adapters.all }),
        queryClient.invalidateQueries({ queryKey: ["built-in-agents"] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.health }),
        queryClient.invalidateQueries({ queryKey: ["apps"] }),
      ]);
    },
    onError: (error, _patch, context) => {
      if (context?.previousSettings) {
        queryClient.setQueryData(queryKeys.instance.experimentalSettings, context.previousSettings);
      }
      setActionError(describeError(error).body);
    },
  });

  if (experimentalQuery.isLoading || experimentalView.kind === "reconnecting") {
    return (
      <div className="max-w-6xl space-y-6">
        <ClassicWorkspaceSetting key="personal-workspace" />
        <div className="text-sm text-muted-foreground">{T("pages.InstanceExperimentalSettings.loadingExperimentalSettings")}</div>
      </div>
    );
  }

  if (experimentalView.kind === "error") {
    return (
<div className="max-w-6xl space-y-6"><ClassicWorkspaceSetting key="personal-workspace" />      <QueryErrorState
        size="page"
        error={experimentalQuery.error}
        action={T("pages.InstanceExperimentalSettings.loadExperimentalSettings")}
        onRetry={experimentalView.retry}
        retrying={experimentalView.isFetching}
      />
</div>
    );
  }

  const inWorktree = isWorktreeRuntime();
  // Present only on cloud-managed instances: keys the managed overlay controls
  // render locked with the "Managed by Paperclip Cloud" badge. Self-hosted
  // responses carry no `managedKeys`, so every card stays editable.
  const managedKeys = experimentalQuery.data?.managedKeys ?? {};
  const enableWorktreeRunExecution = experimentalQuery.data?.enableWorktreeRunExecution === true;
  const worktreeRunExecutionManaged = managedKeys.enableWorktreeRunExecution?.managed === true;
  const worktreeRunExecutionState = resolveWorktreeRunExecutionDisplayState(
    experimentalQuery.data,
    getWorktreeInstanceId(),
  );
  const enableEnvironments = experimentalQuery.data?.enableEnvironments === true;
  const enableNativeRunner = experimentalQuery.data?.enableNativeRunner === true;
  const enableChatConnectors = experimentalQuery.data?.enableChatConnectors === true;
  const enableManagedSandboxOnly = experimentalQuery.data?.enableManagedSandboxOnly === true;
  const enableIsolatedWorkspaces = experimentalQuery.data?.enableIsolatedWorkspaces === true;
  const enableIsolatedWorkspacesByDefault =
    experimentalQuery.data?.enableIsolatedWorkspacesByDefault === true;
  // Streamlined left navigation is now the standard sidebar (PAP-12472); the
  // experimental opt-out was retired, so it no longer surfaces a toggle here.
  const enableStreamlinedUi = experimentalQuery.data?.enableStreamlinedUi !== false;
  const enableConferenceRoomChat = experimentalQuery.data?.enableConferenceRoomChat === true;
  const enableClassicTaskInterface = experimentalQuery.data?.enableClassicTaskInterface === true;
  const enableIssuePlanDecompositions =
    experimentalQuery.data?.enableIssuePlanDecompositions === true;
  const enableExperimentalFileViewer =
    experimentalQuery.data?.enableExperimentalFileViewer === true;
  const enableExternalObjects = experimentalQuery.data?.enableExternalObjects === true;
  const enableBuiltInAgents = experimentalQuery.data?.enableBuiltInAgents === true;
  const enableBetaSkills = experimentalQuery.data?.enableBetaSkills === true;
  const enableSummaries = experimentalQuery.data?.enableSummaries === true;
  const enableStatusCards = experimentalQuery.data?.enableStatusCards === true;
  const summariesManaged = managedKeys.enableSummaries?.managed === true;
  const statusCardsManaged = managedKeys.enableStatusCards?.managed === true;
  const statusCardsBlockedByManagedSummaries = summariesManaged && !enableSummaries;
  const summariesRequiredByManagedStatusCards = statusCardsManaged && enableStatusCards;
  const enableDecisions = experimentalQuery.data?.enableDecisions === true;
  const enableResponsibilities = experimentalQuery.data?.enableResponsibilities === true;
  const enableGoalsSidebarLink = experimentalQuery.data?.enableGoalsSidebarLink === true;
  const enableCases = experimentalQuery.data?.enableCases === true;
  const enableServerInfoDebugView = experimentalQuery.data?.enableServerInfoDebugView === true;
  const enablePaperclipDeveloperMode =
    experimentalQuery.data?.enablePaperclipDeveloperMode === true;
  const enableSimplifiedEnglishInteractions =
    experimentalQuery.data?.enableSimplifiedEnglishInteractions === true;
  const enableFirstTaskPlanProposal =
    experimentalQuery.data?.enableFirstTaskPlanProposal === true;
  const enableCloudTrialInference =
    experimentalQuery.data?.enableCloudTrialInference === true;
  const enableSmokeLab = experimentalQuery.data?.enableSmokeLab === true;
  const autoRestartDevServerWhenIdle = experimentalQuery.data?.autoRestartDevServerWhenIdle === true;
  const isVisible = (key: InstanceFeatureKey) => !hiddenSettings.has(experimentalSettingKey(key));
  const showWorktreeRunExecution = inWorktree && isVisible("enableWorktreeRunExecution");
  const showDeveloperSection = showWorktreeRunExecution || ([
    "autoRestartDevServerWhenIdle",
    "enableManagedSandboxOnly",
    "enablePaperclipDeveloperMode",
    "enableServerInfoDebugView",
    "enableSmokeLab",
    "enableIssuePlanDecompositions",
  ] satisfies InstanceFeatureKey[]).some(isVisible);
  const showLegacySection = isVisible("enableClassicTaskInterface") || isVisible("enableGoalsSidebarLink");
  return (
    <div className="max-w-6xl space-y-6">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-5 w-5 text-muted-foreground" />
          <h1 className="text-lg font-semibold">{T("pages.InstanceExperimentalSettings.experimental")}</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          {T("pages.InstanceExperimentalSettings.optIntoFeaturesThat")}
        </p>
      </div>

      <ClassicWorkspaceSetting key="personal-workspace" />

      <div
        role="alert"
        className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div className="space-y-1 text-sm">
            <p className="font-medium text-foreground">{T("pages.InstanceExperimentalSettings.experimentalFeaturesMayBreak")}</p>
            <p className="text-muted-foreground">
              {T("pages.InstanceExperimentalSettings.theseFeaturesAreOpt")}
            </p>
          </div>
        </div>
      </div>

      {actionError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {actionError}
        </div>
      )}

      <section className="space-y-3" aria-labelledby="experimental-features-heading">
        <div className="space-y-1">
          <h2 id="experimental-features-heading" className="text-sm font-semibold">
            {T("pages.InstanceExperimentalSettings.experimentalFeatures")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {T("pages.InstanceExperimentalSettings.optionalProductFeaturesThat")}
          </p>
        </div>

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.areasResponsibilitiesDashboard")}
          description={T("pages.InstanceExperimentalSettings.replaceTheClassicDashboard")}
          footnote="Turning this off brings back the classic dashboard. Your areas and responsibilities are kept."
          checked={enableResponsibilities}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableResponsibilities: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableResponsibilities"
          managed={managedKeys.enableResponsibilities}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleAreasResponsibilitiesDashboard")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.betaSkills")}
          description={T("pages.InstanceExperimentalSettings.allowAgentsToPin", { product: "Paperclip" })}
          checked={enableBetaSkills}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableBetaSkills: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableBetaSkills"
          managed={managedKeys.enableBetaSkills}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleBetaSkillsExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.builtInAgents")}
          description={T("pages.InstanceExperimentalSettings.showProductManagedBuilt", { product: "Paperclip" })}
          checked={enableBuiltInAgents}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableBuiltInAgents: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableBuiltInAgents"
          managed={managedKeys.enableBuiltInAgents}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleBuiltInAgents")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.cases")}
          description={T("pages.InstanceExperimentalSettings.durableWorkProductsBlog")}
          footnote="Turning Cases off hides the tab and blocks the case API; existing case data is kept."
          checked={enableCases}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableCases: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableCases"
          managed={managedKeys.enableCases}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleCasesExperimentalSetting")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.chatConnectors")}
          description={T("pages.InstanceExperimentalSettings.connectAgentsToSlack")}
          footnote="Turning this off hides experimental chat setup and connected-task controls. Existing chat connections keep running. AgentMail, GitHub review bots, and tool connectors are unaffected."
          checked={enableChatConnectors}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableChatConnectors: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableChatConnectors"
          managed={managedKeys.enableChatConnectors}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleChatConnectorsExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.cloudStarterInference")}
          description={T("pages.InstanceExperimentalSettings.letsNewCloudWorkspaces")}
          checked={enableCloudTrialInference}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enableCloudTrialInference: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enableCloudTrialInference"
          managed={managedKeys.enableCloudTrialInference}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleCloudStarterInference")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.combinedInboxTaskList")}
          description={T("pages.InstanceExperimentalSettings.inTheClassicWorkspace")}
          footnote="Coordinator always includes personal views in Tasks. For Classic, turning this off restores its separate Inbox. No data changes."
          checked={experimentalQuery.data?.enableCombinedInboxTasks ?? false}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableCombinedInboxTasks: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableCombinedInboxTasks"
          managed={managedKeys.enableCombinedInboxTasks}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleCombinedInboxAnd")}
        />

        {SHOW_CONFERENCE_ROOM_EXPERIMENTAL_SETTING ? (
          <ExperimentalToggleCard
            title={T("pages.InstanceExperimentalSettings.conferenceRoomChat")}
            description={T("pages.InstanceExperimentalSettings.addsAConferenceRoom")}
            checked={enableConferenceRoomChat}
            onCheckedChange={(checked) => toggleMutation.mutate({ enableConferenceRoomChat: checked })}
            disabled={toggleMutation.isPending}
            settingKey="enableConferenceRoomChat"
            managed={managedKeys.enableConferenceRoomChat}
            ariaLabel={T("pages.InstanceExperimentalSettings.toggleConferenceRoomChat")}
          />
        ) : null}

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.commandCtrlEnterTo")}
          description={T("pages.InstanceExperimentalSettings.restoreThePreviousKeyboard")}
          footnote="Off by default: Enter submits, and Shift+Enter adds a new line."
          checked={experimentalQuery.data?.enableLegacyComposerSubmit === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableLegacyComposerSubmit: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableLegacyComposerSubmit"
          managed={managedKeys.enableLegacyComposerSubmit}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleCommandCtrlEnter")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.decisions")}
          description={T("pages.InstanceExperimentalSettings.showTheDecisionsItem")}
          checked={enableDecisions}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableDecisions: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableDecisions"
          managed={managedKeys.enableDecisions}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleDecisionsExperimentalSetting")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.durableAppActionsMcp")}
          description={T("pages.InstanceExperimentalSettings.letConnectedAppsRun", { product: "Paperclip" })}
          footnote="Applies to apps that support MCP Tasks. Turning this off stops new tasks; apps then answer as before."
          checked={experimentalQuery.data?.enableMcpTasks === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableMcpTasks: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableMcpTasks"
          managed={managedKeys.enableMcpTasks}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleDurableAppActions")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.googleAntigravitySwarm")}
          description={T("pages.InstanceExperimentalSettings.startACommentOn")}
          footnote="Local computers with a Google sign-in only. Helper actions are approved automatically. Paperclip does not sandbox the helpers: their shell commands can write outside the task folder, for example in temp directories."
          checked={experimentalQuery.data?.enableAntigravitySwarm === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableAntigravitySwarm: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableAntigravitySwarm"
          managed={managedKeys.enableAntigravitySwarm}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleGoogleAntigravitySwarm")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.enableEnvironments")}
          description={T("pages.InstanceExperimentalSettings.showEnvironmentManagementIn")}
          checked={enableEnvironments}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableEnvironments: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableEnvironments"
          managed={managedKeys.enableEnvironments}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleEnvironmentsExperimentalSetting")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.enableExternalObjects")}
          description={T("pages.InstanceExperimentalSettings.detectExternalUrlsIn")}
          checked={enableExternalObjects}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableExternalObjects: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableExternalObjects"
          managed={managedKeys.enableExternalObjects}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleExternalObjectsExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.enableIsolatedWorkspaces")}
          description={T("pages.InstanceExperimentalSettings.showExecutionWorkspaceControls")}
          checked={enableIsolatedWorkspaces}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableIsolatedWorkspaces: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableIsolatedWorkspaces"
          managed={managedKeys.enableIsolatedWorkspaces}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleIsolatedWorkspacesExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.experimentalFastResponses")}
          description={T("pages.InstanceExperimentalSettings.allowShortAcknowledgementsWhile")}
          checked={experimentalQuery.data?.enableFastResponses ?? false}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableFastResponses: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableFastResponses"
          managed={managedKeys.enableFastResponses}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleFastResponsesExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.experimentalFileViewer")}
          description={T("pages.InstanceExperimentalSettings.showTaskDetailControls")}
          checked={enableExperimentalFileViewer}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableExperimentalFileViewer: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableExperimentalFileViewer"
          managed={managedKeys.enableExperimentalFileViewer}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleExperimentalFileViewer")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.firstTaskProposeWith")}
          description={T("pages.InstanceExperimentalSettings.whenTheUserS")}
          checked={enableFirstTaskPlanProposal}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enableFirstTaskPlanProposal: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enableFirstTaskPlanProposal"
          managed={managedKeys.enableFirstTaskPlanProposal}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleFirstTaskPlan")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.googleWorkspaceConnectorProduct", { product: "Paperclip" })}
          description={T("pages.InstanceExperimentalSettings.showTheBuiltIn")}
          footnote="Off by default. While off, Google apps are offered through Composio and Arcade instead, and the built-in connector cannot be set up or run."
          checked={experimentalQuery.data?.enableGoogleWorkspaceConnector === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableGoogleWorkspaceConnector: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableGoogleWorkspaceConnector"
          managed={managedKeys.enableGoogleWorkspaceConnector}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleProductGoogleWorkspace", { product: "Paperclip" })}
        />


        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.grokBot")}
          description={T("pages.InstanceExperimentalSettings.connectAnExistingGrok")}
          footnote="Requires Paperclip Runner and authenticated public HTTPS. Usage is not reported. Turning this off blocks Grok calls and new dispatch."
          checked={experimentalQuery.data?.enableGrokBot === true}
          onCheckedChange={checked => toggleMutation.mutate({ enableGrokBot: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableGrokBot" managed={managedKeys.enableGrokBot}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleGrokBotExperimental")}
        />


        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.memoryConnectors")}
          description={T("pages.InstanceExperimentalSettings.connectMem0ZepSupermemory")}
          footnote="Turning this off hides setup for these connectors. Existing connections keep running."
          checked={experimentalQuery.data?.enableMemoryConnectors === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableMemoryConnectors: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableMemoryConnectors"
          managed={managedKeys.enableMemoryConnectors}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleMemoryConnectorsExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.musePersonalAgent")}
          description={T("pages.InstanceExperimentalSettings.connectYourPersonalMeta")}
          footnote="Requires Paperclip Runner and an authenticated instance with a public HTTPS URL. Turning this off blocks new work; cleanup and stop evidence remain available. Provider usage and cost are unavailable."
          checked={experimentalQuery.data?.enableMuse === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableMuse: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableMuse"
          managed={managedKeys.enableMuse}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleMuseExperimentalSetting")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.openaiDot")}
          description={T("pages.InstanceExperimentalSettings.addOpenaiDotAs")}
          footnote="Requires an authenticated instance with a public HTTPS URL. Turning this off blocks Dot calls and new work; saved connections are kept."
          checked={experimentalQuery.data?.enableOpenAiDot === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableOpenAiDot: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableOpenAiDot"
          managed={managedKeys.enableOpenAiDot}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleOpenaiDotExperimental")}
        />


        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.productRunner", { product: "Paperclip" })}
          description={T("pages.InstanceExperimentalSettings.allowAgentsToSelect", { product: "Paperclip" })}
          checked={enableNativeRunner}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enableNativeRunner: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enableNativeRunner"
          managed={managedKeys.enableNativeRunner}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleProductRunnerExperimental", { product: "Paperclip" })}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.simplifiedEnglishInteractions")}
          description={T("pages.InstanceExperimentalSettings.instructAgentsToWrite")}
          checked={enableSimplifiedEnglishInteractions}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enableSimplifiedEnglishInteractions: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enableSimplifiedEnglishInteractions"
          managed={managedKeys.enableSimplifiedEnglishInteractions}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleSimplifiedEnglishInteractions")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.statusCards")}
          description={T("pages.InstanceExperimentalSettings.enableTheExperimentalShared")}
          footnote="Enabling Status Cards also enables Summaries."
          checked={enableStatusCards}
          onCheckedChange={(checked) =>
            toggleMutation.mutate(
              checked
                ? { enableSummaries: true, enableStatusCards: true }
                : { enableStatusCards: false },
            )
          }
          disabled={toggleMutation.isPending || statusCardsBlockedByManagedSummaries}
          settingKey="enableStatusCards"
          managed={managedKeys.enableStatusCards}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleStatusCardsExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.streamlinedUi")}
          description={T("pages.InstanceExperimentalSettings.useTheSimplifiedMain")}
          footnote="Turning this off restores the legacy shell and navigation. Task and page data are unchanged."
          checked={enableStreamlinedUi}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableStreamlinedUi: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableStreamlinedUi"
          managed={managedKeys.enableStreamlinedUi}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleStreamlinedUiExperimental")}
        />

        <ExperimentalToggleCard
          title={T("pages.InstanceExperimentalSettings.summaries")}
          description={T("pages.InstanceExperimentalSettings.showSummarizerGeneratedStatus")}
          footnote="Status Cards requires Summaries. Disabling Summaries also disables Status Cards."
          checked={enableSummaries}
          onCheckedChange={(checked) =>
            toggleMutation.mutate(
              checked || !enableStatusCards
                ? { enableSummaries: checked }
                : { enableSummaries: false, enableStatusCards: false },
            )
          }
          disabled={toggleMutation.isPending || summariesRequiredByManagedStatusCards}
          settingKey="enableSummaries"
          managed={managedKeys.enableSummaries}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleSummariesExperimentalSetting")}
        />

        {enableIsolatedWorkspaces && (
          <ExperimentalToggleCard
            title={T("pages.InstanceExperimentalSettings.useIsolatedWorkspacesBy")}
            description={T("pages.InstanceExperimentalSettings.treatAProjectThat")}
            checked={enableIsolatedWorkspacesByDefault}
            onCheckedChange={(checked) =>
              toggleMutation.mutate({ enableIsolatedWorkspacesByDefault: checked })
            }
            disabled={toggleMutation.isPending}
            settingKey="enableIsolatedWorkspacesByDefault"
            managed={managedKeys.enableIsolatedWorkspacesByDefault}
            ariaLabel={T("pages.InstanceExperimentalSettings.toggleIsolatedWorkspacesBy")}
          />
        )}
      </section>

      {showDeveloperSection ? (
        <section className="space-y-3" aria-labelledby="developer-mode-heading">
          <div className="space-y-1">
            <h2 id="developer-mode-heading" className="text-sm font-semibold">
              {T("pages.InstanceExperimentalSettings.productDeveloperMode", { product: "Paperclip" })}
            </h2>
            <p className="text-sm text-muted-foreground">
              {T("pages.InstanceExperimentalSettings.internalToolsForDeveloping", { product: "Paperclip" })}
            </p>
          </div>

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
            title={T("pages.InstanceExperimentalSettings.managedEnvironmentOnly")}
            description={T("pages.InstanceExperimentalSettings.hideTheLocalEnvironment")}
            checked={enableManagedSandboxOnly}
            onCheckedChange={(checked) =>
              toggleMutation.mutate({ enableManagedSandboxOnly: checked })
            }
            disabled={toggleMutation.isPending}
            settingKey="enableManagedSandboxOnly"
            managed={managedKeys.enableManagedSandboxOnly}
            ariaLabel={T("pages.InstanceExperimentalSettings.toggleManagedEnvironmentOnly")}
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

          <ExperimentalToggleCard
            title={T("pages.InstanceExperimentalSettings.taskPlanDecomposition")}
            description={T("pages.InstanceExperimentalSettings.showAcceptedPlanDecomposition")}
            checked={enableIssuePlanDecompositions}
            onCheckedChange={(checked) =>
              toggleMutation.mutate({ enableIssuePlanDecompositions: checked })
            }
            disabled={toggleMutation.isPending}
            settingKey="enableIssuePlanDecompositions"
            managed={managedKeys.enableIssuePlanDecompositions}
            ariaLabel={T("pages.InstanceExperimentalSettings.toggleTaskPlanDecomposition")}
          />
        </section>
      ) : null}

      {showLegacySection ? (
        <section className="space-y-3" aria-labelledby="legacy-heading">
          <div className="space-y-1">
            <h2 id="legacy-heading" className="text-sm font-semibold">
              {T("pages.InstanceExperimentalSettings.legacy")}
            </h2>
            <p className="text-sm text-muted-foreground">{T("pages.InstanceExperimentalSettings.theseFeaturesAreGoing")}</p>
          </div>

          <ExperimentalToggleCard
            title={T("pages.InstanceExperimentalSettings.classicTaskInterface")}
            description={T("pages.InstanceExperimentalSettings.restoresThePreviousTask")}
            footnote="Switching takes effect immediately. No task data is affected."
            checked={enableClassicTaskInterface}
            onCheckedChange={(checked) =>
              toggleMutation.mutate({ enableClassicTaskInterface: checked })
            }
            disabled={toggleMutation.isPending}
            settingKey="enableClassicTaskInterface"
            managed={managedKeys.enableClassicTaskInterface}
            ariaLabel={T("pages.InstanceExperimentalSettings.toggleClassicTaskInterface")}
          />

          <ExperimentalToggleCard
            title={T("pages.InstanceExperimentalSettings.goalsSidebarLink")}
            description={T("pages.InstanceExperimentalSettings.restoreTheGoalsItem")}
            checked={enableGoalsSidebarLink}
            onCheckedChange={(checked) =>
              toggleMutation.mutate({ enableGoalsSidebarLink: checked })
            }
            disabled={toggleMutation.isPending}
            settingKey="enableGoalsSidebarLink"
            managed={managedKeys.enableGoalsSidebarLink}
            ariaLabel={T("pages.InstanceExperimentalSettings.toggleGoalsSidebarLink")}
          />
        </section>
      ) : null}
    </div>
  );
}
