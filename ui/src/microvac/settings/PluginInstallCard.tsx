import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacPluginInstallPreview } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { queryKeys } from "@/lib/queryKeys";
import { useTranslation } from "@/i18n";
import { consentGiven, TrustConsent } from "./TrustConsent";

/**
 * Installs a Cordis plugin from npm (ADR 0003): the admin names a package and
 * an exact version, reviews what the registry serves (integrity, install
 * scripts), then approves. The server refuses the install if the package
 * changed since the review.
 */
export function PluginInstallCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const policy = useQuery({ queryKey: [...queryKeys.instance.cordisPlugins, "install-policy"], queryFn: () => microvacPluginsApi.installPolicy() });
  const [name, setName] = useState("");
  const [version, setVersion] = useState("");
  const [preview, setPreview] = useState<MicrovacPluginInstallPreview | null>(null);
  const [consent, setConsent] = useState(false);

  const review = useMutation({
    mutationFn: () => microvacPluginsApi.previewInstall({ name: name.trim(), version: version.trim() }),
    onSuccess: setPreview,
  });
  const install = useMutation({
    mutationFn: (reviewed: MicrovacPluginInstallPreview) =>
      microvacPluginsApi.install({ name: reviewed.name, version: reviewed.version, integrity: reviewed.integrity }),
    onSuccess: async () => {
      setPreview(null);
      setConsent(false);
      setName("");
      setVersion("");
      await queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins });
    },
  });

  if (!policy.data?.enabled) return null;
  const busy = review.isPending || install.isPending;
  const edit = (apply: () => void) => {
    apply();
    setPreview(null);
    setConsent(false);
    review.reset();
    install.reset();
  };
  const error = review.error
    ? describeError(review.error, { action: t("microvac.install.readAction") }).body
    : install.error
      ? describeError(install.error, { action: t("microvac.install.installAction") }).body
      : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("microvac.install.card.title")}</CardTitle>
        <CardDescription>
          {t("microvac.install.card.description")}{" "}
          {policy.data.allowInstallScripts
            ? t("microvac.install.card.scriptsRun")
            : t("microvac.install.card.scriptsSkipped")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <div className="space-y-2">
            <Label htmlFor="plugin-install-name">{t("microvac.install.package")}</Label>
            <Input
              id="plugin-install-name"
              className="font-mono"
              placeholder="@acme/cordis-plugin"
              value={name}
              disabled={busy}
              onChange={(event) => edit(() => setName(event.target.value))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="plugin-install-version">{t("microvac.install.exactVersion")}</Label>
            <Input
              id="plugin-install-version"
              className="font-mono"
              placeholder="1.0.0"
              value={version}
              disabled={busy}
              onChange={(event) => edit(() => setVersion(event.target.value))}
            />
          </div>
        </div>
        {preview ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="plugin-install-preview">
            <dt className="text-muted-foreground">{t("microvac.install.package")}</dt>
            <dd className="font-mono">{preview.name}@{preview.version}</dd>
            {preview.description ? (
              <>
                <dt className="text-muted-foreground">{t("microvac.install.description")}</dt>
                <dd>{preview.description}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">{t("microvac.install.integrity")}</dt>
            <dd className="break-all font-mono text-xs">{preview.integrity}</dd>
            <dt className="text-muted-foreground">{t("microvac.install.scripts")}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {preview.installScripts.length === 0 ? t("microvac.install.noScripts") : preview.installScripts.map((script) => (
                <Badge key={script} variant="outline" className="font-mono">{script}</Badge>
              ))}
              {preview.installScriptsBlocked ? <span className="text-muted-foreground">{t("microvac.install.skippedMayFail")}</span> : null}
            </dd>
          </dl>
        ) : null}
        {preview ? <TrustConsent level={preview.trustLevel} kind="microvac" consent={consent} onConsentChange={setConsent} /> : null}
        {preview?.alreadyListed ? (
          <p className="text-sm text-muted-foreground">{t("microvac.install.alreadyListed")}</p>
        ) : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
      <CardFooter className="flex items-center justify-end gap-2">
        {preview ? (
          <>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => edit(() => undefined)}>
              {t("microvac.common.cancel")}
            </Button>
            <Button type="button" disabled={busy || preview.alreadyListed || !consentGiven(preview.trustLevel, consent)} onClick={() => install.mutate(preview)}>
              {install.isPending ? t("microvac.install.installing") : t("microvac.install.approve")}
            </Button>
          </>
        ) : (
          <Button type="button" disabled={busy || !name.trim() || !version.trim()} onClick={() => review.mutate()}>
            {review.isPending ? t("microvac.install.readingShort") : t("microvac.install.review")}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
