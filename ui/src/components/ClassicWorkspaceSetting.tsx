import { useCompany } from "@/context/CompanyContext";
import { useCoordinatorWorkspaceEnabled } from "@/hooks/useCoordinatorWorkspaceEnabled";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { t as T } from "@/i18n";

export function ClassicWorkspaceSetting() {
  const { selectedCompany } = useCompany();
  const workspace = useCoordinatorWorkspaceEnabled();
  const error = workspace.error instanceof Error ? workspace.error.message : null;
  return (
    <Card className="block bg-transparent p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <h3 id="classic-workspace-title" className="text-sm font-medium">{T("components.ClassicWorkspaceSetting.classicWorkspace")}</h3>
          <p id="classic-workspace-description" className="text-sm text-muted-foreground">
            {T("components.ClassicWorkspaceSetting.useThePreviousWorkspace")}
          </p>
          <p className="text-xs text-muted-foreground">
            {T("components.ClassicWorkspaceSetting.offByDefaultTurn")}
          </p>
          {workspace.userId === "local-board" && (
            <p className="text-xs text-muted-foreground">{T("components.ClassicWorkspaceSetting.thisLocalInstanceUses")}</p>
          )}
        </div>
        <ToggleSwitch
          checked={workspace.loaded && !workspace.enabled}
          disabled={!workspace.loaded || workspace.isSaving || !workspace.userId || !selectedCompany || !!workspace.error}
          aria-label={T("components.ClassicWorkspaceSetting.enableClassicWorkspace")}
          aria-describedby="classic-workspace-description"
          onCheckedChange={(classicEnabled) => {
            if (!selectedCompany) return;
            void workspace.setEnabled(selectedCompany.id, !classicEnabled).catch(() => {});
          }}
        />
      </div>
      {workspace.isSaving && <p role="status" className="mt-3 text-sm text-muted-foreground">{T("components.ClassicWorkspaceSetting.savingYourWorkspace")}</p>}
      {!workspace.loaded && <p role="status" className="mt-3 text-sm text-muted-foreground">{T("components.ClassicWorkspaceSetting.loadingYourPreference")}</p>}
      {error && (
        <div role="alert" className="mt-3 flex items-center gap-2 text-sm text-destructive">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => { void workspace.retry(); }}>{T("components.ClassicWorkspaceSetting.retry")}</Button>
        </div>
      )}
    </Card>
  );
}
