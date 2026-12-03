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
import { consentGiven, TrustConsent } from "./TrustConsent";

/**
 * Installs a Cordis plugin from npm (ADR 0003): the admin names a package and
 * an exact version, reviews what the registry serves (integrity, install
 * scripts), then approves. The server refuses the install if the package
 * changed since the review.
 */
export function PluginInstallCard() {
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
    ? describeError(review.error, { action: "read the package" }).body
    : install.error
      ? describeError(install.error, { action: "install the plugin" }).body
      : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Install a plugin</CardTitle>
        <CardDescription>
          Installs an exact npm version next to microvac.yml and adds it to the file.{" "}
          {policy.data.allowInstallScripts
            ? "This instance runs npm install scripts."
            : "npm install scripts are skipped on this instance."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <div className="space-y-2">
            <Label htmlFor="plugin-install-name">Package</Label>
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
            <Label htmlFor="plugin-install-version">Exact version</Label>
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
            <dt className="text-muted-foreground">Package</dt>
            <dd className="font-mono">{preview.name}@{preview.version}</dd>
            {preview.description ? (
              <>
                <dt className="text-muted-foreground">Description</dt>
                <dd>{preview.description}</dd>
              </>
            ) : null}
            <dt className="text-muted-foreground">Integrity</dt>
            <dd className="break-all font-mono text-xs">{preview.integrity}</dd>
            <dt className="text-muted-foreground">Install scripts</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {preview.installScripts.length === 0 ? "None" : preview.installScripts.map((script) => (
                <Badge key={script} variant="outline" className="font-mono">{script}</Badge>
              ))}
              {preview.installScriptsBlocked ? <span className="text-muted-foreground">skipped; the plugin may not work without them</span> : null}
            </dd>
          </dl>
        ) : null}
        {preview ? <TrustConsent level={preview.trustLevel} kind="microvac" consent={consent} onConsentChange={setConsent} /> : null}
        {preview?.alreadyListed ? (
          <p className="text-sm text-muted-foreground">microvac.yml already lists this package. Change its version in the file.</p>
        ) : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
      <CardFooter className="flex items-center justify-end gap-2">
        {preview ? (
          <>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => edit(() => undefined)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy || preview.alreadyListed || !consentGiven(preview.trustLevel, consent)} onClick={() => install.mutate(preview)}>
              {install.isPending ? "Installing…" : "Approve and install"}
            </Button>
          </>
        ) : (
          <Button type="button" disabled={busy || !name.trim() || !version.trim()} onClick={() => review.mutate()}>
            {review.isPending ? "Reading…" : "Review package"}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
