import { useEffect } from "react";
import { AlertTriangle, FlaskConical } from "lucide-react";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { useExperimentalSettings } from "@/hooks/useExperimentalSettings";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { SettingToggleCard as ExperimentalToggleCard } from "@/components/SettingToggleCard";
import { t as T } from "@/i18n";

// PAP-11233: keep Conference Room code intact, but hide the user-facing opt-in for now.
const SHOW_CONFERENCE_ROOM_EXPERIMENTAL_SETTING = false;

export function InstanceExperimentalSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const { query: experimentalQuery, toggleMutation, actionError } = useExperimentalSettings();

  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.InstanceExperimentalSettings.settings"), href: "/company/settings" },
      { label: T("pages.InstanceExperimentalSettings.experimental") },
    ]);
  }, [setBreadcrumbs]);

  const experimentalView = useQueryView(experimentalQuery);

  if (experimentalQuery.isLoading || experimentalView.kind === "reconnecting") {
    return (
      <div className="max-w-6xl space-y-6">
        <div className="text-sm text-muted-foreground">{T("pages.InstanceExperimentalSettings.loadingExperimentalSettings")}</div>
      </div>
    );
  }

  if (experimentalView.kind === "error") {
    return (
<div className="max-w-6xl space-y-6">      <QueryErrorState
        size="page"
        error={experimentalQuery.error}
        action={T("pages.InstanceExperimentalSettings.loadExperimentalSettings")}
        onRetry={experimentalView.retry}
        retrying={experimentalView.isFetching}
      />
</div>
    );
  }

  // Present only on cloud-managed instances: keys the managed overlay controls
  // render locked with the "Managed by Paperclip Cloud" badge. Self-hosted
  // responses carry no `managedKeys`, so every card stays editable.
  const managedKeys = experimentalQuery.data?.managedKeys ?? {};
  const enableChatConnectors = experimentalQuery.data?.enableChatConnectors === true;
  const enableConferenceRoomChat = experimentalQuery.data?.enableConferenceRoomChat === true;
  const enableIssuePlanDecompositions =
    experimentalQuery.data?.enableIssuePlanDecompositions === true;
  const enableExternalObjects = experimentalQuery.data?.enableExternalObjects === true;
  const enableBuiltInAgents = experimentalQuery.data?.enableBuiltInAgents === true;
  const enableBetaSkills = experimentalQuery.data?.enableBetaSkills === true;
  const enableSummaries = experimentalQuery.data?.enableSummaries === true;
  const enableStatusCards = experimentalQuery.data?.enableStatusCards === true;
  const summariesManaged = managedKeys.enableSummaries?.managed === true;
  const statusCardsManaged = managedKeys.enableStatusCards?.managed === true;
  const summariesRequiredByManagedStatusCards = statusCardsManaged && enableStatusCards;
  const enableDecisions = experimentalQuery.data?.enableDecisions === true;
  const enableResponsibilities = experimentalQuery.data?.enableResponsibilities === true;
  const enableCases = experimentalQuery.data?.enableCases === true;
  const enableFirstTaskPlanProposal =
    experimentalQuery.data?.enableFirstTaskPlanProposal === true;
  const enableCloudTrialInference =
    experimentalQuery.data?.enableCloudTrialInference === true;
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
    </div>
  );
}
