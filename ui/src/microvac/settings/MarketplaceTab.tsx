import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import {
  classifyTrust,
  type MicrovacMarketplaceListing,
  type MicrovacMarketplaceSource,
} from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { pluginsApi, type AvailableBundledPlugin } from "@/api/plugins";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { queryKeys } from "@/lib/queryKeys";
import { t, useTranslation } from "@/i18n";
import { InstallListingDialog } from "./InstallListingDialog";
import { MarketplaceSources } from "./MarketplaceSources";
import { TrustBadge } from "./TrustBadge";

/** Listings of the Paperclip catalog shipped in the build, which the upstream `GET /plugins/examples` serves. */
export function paperclipCatalogListings(
  source: MicrovacMarketplaceSource,
  plugins: AvailableBundledPlugin[],
  query: string,
): MicrovacMarketplaceListing[] {
  const needle = query.trim().toLowerCase();
  return plugins
    .filter((plugin) => plugin.hasBuiltEntrypoints)
    .filter((plugin) => !needle || `${plugin.packageName} ${plugin.displayName} ${plugin.description}`.toLowerCase().includes(needle))
    .map((plugin) => ({
      name: plugin.packageName,
      displayName: plugin.displayName,
      description: plugin.description || null,
      version: "",
      sourceId: source.id,
      packageKind: "isolated",
      trustLevel: classifyTrust({ packageName: plugin.packageName, ecosystem: source.ecosystem }),
      homepage: null,
      category: plugin.tag === "example" ? t("microvac.marketplace.example") : null,
      localPath: plugin.localPath,
    }));
}

/** DSH listings only: "compatible" says nothing, the other two say why to think twice. */
function CompatibilityBadge({ listing }: { listing: MicrovacMarketplaceListing }) {
  const { t } = useTranslation();
  if (listing.compatibility === "unknown") return <Badge variant="outline">{t("microvac.marketplace.compatibilityUnknown")}</Badge>;
  if (listing.compatibility === "incompatible") return <Badge variant="destructive">{t("microvac.marketplace.incompatible")}</Badge>;
  return null;
}

/**
 * Settings > Plugins > Marketplace (ADR 0011): one search over every enabled
 * source; each listing shows its trust level and installs in one click
 * through the trust popup.
 */
export function MarketplaceTab({ installedNames }: { installedNames: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<MicrovacMarketplaceListing | null>(null);
  const [showIncompatible, setShowIncompatible] = useState(false);
  const sources = useQuery({ queryKey: [...queryKeys.instance.cordisPlugins, "marketplace-sources"], queryFn: () => microvacPluginsApi.marketplaceSources() });
  const search = useQuery({
    queryKey: [...queryKeys.instance.cordisPlugins, "marketplace", query, showIncompatible],
    queryFn: () => microvacPluginsApi.searchMarketplace(query, showIncompatible),
    staleTime: 60_000,
  });
  const catalogSource = sources.data?.find((source) => source.kind === "paperclip-catalog" && source.enabled);
  const catalog = useQuery({ queryKey: queryKeys.plugins.examples, queryFn: () => pluginsApi.listBundled(), enabled: Boolean(catalogSource) });

  const listings = useMemo(() => {
    const fromCatalog = catalogSource && catalog.data ? paperclipCatalogListings(catalogSource, catalog.data, query) : [];
    const seen = new Set(fromCatalog.map((listing) => listing.name));
    return [...fromCatalog, ...(search.data?.listings ?? []).filter((listing) => !seen.has(listing.name))];
  }, [catalogSource, catalog.data, search.data, query]);
  const sourceLabel = (id: string) => sources.data?.find((source) => source.id === id)?.label ?? id;
  const hiddenIncompatible = search.data?.hiddenIncompatible ?? 0;
  const failedSources = [
    ...(search.data?.errors ?? []).map((error) => `${sourceLabel(error.sourceId)} (${error.message})`),
    ...(catalog.error && catalogSource ? [catalogSource.label] : []),
  ];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQuery(draft.trim());
  };

  return (
    <div className="space-y-6">
      <form className="flex gap-2" onSubmit={submit} role="search">
        <Input
          aria-label={t("microvac.marketplace.searchLabel")}
          placeholder={t("microvac.marketplace.searchPlaceholder")}
          value={draft}
          maxLength={100}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" variant="outline">
          <Search className="h-4 w-4" aria-hidden />
          {t("microvac.marketplace.search")}
        </Button>
      </form>
      {hiddenIncompatible > 0 || showIncompatible ? (
        <div className="flex items-center gap-2">
          <Checkbox
            id="marketplace-show-incompatible"
            aria-label={t("microvac.marketplace.showIncompatible")}
            checked={showIncompatible}
            onCheckedChange={(value) => setShowIncompatible(value === true)}
          />
          <Label htmlFor="marketplace-show-incompatible" className="text-sm font-normal">
            {t("microvac.marketplace.showIncompatible")}
            {hiddenIncompatible > 0 ? <span className="text-muted-foreground"> {t("microvac.marketplace.hiddenIncompatible", { count: hiddenIncompatible })}</span> : null}
          </Label>
        </div>
      ) : null}
      {search.error ? (
        <p role="alert" className="text-sm text-destructive">{describeError(search.error, { action: t("microvac.marketplace.searchAction") }).body}</p>
      ) : search.isPending ? (
        <p className="text-sm text-muted-foreground">{t("microvac.marketplace.searching")}</p>
      ) : listings.length === 0 ? (
        <p className="text-sm text-muted-foreground">{query ? t("microvac.marketplace.noMatchQuery", { query }) : t("microvac.marketplace.noMatch")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border" data-testid="marketplace-listings">
          {listings.map((listing) => (
            <li key={`${listing.sourceId}:${listing.name}`} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{listing.displayName}</span>
                  <TrustBadge level={listing.trustLevel} />
                  {listing.category ? <Badge variant="outline">{listing.category}</Badge> : null}
                  <CompatibilityBadge listing={listing} />
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">
                  {listing.name}
                  {listing.version ? `@${listing.version}` : ""} · {sourceLabel(listing.sourceId)}
                </p>
                {listing.description ? <p className="text-sm text-muted-foreground">{listing.description}</p> : null}
                {listing.missingServices?.length ? (
                  <p className="text-xs text-muted-foreground">{t("microvac.marketplace.missingServices", { services: listing.missingServices.join(", ") })}</p>
                ) : null}
              </div>
              {installedNames.has(listing.name) ? (
                <Badge variant="secondary">{t("microvac.plugins.status.installed")}</Badge>
              ) : (
                <Button type="button" size="sm" onClick={() => setPicked(listing)}>
                  {t("microvac.install.install")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {failedSources.length > 0 ? (
        <p role="status" className="text-sm text-muted-foreground">{t("microvac.marketplace.notSearched", { sources: failedSources.join("; ") })}</p>
      ) : null}
      {sources.data ? <MarketplaceSources sources={sources.data} /> : null}
      <InstallListingDialog listing={picked} onClose={() => setPicked(null)} />
    </div>
  );
}
