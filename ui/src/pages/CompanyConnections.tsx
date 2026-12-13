import { useEffect } from "react";
import { Link2 } from "lucide-react";
import { useCompany } from "../context/CompanyContext";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { DecisionModelSettingsSection } from "../components/decision-models/DecisionModelSettings";
import { FastResponseSettingsSection } from "../components/fast-responses/FastResponseSettings";
import { useFastResponsesEnabled } from "../hooks/useFastResponsesEnabled";
import { PromptInjectionPreventionSettingsSection } from "../components/prompt-injection-prevention/PromptInjectionPreventionSettings";
import { useExperimentalSettings } from "@/hooks/useExperimentalSettings";
import { SettingToggleCard } from "@/components/SettingToggleCard";
import { t as T } from "@/i18n";

/**
 * Settings > Connections > Connectors (MON-1632.4): enableChatConnectors,
 * enableMemoryConnectors, enableGoogleWorkspaceConnector, enableMcpTasks and
 * enableExternalObjects moved here from Settings > Experimental, per the
 * taxonomy in `ui/src/pages/settings/settingsTaxonomy.ts`. Same
 * `/instance/settings/experimental` API and storage; only the rendering page
 * moves.
 */
export function CompanyConnections() {
  const { selectedCompany, selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { enabled } = useFastResponsesEnabled();
  const { query: experimentalQuery, toggleMutation, actionError } = useExperimentalSettings();

  useEffect(() => {
    setBreadcrumbs([
      { label: selectedCompany?.name ?? "Company", href: "/dashboard" },
      { label: T("pages.CompanyConnections.settings"), href: "/company/settings" },
      { label: T("pages.CompanyConnections.connections") },
    ]);
  }, [setBreadcrumbs, selectedCompany?.name]);

  if (!selectedCompanyId) {
    return (
      <div className="text-sm text-muted-foreground">
        {T("pages.CompanyConnections.noOrganizationSelectedSelect")}
      </div>
    );
  }

  const managedKeys = experimentalQuery.data?.managedKeys ?? {};

  return (
    <div className="max-w-6xl space-y-8">
      <div className="flex items-center gap-2">
        <Link2 className="h-5 w-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">{T("pages.CompanyConnections.connections")}</h1>
      </div>
      <DecisionModelSettingsSection key={selectedCompanyId} companyId={selectedCompanyId} />
      <div className="max-w-2xl border-t border-border pt-8">
        <PromptInjectionPreventionSettingsSection key={`injection-${selectedCompanyId}`} companyId={selectedCompanyId} />
      </div>
      {enabled && <div className="max-w-2xl border-t border-border pt-8">
        <FastResponseSettingsSection key={`fast-${selectedCompanyId}`} companyId={selectedCompanyId} />
      </div>}

      <section className="space-y-3 border-t border-border pt-8" aria-labelledby="connections-connectors-heading">
        <div className="space-y-1">
          <h2 id="connections-connectors-heading" className="text-sm font-semibold">
            {T("pages.CompanyConnections.connectors")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {T("pages.CompanyConnections.connectorsOptionalIntegrations")}
          </p>
        </div>

        {actionError && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {actionError}
          </div>
        )}

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.chatConnectors")}
          description={T("pages.InstanceExperimentalSettings.connectAgentsToSlack")}
          footnote="Turning this off hides experimental chat setup and connected-task controls. Existing chat connections keep running. AgentMail, GitHub review bots, and tool connectors are unaffected."
          checked={experimentalQuery.data?.enableChatConnectors === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableChatConnectors: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableChatConnectors"
          managed={managedKeys.enableChatConnectors}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleChatConnectorsExperimental")}
        />

        <SettingToggleCard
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

        <SettingToggleCard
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

        <SettingToggleCard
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

        <SettingToggleCard
          title={T("pages.InstanceExperimentalSettings.enableExternalObjects")}
          description={T("pages.InstanceExperimentalSettings.detectExternalUrlsIn")}
          checked={experimentalQuery.data?.enableExternalObjects === true}
          onCheckedChange={(checked) => toggleMutation.mutate({ enableExternalObjects: checked })}
          disabled={toggleMutation.isPending}
          settingKey="enableExternalObjects"
          managed={managedKeys.enableExternalObjects}
          ariaLabel={T("pages.InstanceExperimentalSettings.toggleExternalObjectsExperimental")}
        />
      </section>
    </div>
  );
}
