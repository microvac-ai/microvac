import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { MicrovacUpdateRun, MicrovacUpdateSettingsPatch, MicrovacUpdateStatus } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { MarkdownBody } from "@/components/MarkdownBody";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { microvacUpdatesApi } from "./api";
import { isLiveRun, useCoreUpdates } from "./useCoreUpdates";

const RUN_LABELS: Record<MicrovacUpdateRun["state"], string> = {
  draining: "Waiting for active runs to finish",
  drain_timeout: "Runs are still active",
  running: "In progress",
  succeeded: "Done",
  rolled_back: "Failed, rolled back",
  failed: "Failed",
  cancelled: "Cancelled",
};

const KIND_LABELS: Record<MicrovacUpdateRun["kind"], string> = {
  update: "Update",
  rollback: "Rollback",
  restore: "Version restore",
};

function formatDate(value: string | null): string {
  if (!value) return "never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

/**
 * Settings > Instance: version, channel, check, update with progress, drain
 * Force/Cancel, rollback, version restore, auto-update and its push notice
 * (ADR 0012). Instance admins only.
 */
export function CoreUpdatesSection() {
  const { isAdmin, query, status, store } = useCoreUpdates();
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const action = useMutation({
    mutationFn: (run: () => Promise<MicrovacUpdateStatus>) => run(),
    onSuccess: store,
  });

  if (!isAdmin) return null;
  if (query.isLoading) return <div className="text-sm text-muted-foreground">Loading updates...</div>;
  if (!status) {
    return (
      <section className="space-y-1.5">
        <h2 className="text-sm font-semibold">Updates</h2>
        <p role="alert" className="text-sm text-destructive">
          {describeError(query.error, { action: "load updates" }).body}
        </p>
      </section>
    );
  }

  const run = status.run;
  const live = isLiveRun(run);
  const busy = action.isPending || live;
  const settings = (patch: MicrovacUpdateSettingsPatch) => action.mutate(() => microvacUpdatesApi.updateSettings(patch));

  return (
    <section className="max-w-2xl space-y-5" data-testid="core-updates">
      <div className="rounded-lg border border-border p-4 space-y-3">
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold">Current version</h2>
          <p className="text-sm text-muted-foreground">
            This instance runs version <span className="font-mono">{status.currentVersion}</span>.
            {status.installMode === "managed" ? (
              <> Last checked {formatDate(status.checkedAt)}.</>
            ) : null}
          </p>
        </div>

        {status.installMode !== "managed" ? (
          <div className="space-y-1.5">
            <p className="text-sm">This instance cannot update itself from the board.</p>
            <MarkdownBody className="text-sm text-muted-foreground">{status.manualProcedure ?? ""}</MarkdownBody>
          </div>
        ) : (
          <>
            {action.error ? (
              <p role="alert" className="text-sm text-destructive">
                {describeError(action.error, { action: "change updates" }).body}
              </p>
            ) : null}

            {!live ? (
              <p className={status.updateAvailable ? "text-sm font-medium" : "text-sm text-muted-foreground"}>
                {status.updateAvailable
                  ? <>Version <span className="font-mono">{status.latestVersion}</span> is available.</>
                  : status.checkError
                    ? `The last check failed: ${status.checkError}`
                    : "This instance is up to date."}
              </p>
            ) : null}

            {run ? <RunProgress run={run} /> : null}

            <div className="flex flex-wrap items-center gap-2">
              {run?.state === "drain_timeout" ? (
                <>
                  <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(microvacUpdatesApi.cancel)}>
                    Cancel the update
                  </Button>
                  <Button disabled={action.isPending} onClick={() => action.mutate(microvacUpdatesApi.force)}>
                    Force the update
                  </Button>
                </>
              ) : run?.state === "draining" ? (
                <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(microvacUpdatesApi.cancel)}>
                  Cancel the update
                </Button>
              ) : null}
              <Button variant="outline" disabled={busy} onClick={() => action.mutate(microvacUpdatesApi.check)}>
                Check now
              </Button>
              {status.updateAvailable && !live ? (
                <Button disabled={busy} onClick={() => action.mutate(microvacUpdatesApi.apply)}>
                  Update to {status.latestVersion}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>

      {status.installMode === "managed" && status.updateAvailable && !live && (status.releaseNotes || status.releaseUrl) ? (
        <div className="rounded-lg border border-border p-4 space-y-3">
          <h2 className="text-sm font-semibold">
            Release notes for <span className="font-mono">{status.latestVersion}</span>
          </h2>
          {status.releaseNotes ? (
            <MarkdownBody className="max-h-(--sz-240px) overflow-y-auto text-sm">{status.releaseNotes}</MarkdownBody>
          ) : null}
          {status.releaseUrl ? (
            <a className="text-sm underline" href={status.releaseUrl} target="_blank" rel="noreferrer">
              Release notes on GitHub
            </a>
          ) : null}
        </div>
      ) : null}

      {status.installMode === "managed" ? (
        <>
          <div className="rounded-lg border border-border p-4 space-y-4">
            <h2 className="text-sm font-semibold">Update preferences</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-1.5 text-sm">
                <span className="font-medium">Channel</span>
                <NativeSelect
                  aria-label="Update channel"
                  value={status.channel ?? "stable"}
                  disabled={busy}
                  onChange={(event) => settings({ channel: event.target.value as "stable" | "beta" })}
                >
                  <option value="stable">Stable</option>
                  <option value="beta">Beta</option>
                </NativeSelect>
                <span className="block text-muted-foreground">Changing channel never installs an older version.</span>
              </label>
              <label className="space-y-1.5 text-sm">
                <span className="font-medium">Update window</span>
                <Input
                  type="time"
                  aria-label="Update window"
                  defaultValue={status.settings.window}
                  disabled={action.isPending}
                  onBlur={(event) => {
                    if (event.target.value && event.target.value !== status.settings.window) settings({ window: event.target.value });
                  }}
                />
                <span className="block text-muted-foreground">Instance time. Auto-update starts within the hour that follows.</span>
              </label>
            </div>

            <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-medium">Update automatically</h3>
                <p className="text-sm text-muted-foreground">
                  Installs the newest version of the channel inside the update window. Off by default.
                </p>
              </div>
              <ToggleSwitch
                checked={status.settings.autoUpdate}
                disabled={action.isPending}
                onCheckedChange={() => settings({ autoUpdate: !status.settings.autoUpdate })}
                aria-label="Toggle automatic updates"
              />
            </div>

            <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-medium">Push notification for a new version</h3>
                <p className="text-sm text-muted-foreground">
                  Sent to the instance admins' devices that have push notifications on. Off by default.
                </p>
              </div>
              <ToggleSwitch
                checked={status.settings.notifyPush}
                disabled={action.isPending}
                onCheckedChange={() => settings({ notifyPush: !status.settings.notifyPush })}
                aria-label="Toggle push notification for new versions"
              />
            </div>
          </div>

          <div className="rounded-lg border border-border p-4 space-y-2">
            <h2 className="text-sm font-semibold">Going back</h2>
            <p className="text-sm text-muted-foreground">
              Troubleshooting only: both options restore the database backup taken at that version.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy || !status.previousVersion} onClick={() => setRollbackOpen(true)}>
                {status.previousVersion ? `Roll back to ${status.previousVersion}` : "No previous version"}
              </Button>
              <Button variant="ghost" disabled={busy || status.restorableVersions.length === 0} onClick={() => setRestoreOpen(true)}>
                Restore a version...
              </Button>
            </div>
          </div>

          <RollbackDialog
            open={rollbackOpen}
            onOpenChange={setRollbackOpen}
            version={status.previousVersion}
            backupTakenAt={status.restorableVersions.find((entry) => entry.version === status.previousVersion)?.backupTakenAt ?? null}
            onConfirm={() => action.mutate(microvacUpdatesApi.rollback, { onSettled: () => setRollbackOpen(false) })}
            pending={action.isPending}
          />
          <RestoreDialog
            open={restoreOpen}
            onOpenChange={setRestoreOpen}
            status={status}
            onConfirm={(version) => action.mutate(() => microvacUpdatesApi.restore(version), { onSettled: () => setRestoreOpen(false) })}
            pending={action.isPending}
          />
        </>
      ) : null}
    </section>
  );
}

function RunProgress({ run }: { run: MicrovacUpdateRun }) {
  const title = `${KIND_LABELS[run.kind]} ${run.fromVersion ?? "?"} → ${run.targetVersion ?? "?"}`;
  return (
    <div className="max-w-2xl space-y-2" aria-live="polite">
      <p className="text-sm">
        <span className="font-medium">{title}</span>: {RUN_LABELS[run.state]}
        {run.activeRuns ? ` (${run.activeRuns} active run${run.activeRuns === 1 ? "" : "s"})` : ""}.
        {run.state === "running" ? " The board reconnects when the server has restarted." : null}
      </p>
      {run.error ? <p className="text-sm text-destructive">{run.error}</p> : null}
      {run.log.length > 0 && run.state !== "succeeded" && run.state !== "cancelled" ? (
        <pre className="max-h-(--sz-240px) overflow-auto rounded-md bg-muted p-3 font-mono text-xs">{run.log.join("\n")}</pre>
      ) : null}
    </div>
  );
}

function DataLossAcknowledgement({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} aria-label="I understand that data is lost" />
      <span>I understand that the data created since this backup is lost.</span>
    </label>
  );
}

function RollbackDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  version: string | null;
  backupTakenAt: string | null;
  onConfirm: () => void;
  pending: boolean;
}) {
  const [acknowledged, setAcknowledged] = useState(false);
  return (
    <AlertDialog open={props.open} onOpenChange={(open) => { setAcknowledged(false); props.onOpenChange(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Roll back to {props.version}?</AlertDialogTitle>
          <AlertDialogDescription>
            The server goes back to {props.version} and its database to the backup taken before the update
            {props.backupTakenAt ? ` (${formatDate(props.backupTakenAt)})` : ""}. Tasks, comments and runs created since
            then are lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <DataLossAcknowledgement checked={acknowledged} onChange={setAcknowledged} />
        <AlertDialogFooter>
          <AlertDialogCancel>Keep this version</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={!acknowledged || props.pending}
            onClick={(event) => {
              event.preventDefault();
              props.onConfirm();
            }}
          >
            Roll back
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function RestoreDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  status: MicrovacUpdateStatus;
  onConfirm: (version: string) => void;
  pending: boolean;
}) {
  const versions = props.status.restorableVersions;
  const [version, setVersion] = useState<string>("");
  const [acknowledged, setAcknowledged] = useState(false);
  const selected = versions.find((entry) => entry.version === version) ?? versions[0] ?? null;
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(open) => {
        setAcknowledged(false);
        setVersion("");
        props.onOpenChange(open);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restore a version</AlertDialogTitle>
          <AlertDialogDescription>
            For troubleshooting only. The server goes back to the chosen version and its database to the backup taken when
            that version was left. Everything created since that backup is lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <NativeSelect aria-label="Version to restore" value={selected?.version ?? ""} onChange={(event) => setVersion(event.target.value)}>
          {versions.map((entry) => (
            <option key={entry.version} value={entry.version}>
              {entry.version} (backup {formatDate(entry.backupTakenAt)})
            </option>
          ))}
        </NativeSelect>
        <DataLossAcknowledgement checked={acknowledged} onChange={setAcknowledged} />
        <AlertDialogFooter>
          <AlertDialogCancel>Keep this version</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={!acknowledged || !selected || props.pending}
            onClick={(event) => {
              event.preventDefault();
              if (selected) props.onConfirm(selected.version);
            }}
          >
            Restore {selected?.version ?? ""}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
