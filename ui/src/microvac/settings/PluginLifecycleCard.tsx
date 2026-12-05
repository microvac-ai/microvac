import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacPluginInstallPreview, MicrovacPluginSettings } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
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
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { queryKeys } from "@/lib/queryKeys";
import { useNavigate } from "@/lib/router";
import { SETTINGS_PLUGINS_PATH } from "./installed";
import { useTranslation } from "@/i18n";
import { consentGiven, TrustConsent } from "./TrustConsent";

/**
 * Lifecycle of a Microvac plugin (ADR 0011), on its detail page: stop or
 * start it without losing its config, change the version of an npm package
 * (reviewed like an install; the server goes back to the previous version if
 * the new one does not start), and remove it with its config and package.
 */
export function PluginLifecycleCard({ plugin }: { plugin: MicrovacPluginSettings }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const policy = useQuery({ queryKey: [...queryKeys.instance.cordisPlugins, "install-policy"], queryFn: () => microvacPluginsApi.installPolicy() });
  const [version, setVersion] = useState("");
  const [preview, setPreview] = useState<MicrovacPluginInstallPreview | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [consent, setConsent] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins });

  const toggle = useMutation({
    mutationFn: () => microvacPluginsApi.setDisabled(plugin.id, !plugin.disabled),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => microvacPluginsApi.remove(plugin.id),
    onSuccess: async () => {
      await refresh();
      navigate(SETTINGS_PLUGINS_PATH);
    },
  });
  const review = useMutation({
    mutationFn: () => microvacPluginsApi.previewInstall({ name: plugin.name, version: version.trim() }),
    onSuccess: setPreview,
  });
  const change = useMutation({
    mutationFn: (reviewed: MicrovacPluginInstallPreview) =>
      microvacPluginsApi.changeVersion(plugin.id, { version: reviewed.version, integrity: reviewed.integrity }),
    onSuccess: async () => {
      setPreview(null);
      setConsent(false);
      setVersion("");
      await refresh();
    },
  });

  const busy = toggle.isPending || remove.isPending || review.isPending || change.isPending;
  const canChangeVersion = plugin.source === "npm" && policy.data?.enabled === true;
  const editVersion = (next: string) => {
    setVersion(next);
    setPreview(null);
    setConsent(false);
    review.reset();
    change.reset();
  };
  const error = toggle.error
    ? describeError(toggle.error, { action: plugin.disabled ? t("microvac.lifecycle.enableAction") : t("microvac.lifecycle.disableAction") }).body
    : remove.error
      ? describeError(remove.error, { action: t("microvac.lifecycle.removeAction") }).body
      : review.error
        ? describeError(review.error, { action: t("microvac.install.readAction") }).body
        : change.error
          ? describeError(change.error, { action: t("microvac.lifecycle.changeVersionAction") }).body
          : null;

  return (
    <Card data-testid="plugin-lifecycle">
      <CardHeader>
        <CardTitle>{t("microvac.lifecycle.title")}</CardTitle>
        <CardDescription>
          {plugin.source === "npm"
            ? t("microvac.lifecycle.fromNpm")
            : t("microvac.lifecycle.shipped")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {plugin.restartRequired ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("microvac.lifecycle.restartRequired")}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 text-sm">
            <p className="font-medium">{plugin.disabled ? t("microvac.plugins.status.disabled") : t("microvac.lifecycle.enabled")}</p>
            <p className="text-muted-foreground">
              {plugin.disabled ? t("microvac.lifecycle.stoppedHint") : t("microvac.lifecycle.disableHint")}
            </p>
          </div>
          <Button type="button" variant="outline" disabled={busy} onClick={() => toggle.mutate()}>
            {toggle.isPending ? t("microvac.common.saving") : plugin.disabled ? t("microvac.lifecycle.enable") : t("microvac.lifecycle.disable")}
          </Button>
        </div>
        {canChangeVersion ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-2">
                <Label htmlFor={`plugin-${plugin.id}-version`}>{t("microvac.lifecycle.changeVersion")}</Label>
                <Input
                  id={`plugin-${plugin.id}-version`}
                  className="w-40 font-mono"
                  placeholder={plugin.version ?? "1.0.0"}
                  value={version}
                  disabled={busy}
                  onChange={(event) => editVersion(event.target.value)}
                />
              </div>
              {preview ? (
                <>
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => editVersion(version)}>
                    {t("microvac.common.cancel")}
                  </Button>
                  <Button type="button" disabled={busy || !consentGiven(preview.trustLevel, consent)} onClick={() => change.mutate(preview)}>
                    {change.isPending ? t("microvac.install.installing") : t("microvac.lifecycle.approveVersion", { version: preview.version })}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !version.trim() || version.trim() === plugin.version}
                  onClick={() => review.mutate()}
                >
                  {review.isPending ? t("microvac.install.readingShort") : t("microvac.lifecycle.reviewVersion")}
                </Button>
              )}
            </div>
            {preview ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="plugin-version-preview">
                <dt className="text-muted-foreground">{t("microvac.install.package")}</dt>
                <dd className="font-mono">{preview.name}@{preview.version}</dd>
                <dt className="text-muted-foreground">{t("microvac.install.integrity")}</dt>
                <dd className="break-all font-mono text-xs">{preview.integrity}</dd>
                <dt className="text-muted-foreground">{t("microvac.install.scripts")}</dt>
                <dd className="font-mono">
                  {preview.installScripts.length === 0 ? t("microvac.install.noScripts") : preview.installScripts.join(", ")}
                  {preview.installScriptsBlocked ? <span className="font-sans text-muted-foreground"> {t("microvac.install.skipped")}</span> : null}
                </dd>
              </dl>
            ) : null}
            {preview ? <TrustConsent level={preview.trustLevel} kind="microvac" consent={consent} onConsentChange={setConsent} /> : null}
            <p className="text-xs text-muted-foreground">
              {t("microvac.lifecycle.versionCheck")}
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
          <p className="text-sm text-muted-foreground">
            {plugin.source === "npm" ? t("microvac.lifecycle.removeHintNpm") : t("microvac.lifecycle.removeHint")}
          </p>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => setConfirmRemove(true)}>
            {remove.isPending ? t("microvac.lifecycle.removing") : t("microvac.common.remove")}
          </Button>
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("microvac.lifecycle.confirmTitle", { name: plugin.displayName })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("microvac.lifecycle.confirmBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("microvac.common.cancel")}</AlertDialogCancel>
            <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => remove.mutate()}>
              {t("microvac.lifecycle.removePlugin")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
