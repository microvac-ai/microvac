import { t as T } from "@/i18n";
import { safeWorkspaceRestorePath } from "@paperclipai/shared";

export function workspaceRestoreMarkerDetail(input: {
  result: Record<string, unknown> | null | undefined;
  savedPlan: boolean;
  hasResponse: boolean;
}): string {
  const parts = [input.savedPlan
    ? T("lib.workspaceRestoreMarker.workspaceRestoreFailedAfter")
    : T("lib.workspaceRestoreMarker.workspaceRestoreFailed")];
  parts.push(T("lib.workspaceRestoreMarker.workspaceFilesNeedRecovery"));
  if (!input.hasResponse && input.result?.finalResponseRecorded === false) {
    parts.push(T("lib.workspaceRestoreMarker.noFinalResponseWas"));
  }
  const relativePath = safeWorkspaceRestorePath(input.result?.workspaceRestorePath);
  if (relativePath) parts.push(T("lib.workspaceRestoreMarker.affectedPathRelativepath", { relativePath }));
  return parts.join(" ");
}
