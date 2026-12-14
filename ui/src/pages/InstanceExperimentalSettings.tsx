import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useNavigate } from "@/lib/router";
import { AlertTriangle, FlaskConical } from "lucide-react";
import type { InstanceFeatureKey } from "@paperclipai/shared";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { useExperimentalSettings } from "@/hooks/useExperimentalSettings";
import { useBreadcrumbs } from "../context/BreadcrumbContext";
import { SettingToggleCard as ExperimentalToggleCard } from "@/components/SettingToggleCard";
import { getSettingDestinationRoute } from "./settings/settingsTaxonomy";
import { t as T } from "@/i18n";

const ANCHOR_PREFIX = "experimental-";

/**
 * A bookmarked `#experimental-<key>` anchor for a key MON-1632.4/.5/.6 moved
 * off this page (Connexions, Fonctionnalités, Développeur) still lands here
 * with no matching card. Redirect it to wherever
 * `ui/src/pages/settings/settingsTaxonomy.ts` now places that key, keeping
 * the same anchor so the destination page scrolls to the right card. A key
 * still owned by this page (or an unrecognized hash) renders normally.
 */
function useRedirectMovedSettingAnchor() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const hash = location.hash.replace(/^#/, "");
    if (!hash.startsWith(ANCHOR_PREFIX)) return;
    const key = hash.slice(ANCHOR_PREFIX.length) as InstanceFeatureKey;
    const route = getSettingDestinationRoute(key);
    if (!route) return;
    navigate(`${route}#${hash}`, { replace: true });
  }, [location.hash, navigate]);
}

export function InstanceExperimentalSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const { query: experimentalQuery, toggleMutation, actionError } = useExperimentalSettings();

  useRedirectMovedSettingAnchor();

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
  const enableCloudTrialInference = experimentalQuery.data?.enableCloudTrialInference === true;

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
      </section>
    </div>
  );
}
