import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacMarketplaceListing, MicrovacPluginInstallPreview } from "@paperclipai/shared";
import { adaptersApi } from "@/api/adapters";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { pluginsApi } from "@/api/plugins";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { queryKeys } from "@/lib/queryKeys";
import { t, useTranslation } from "@/i18n";
import { consentGiven, TrustConsent } from "./TrustConsent";

/**
 * The popup of a marketplace pick (ADR 0011). It states the trust level, asks
 * for consent below the official levels, then installs through the route of
 * the package's kind: a Microvac plugin is reviewed first (exact version,
 * integrity the server checks again, install scripts), an isolated plugin
 * goes to `POST /plugins/install` and an adapter to `POST /adapters/install`.
 */
export function InstallListingDialog({
  listing,
  onClose,
}: {
  listing: MicrovacMarketplaceListing | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={listing !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {listing ? <InstallListingContent key={`${listing.sourceId}:${listing.name}`} listing={listing} onClose={onClose} /> : null}
    </Dialog>
  );
}

function InstallListingContent({ listing, onClose }: { listing: MicrovacMarketplaceListing; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [consent, setConsent] = useState(false);
  const microvac = listing.packageKind === "microvac";
  const preview = useQuery({
    queryKey: [...queryKeys.instance.cordisPlugins, "preview", listing.name, listing.version],
    queryFn: () => microvacPluginsApi.previewInstall({ name: listing.name, version: listing.version }),
    enabled: microvac,
    retry: false,
  });
  // The server's level wins for a Microvac plugin: only it checks npm provenance.
  const level = microvac ? (preview.data?.trustLevel ?? listing.trustLevel) : listing.trustLevel;

  const install = useMutation({
    mutationFn: async (reviewed: MicrovacPluginInstallPreview | undefined) => {
      if (listing.packageKind === "microvac") {
        if (!reviewed) throw new Error(t("microvac.install.notReviewed"));
        await microvacPluginsApi.install({ name: reviewed.name, version: reviewed.version, integrity: reviewed.integrity });
      } else if (listing.packageKind === "isolated") {
        await pluginsApi.install(
          listing.localPath
            ? { packageName: listing.localPath, isLocalPath: true }
            : { packageName: listing.name, version: listing.version },
        );
      } else {
        await adaptersApi.install({ packageName: listing.name, version: listing.version });
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins }),
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.adapters.all }),
      ]);
      onClose();
    },
  });

  const reviewed = preview.data;
  const blocked = microvac && (!reviewed || reviewed.alreadyListed);
  const error = preview.error
    ? describeError(preview.error, { action: t("microvac.install.readAction") }).body
    : install.error
      ? describeError(install.error, { action: t("microvac.install.installAction") }).body
      : null;

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t("microvac.install.title", { name: listing.displayName })}</DialogTitle>
        <DialogDescription className="font-mono">
          {listing.localPath ? listing.name : `${listing.name}@${listing.version}`}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        {listing.description ? <p className="text-sm">{listing.description}</p> : null}
        {microvac && preview.isPending ? <p className="text-sm text-muted-foreground">{t("microvac.install.reading")}</p> : null}
        {reviewed ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="listing-preview">
            <dt className="text-muted-foreground">{t("microvac.install.integrity")}</dt>
            <dd className="break-all font-mono text-xs">{reviewed.integrity}</dd>
            <dt className="text-muted-foreground">{t("microvac.install.scripts")}</dt>
            <dd className="font-mono">
              {reviewed.installScripts.length === 0 ? t("microvac.install.noScripts") : reviewed.installScripts.join(", ")}
              {reviewed.installScriptsBlocked ? <span className="font-sans text-muted-foreground"> {t("microvac.install.skipped")}</span> : null}
            </dd>
          </dl>
        ) : null}
        {reviewed?.alreadyListed ? (
          <p className="text-sm text-muted-foreground">{t("microvac.install.alreadyInstalled")}</p>
        ) : null}
        {!microvac || reviewed ? (
          <TrustConsent level={level} kind={listing.packageKind} consent={consent} onConsentChange={setConsent} />
        ) : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={install.isPending} onClick={onClose}>
          {t("microvac.common.cancel")}
        </Button>
        <Button
          type="button"
          disabled={install.isPending || blocked || !consentGiven(level, consent)}
          onClick={() => install.mutate(reviewed)}
        >
          {install.isPending ? t("microvac.install.installing") : t("microvac.install.install")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
