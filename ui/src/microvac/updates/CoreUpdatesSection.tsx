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
import { t, useTranslation } from "@/i18n";
import { microvacUpdatesApi } from "./api";
import { isLiveRun, useCoreUpdates } from "./useCoreUpdates";

function runLabel(state: MicrovacUpdateRun["state"]): string {
  switch (state) {
    case "draining": return t("microvac.updates.run.draining");
    case "drain_timeout": return t("microvac.updates.run.drainTimeout");
    case "running": return t("microvac.updates.run.running");
    case "succeeded": return t("microvac.updates.run.succeeded");
    case "rolled_back": return t("microvac.updates.run.rolledBack");
    case "failed": return t("microvac.updates.run.failed");
    case "cancelled": return t("microvac.updates.run.cancelled");
    default: return state;
  }
}

function runKindLabel(kind: MicrovacUpdateRun["kind"]): string {
  switch (kind) {
    case "update": return t("microvac.updates.kind.update");
    case "rollback": return t("microvac.updates.kind.rollback");
    case "restore": return t("microvac.updates.kind.restore");
    default: return kind;
  }
}

function formatDate(value: string | null): string {
  if (!value) return t("microvac.updates.never");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

/**
 * Settings > Instance: version, channel, check, update with progress, drain
 * Force/Cancel, rollback, version restore, auto-update and its push notice
 * (ADR 0012). Instance admins only.
 */
export function CoreUpdatesSection() {
  const { t } = useTranslation();
  const { isAdmin, query, status, store } = useCoreUpdates();
  const [rollbackOpen, setRollbackOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const action = useMutation({
    mutationFn: (run: () => Promise<MicrovacUpdateStatus>) => run(),
    onSuccess: store,
  });

  if (!isAdmin) return null;
  if (query.isLoading) return <div className="text-sm text-muted-foreground">{t("microvac.updates.loading")}</div>;
  if (!status) {
    return (
      <section className="space-y-1.5">
        <h2 className="text-sm font-semibold">{t("microvac.updates.title")}</h2>
        <p role="alert" className="text-sm text-destructive">
          {describeError(query.error, { action: t("microvac.updates.loadAction") }).body}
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
          <h2 className="text-sm font-semibold">{t("microvac.updates.current")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("microvac.updates.runsVersion", { version: status.currentVersion })}
            {status.installMode === "managed" ? (
              <> {t("microvac.updates.lastChecked", { date: formatDate(status.checkedAt) })}</>
            ) : null}
          </p>
        </div>

        {status.installMode !== "managed" ? (
          <div className="space-y-1.5">
            <p className="text-sm">{t("microvac.updates.manual")}</p>
            <MarkdownBody className="text-sm text-muted-foreground">{status.manualProcedure ?? ""}</MarkdownBody>
          </div>
        ) : (
          <>
            {action.error ? (
              <p role="alert" className="text-sm text-destructive">
                {describeError(action.error, { action: t("microvac.updates.changeAction") }).body}
              </p>
            ) : null}

            {!live ? (
              <p className={status.updateAvailable ? "text-sm font-medium" : "text-sm text-muted-foreground"}>
                {status.updateAvailable
                  ? t("microvac.updates.banner.available", { version: status.latestVersion })
                  : status.checkError
                    ? t("microvac.updates.checkFailed", { error: status.checkError })
                    : t("microvac.updates.upToDate")}
              </p>
            ) : null}

            {run ? <RunProgress run={run} /> : null}

            <div className="flex flex-wrap items-center gap-2">
              {run?.state === "drain_timeout" ? (
                <>
                  <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(microvacUpdatesApi.cancel)}>
                    {t("microvac.updates.cancel")}
                  </Button>
                  <Button disabled={action.isPending} onClick={() => action.mutate(microvacUpdatesApi.force)}>
                    {t("microvac.updates.force")}
                  </Button>
                </>
              ) : run?.state === "draining" ? (
                <Button variant="outline" disabled={action.isPending} onClick={() => action.mutate(microvacUpdatesApi.cancel)}>
                  {t("microvac.updates.cancel")}
                </Button>
              ) : null}
              <Button variant="outline" disabled={busy} onClick={() => action.mutate(microvacUpdatesApi.check)}>
                {t("microvac.updates.checkNow")}
              </Button>
              {status.updateAvailable && !live ? (
                <Button disabled={busy} onClick={() => action.mutate(microvacUpdatesApi.apply)}>
                  {t("microvac.updates.updateTo", { version: status.latestVersion })}
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>

      {status.installMode === "managed" && status.updateAvailable && !live && (status.releaseNotes || status.releaseUrl) ? (
        <div className="rounded-lg border border-border p-4 space-y-3">
          <h2 className="text-sm font-semibold">
            {t("microvac.updates.releaseNotesFor", { version: status.latestVersion })}
          </h2>
          {status.releaseNotes ? (
            <MarkdownBody className="max-h-(--sz-240px) overflow-y-auto text-sm">{status.releaseNotes}</MarkdownBody>
          ) : null}
          {status.releaseUrl ? (
            <a className="text-sm underline" href={status.releaseUrl} target="_blank" rel="noreferrer">
              {t("microvac.updates.releaseNotesGithub")}
            </a>
          ) : null}
        </div>
      ) : null}

      {status.installMode === "managed" ? (
        <>
          <div className="rounded-lg border border-border p-4 space-y-4">
            <h2 className="text-sm font-semibold">{t("microvac.updates.preferences")}</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-1.5 text-sm">
                <span className="font-medium">{t("microvac.updates.channel")}</span>
                <NativeSelect
                  aria-label={t("microvac.updates.channelLabel")}
                  value={status.channel ?? "stable"}
                  disabled={busy}
                  onChange={(event) => settings({ channel: event.target.value as "stable" | "beta" })}
                >
                  <option value="stable">{t("microvac.updates.stable")}</option>
                  <option value="beta">{t("microvac.updates.beta")}</option>
                </NativeSelect>
                <span className="block text-muted-foreground">{t("microvac.updates.channelHint")}</span>
              </label>
              <label className="space-y-1.5 text-sm">
                <span className="font-medium">{t("microvac.updates.window")}</span>
                <Input
                  type="time"
                  aria-label={t("microvac.updates.window")}
                  defaultValue={status.settings.window}
                  disabled={action.isPending}
                  onBlur={(event) => {
                    if (event.target.value && event.target.value !== status.settings.window) settings({ window: event.target.value });
                  }}
                />
                <span className="block text-muted-foreground">{t("microvac.updates.windowHint")}</span>
              </label>
            </div>

            <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-medium">{t("microvac.updates.auto")}</h3>
                <p className="text-sm text-muted-foreground">
                  {t("microvac.updates.autoHint")}
                </p>
              </div>
              <ToggleSwitch
                checked={status.settings.autoUpdate}
                disabled={action.isPending}
                onCheckedChange={() => settings({ autoUpdate: !status.settings.autoUpdate })}
                aria-label={t("microvac.updates.autoToggle")}
              />
            </div>

            <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-medium">{t("microvac.updates.push")}</h3>
                <p className="text-sm text-muted-foreground">
                  {t("microvac.updates.pushHint")}
                </p>
              </div>
              <ToggleSwitch
                checked={status.settings.notifyPush}
                disabled={action.isPending}
                onCheckedChange={() => settings({ notifyPush: !status.settings.notifyPush })}
                aria-label={t("microvac.updates.pushToggle")}
              />
            </div>
          </div>

          <div className="rounded-lg border border-border p-4 space-y-2">
            <h2 className="text-sm font-semibold">{t("microvac.updates.goingBack")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("microvac.updates.goingBackHint")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy || !status.previousVersion} onClick={() => setRollbackOpen(true)}>
                {status.previousVersion ? t("microvac.updates.rollbackTo", { version: status.previousVersion }) : t("microvac.updates.noPrevious")}
              </Button>
              <Button variant="ghost" disabled={busy || status.restorableVersions.length === 0} onClick={() => setRestoreOpen(true)}>
                {t("microvac.updates.restoreEllipsis")}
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
  const { t } = useTranslation();
  const title = `${runKindLabel(run.kind)} ${run.fromVersion ?? "?"} → ${run.targetVersion ?? "?"}`;
  return (
    <div className="max-w-2xl space-y-2" aria-live="polite">
      <p className="text-sm">
        <span className="font-medium">{title}</span>: {runLabel(run.state)}
        {run.trigger === "external" ? `, ${t("microvac.updates.run.external")}` : ""}
        {run.activeRuns ? ` ${t("microvac.updates.activeRuns", { count: run.activeRuns })}` : ""}.
        {run.state === "running" ? ` ${t("microvac.updates.reconnects")}` : null}
      </p>
      {run.error ? <p className="text-sm text-destructive">{run.error}</p> : null}
      {run.log.length > 0 && run.state !== "succeeded" && run.state !== "cancelled" ? (
        <pre className="max-h-(--sz-240px) overflow-auto rounded-md bg-muted p-3 font-mono text-xs">{run.log.join("\n")}</pre>
      ) : null}
    </div>
  );
}

function DataLossAcknowledgement({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <label className="flex items-start gap-2 text-sm">
      <Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} aria-label={t("microvac.updates.ackLabel")} />
      <span>{t("microvac.updates.ack")}</span>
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
  const { t } = useTranslation();
  const [acknowledged, setAcknowledged] = useState(false);
  return (
    <AlertDialog open={props.open} onOpenChange={(open) => { setAcknowledged(false); props.onOpenChange(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("microvac.updates.rollbackTitle", { version: props.version })}</AlertDialogTitle>
          <AlertDialogDescription>
            {props.backupTakenAt
              ? t("microvac.updates.rollbackBodyDated", { version: props.version, date: formatDate(props.backupTakenAt) })
              : t("microvac.updates.rollbackBody", { version: props.version })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <DataLossAcknowledgement checked={acknowledged} onChange={setAcknowledged} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t("microvac.updates.keep")}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={!acknowledged || props.pending}
            onClick={(event) => {
              event.preventDefault();
              props.onConfirm();
            }}
          >
            {t("microvac.updates.rollback")}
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
  const { t } = useTranslation();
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
          <AlertDialogTitle>{t("microvac.updates.restoreTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("microvac.updates.restoreBody")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <NativeSelect aria-label={t("microvac.updates.restoreLabel")} value={selected?.version ?? ""} onChange={(event) => setVersion(event.target.value)}>
          {versions.map((entry) => (
            <option key={entry.version} value={entry.version}>
              {t("microvac.updates.restoreOption", { version: entry.version, date: formatDate(entry.backupTakenAt) })}
            </option>
          ))}
        </NativeSelect>
        <DataLossAcknowledgement checked={acknowledged} onChange={setAcknowledged} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t("microvac.updates.keep")}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={!acknowledged || !selected || props.pending}
            onClick={(event) => {
              event.preventDefault();
              if (selected) props.onConfirm(selected.version);
            }}
          >
            {t("microvac.updates.restore", { version: selected?.version ?? "" })}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
