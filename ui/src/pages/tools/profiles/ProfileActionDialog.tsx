import { t as T } from "@/i18n";
import { AlertTriangle } from "lucide-react";
import type { ToolProfileListItem } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type ProfileActionDialogKind = "archive" | "delete" | "restore";

export function ProfileActionDialog({
  kind,
  profile,
  pending,
  onClose,
  onArchive,
  onRestore,
  onDelete,
}: {
  kind: ProfileActionDialogKind | null;
  profile: Pick<ToolProfileListItem, "summary"> | null;
  pending: boolean;
  onClose: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}) {
  if (!kind || !profile) return null;

  const defaultDeleteBlocked = kind === "delete" && profile.summary.isCompanyDefault;
  const copy = {
    archive: {
      title: T("pages.tools.profiles.ProfileActionDialog.archiveProfile"),
      body: T("pages.tools.profiles.ProfileActionDialog.thisProfileStopsApplying", { appliesToAgentCount: profile.summary.appliesToAgentCount, value: profile.summary.appliesToAgentCount === 1 ? "agent" : "agents" }),
      confirm: "Archive",
      action: onArchive,
    },
    restore: {
      title: T("pages.tools.profiles.ProfileActionDialog.restoreProfile"),
      body: T("pages.tools.profiles.ProfileActionDialog.thisProfileWillBe"),
      confirm: "Restore",
      action: onRestore,
    },
    delete: {
      title: T("pages.tools.profiles.ProfileActionDialog.deleteProfile"),
      body: defaultDeleteBlocked
        ? T("pages.tools.profiles.ProfileActionDialog.thisProfileIsThe")
        : T("pages.tools.profiles.ProfileActionDialog.thisPermanentlyDeletesThe", { assignmentCount: profile.summary.assignmentCount, value: profile.summary.assignmentCount === 1 ? "assignment" : "assignments" }),
      confirm: "Delete",
      action: onDelete,
    },
  }[kind];

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.body}</DialogDescription>
        </DialogHeader>
        {defaultDeleteBlocked ? (
          <div className="flex gap-3 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{T("pages.tools.profiles.ProfileActionDialog.chooseAnotherAccessProfile")}</span>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{T("pages.tools.profiles.ProfileActionDialog.cancel")}</Button>
          <Button
            variant={kind === "delete" ? "destructive" : "default"}
            disabled={pending || defaultDeleteBlocked}
            onClick={copy.action}
          >
            {copy.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
