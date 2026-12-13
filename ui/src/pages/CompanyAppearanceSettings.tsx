import { ChangeEvent, useEffect, useState } from "react";
import { Palette } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCompany } from "../context/CompanyContext";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { assetsApi } from "../api/assets";
import { companiesApi } from "../api/companies";
import { describeError } from "@/api/errors";
import { queryKeys } from "../lib/queryKeys";
import { Button } from "@/components/ui/button";
import { CompanyPatternIcon } from "../components/CompanyPatternIcon";
import { Field } from "../components/agent-config-primitives";
import { DecisionTypeColorSettings } from "../components/DecisionTypeColorSettings";
import { DashboardActivitySummarySettings } from "../components/DashboardActivitySummarySettings";
import { ClassicWorkspaceSetting } from "@/components/ClassicWorkspaceSetting";
import { SettingToggleCard } from "@/components/SettingToggleCard";
import { useExperimentalSettings } from "@/hooks/useExperimentalSettings";
import { t as T } from "@/i18n";

/**
 * Settings > Appearance: the organization's visual identity (logo). Split out
 * of General so branding has its own place instead of sitting inside the
 * General form (MON-1158).
 */
export function CompanyAppearanceSettings() {
  const { selectedCompany, selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();
  const [logoUrl, setLogoUrl] = useState("");
  const [logoUploadError, setLogoUploadError] = useState<string | null>(null);
  const { query: experimentalQuery, toggleMutation, actionError } = useExperimentalSettings();

  const savedLogoUrl = selectedCompany?.logoUrl ?? "";
  useEffect(() => {
    setLogoUrl(savedLogoUrl);
  }, [selectedCompanyId, savedLogoUrl]);

  useEffect(() => {
    setBreadcrumbs([
      { label: selectedCompany?.name ?? "Company", href: "/dashboard" },
      { label: T("pages.CompanyAppearanceSettings.settings"), href: "/company/settings" },
      { label: T("pages.CompanyAppearanceSettings.appearance") },
    ]);
  }, [setBreadcrumbs, selectedCompany?.name]);

  const syncLogoState = (nextLogoUrl: string | null) => {
    setLogoUrl(nextLogoUrl ?? "");
    void queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
  };

  const logoUploadMutation = useMutation({
    mutationFn: (file: File) =>
      assetsApi
        .uploadCompanyLogo(selectedCompanyId!, file)
        .then((asset) => companiesApi.update(selectedCompanyId!, { logoAssetId: asset.assetId })),
    onSuccess: (company) => {
      syncLogoState(company.logoUrl);
      setLogoUploadError(null);
    }
  });

  const clearLogoMutation = useMutation({
    mutationFn: () => companiesApi.update(selectedCompanyId!, { logoAssetId: null }),
    onSuccess: (company) => {
      setLogoUploadError(null);
      syncLogoState(company.logoUrl);
    }
  });

  function handleLogoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.currentTarget.value = "";
    if (!file) return;
    setLogoUploadError(null);
    logoUploadMutation.mutate(file);
  }

  function handleClearLogo() {
    clearLogoMutation.mutate();
  }

  if (!selectedCompany) {
    return (
      <div className="text-sm text-muted-foreground">
        {T("pages.CompanyAppearanceSettings.noOrganizationSelectedSelect")}
      </div>
    );
  }

  const managedKeys = experimentalQuery.data?.managedKeys ?? {};
  const enableSummaries = experimentalQuery.data?.enableSummaries === true;
  const enableStatusCards = experimentalQuery.data?.enableStatusCards === true;
  const summariesManaged = managedKeys.enableSummaries?.managed === true;
  const statusCardsBlockedByManagedSummaries = summariesManaged && !enableSummaries;

  return (
    <div className="max-w-6xl space-y-8">
      <div className="flex items-center gap-2">
        <Palette className="h-5 w-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{T("pages.CompanyAppearanceSettings.appearance")}</h1>
      </div>

      <div className="max-w-2xl space-y-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-start gap-4">
            <div className="shrink-0">
              <CompanyPatternIcon
                companyName={selectedCompany.name}
                logoUrl={logoUrl || null}
                className="rounded-(--rad-14)"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <Field
                label={T("pages.CompanyAppearanceSettings.logo")}
                hint={T("pages.CompanyAppearanceSettings.uploadAPngJpeg")}
              >
                <div className="space-y-2">
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                    onChange={handleLogoFileChange}
                    className="w-full rounded-md border border-border bg-transparent px-2.5 py-1.5 text-sm outline-none file:mr-4 file:rounded-md file:border-0 file:bg-muted file:px-2.5 file:py-1 file:text-xs"
                  />
                  {logoUrl && (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleClearLogo}
                        disabled={clearLogoMutation.isPending}
                      >
                        {clearLogoMutation.isPending ? T("pages.CompanyAppearanceSettings.removing") : T("pages.CompanyAppearanceSettings.removeLogo")}
                      </Button>
                    </div>
                  )}
                  {(logoUploadMutation.error || logoUploadError) && (
                    <span className="text-xs text-destructive">
                      {logoUploadError ?? describeError(logoUploadMutation.error).body}
                    </span>
                  )}
                  {clearLogoMutation.error && (
                    <span className="text-xs text-destructive">
                      {describeError(clearLogoMutation.error).body}
                    </span>
                  )}
                  {logoUploadMutation.isPending && (
                    <span className="text-xs text-muted-foreground">{T("pages.CompanyAppearanceSettings.uploadingLogo")}</span>
                  )}
                </div>
              </Field>
            </div>
          </div>
        </div>
      </div>

      <section className="space-y-3" aria-labelledby="appearance-interface-heading">
        <div className="space-y-1">
          <h2 id="appearance-interface-heading" className="text-sm font-semibold">
            {T("pages.CompanyAppearanceSettings.interface")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {T("pages.CompanyAppearanceSettings.interfaceAppliesToTheWholeInstance")}
          </p>
        </div>

        {actionError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {actionError}
          </div>
        )}

        <ClassicWorkspaceSetting key="personal-workspace" />

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.streamlinedUi")}
          description={T("pages.InstanceExperimentalSettings.useTheSimplifiedMain")}
          footnote="Turning this off restores the legacy shell and navigation. Task and page data are unchanged."
          checked={experimentalQuery.data?.enableStreamlinedUi !== false}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableStreamlinedUi: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableStreamlinedUi"
          managed={managedKeys.enableStreamlinedUi}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleStreamlinedUiExperimental")}
        />

        <SettingToggleCard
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

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.classicTaskInterface")}
          description={T("pages.InstanceExperimentalSettings.restoresThePreviousTask")}
          footnote="Switching takes effect immediately. No task data is affected."
          checked={experimentalQuery.data?.enableClassicTaskInterface === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableClassicTaskInterface: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableClassicTaskInterface"
          managed={managedKeys.enableClassicTaskInterface}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleClassicTaskInterface")}
        />

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.goalsSidebarLink")}
          description={T("pages.InstanceExperimentalSettings.restoreTheGoalsItem")}
          checked={experimentalQuery.data?.enableGoalsSidebarLink === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableGoalsSidebarLink: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableGoalsSidebarLink"
          managed={managedKeys.enableGoalsSidebarLink}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleGoalsSidebarLink")}
        />

        <SettingToggleCard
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

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.experimentalFileViewer")}
          description={T("pages.InstanceExperimentalSettings.showTaskDetailControls")}
          checked={experimentalQuery.data?.enableExperimentalFileViewer === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableExperimentalFileViewer: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableExperimentalFileViewer"
          managed={managedKeys.enableExperimentalFileViewer}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleExperimentalFileViewer")}
        />

        <SettingToggleCard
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

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.simplifiedEnglishInteractions")}
          description={T("pages.InstanceExperimentalSettings.instructAgentsToWrite")}
          checked={experimentalQuery.data?.enableSimplifiedEnglishInteractions === true}
          onCheckedChange={(checked) =>
            toggleMutation.mutate({ enableSimplifiedEnglishInteractions: checked })
          }
          disabled={toggleMutation.isPending}
          settingKey="enableSimplifiedEnglishInteractions"
          managed={managedKeys.enableSimplifiedEnglishInteractions}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleSimplifiedEnglishInteractions")}
        />
      </section>

      <DecisionTypeColorSettings />
      <DashboardActivitySummarySettings />
    </div>
  );
}
