import { useEffect } from "react";
import { Sparkles } from "lucide-react";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { useExperimentalSettings } from "@/hooks/useExperimentalSettings";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { SettingToggleCard } from "@/components/SettingToggleCard";
import { CompanyPluginsSection } from "@/microvac/settings/CompanyPlugins";
import { t as T } from "@/i18n";

// PAP-11233: keep Conference Room code intact, but hide the user-facing opt-in for now.
const SHOW_CONFERENCE_ROOM_EXPERIMENTAL_SETTING = false;

/**
 * Settings > Features: opt-in product features that are no longer
 * considered experimental (MON-1632.5). Same `/instance/settings/experimental`
 * API and storage as before; only the rendering page moves, per the taxonomy
 * in `ui/src/pages/settings/settingsTaxonomy.ts` (MON-1632.1).
 */
export function CompanyFeaturesSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const { query: experimentalQuery, toggleMutation, actionError } = useExperimentalSettings();

  useEffect(() => {
    setBreadcrumbs([
      { label: T("pages.CompanyFeaturesSettings.settings"), href: "/company/settings" },
      { label: T("pages.CompanyFeaturesSettings.features") },
    ]);
  }, [setBreadcrumbs]);

  const experimentalView = useQueryView(experimentalQuery);

  if (experimentalQuery.isLoading || experimentalView.kind === "reconnecting") {
    return (
      <div className="max-w-6xl space-y-6">
        <div className="text-sm text-muted-foreground">{T("pages.CompanyFeaturesSettings.loadingFeatureSettings")}</div>
      </div>
    );
  }

  if (experimentalView.kind === "error") {
    return (
      <div className="max-w-6xl space-y-6">
        <QueryErrorState
          size="page"
          error={experimentalQuery.error}
          action={T("pages.CompanyFeaturesSettings.loadFeatureSettings")}
          onRetry={experimentalView.retry}
          retrying={experimentalView.isFetching}
        />
      </div>
    );
  }

  const managedKeys = experimentalQuery.data?.managedKeys ?? {};
  const enableDecisions = experimentalQuery.data?.enableDecisions === true;
  const enableCases = experimentalQuery.data?.enableCases === true;
  const enableSummaries = experimentalQuery.data?.enableSummaries === true;
  const enableStatusCards = experimentalQuery.data?.enableStatusCards === true;
  const statusCardsManaged = managedKeys.enableStatusCards?.managed === true;
  const summariesRequiredByManagedStatusCards = statusCardsManaged && enableStatusCards;
  const enableResponsibilities = experimentalQuery.data?.enableResponsibilities === true;
  const enableConferenceRoomChat = experimentalQuery.data?.enableConferenceRoomChat === true;
  const enableBuiltInAgents = experimentalQuery.data?.enableBuiltInAgents === true;
  const enableBetaSkills = experimentalQuery.data?.enableBetaSkills === true;
  const enableIssuePlanDecompositions = experimentalQuery.data?.enableIssuePlanDecompositions === true;
  const enableFirstTaskPlanProposal = experimentalQuery.data?.enableFirstTaskPlanProposal === true;

  return (
    <div className="max-w-6xl space-y-6">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-muted-foreground" />
          <h1 className="text-lg font-semibold">{T("pages.CompanyFeaturesSettings.features")}</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          {T("pages.InstanceExperimentalSettings.optionalProductFeaturesThat")}
        </p>
      </div>

      {actionError && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {actionError}
        </div>
      )}

      <section className="space-y-3" aria-labelledby="company-features-heading">
        <SettingToggleCard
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

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.betaSkills")}
          description={T("pages.InstanceExperimentalSettings.allowAgentsToPin", { product: "Paperclip" })}
          checked={enableBetaSkills}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableBetaSkills: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableBetaSkills"
          managed={managedKeys.enableBetaSkills}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleBetaSkillsExperimental")}
        />

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.builtInAgents")}
          description={T("pages.InstanceExperimentalSettings.showProductManagedBuilt", { product: "Paperclip" })}
          checked={enableBuiltInAgents}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableBuiltInAgents: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableBuiltInAgents"
          managed={managedKeys.enableBuiltInAgents}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleBuiltInAgents")}
        />

        <SettingToggleCard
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

        {SHOW_CONFERENCE_ROOM_EXPERIMENTAL_SETTING ? (
          <SettingToggleCard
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

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.decisions")}
          description={T("pages.InstanceExperimentalSettings.showTheDecisionsItem")}
          checked={enableDecisions}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableDecisions: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableDecisions"
          managed={managedKeys.enableDecisions}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleDecisionsExperimentalSetting")}
        />

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.experimentalFastResponses")}
          description={T("pages.InstanceExperimentalSettings.allowShortAcknowledgementsWhile")}
          checked={experimentalQuery.data?.enableFastResponses ?? false}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableFastResponses: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableFastResponses"
          managed={managedKeys.enableFastResponses}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleFastResponsesExperimental")}
        />

        <SettingToggleCard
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

        <SettingToggleCard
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

        <SettingToggleCard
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

      <CompanyPluginsSection />
    </div>
  );
}
