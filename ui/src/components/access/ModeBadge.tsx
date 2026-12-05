import { t as T } from "@/i18n";
import type { DeploymentExposure, DeploymentMode } from "@paperclipai/shared";
import { Badge } from "@/components/ui/badge";

export function ModeBadge({
  deploymentMode,
  deploymentExposure,
}: {
  deploymentMode?: DeploymentMode;
  deploymentExposure?: DeploymentExposure;
}) {
  if (!deploymentMode) return null;

  const label =
    deploymentMode === "local_trusted"
      ? T("components.access.ModeBadge.localTrusted")
      : T("components.access.ModeBadge.authenticatedValue", { value: deploymentExposure ?? "private" });

  return <Badge variant="outline">{label}</Badge>;
}
