import { useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  DEFAULT_MICROVAC_MARKETPLACE_SOURCES,
  type MicrovacMarketplaceSource,
  type MicrovacPackageKind,
} from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacPluginsApi } from "@/api/microvacPlugins";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { queryKeys } from "@/lib/queryKeys";
import { t, useTranslation } from "@/i18n";

function packageKindLabel(kind: MicrovacPackageKind): string {
  switch (kind) {
    case "microvac": return t("microvac.marketplace.kind.microvac");
    case "isolated": return t("microvac.marketplace.kind.isolated");
    case "adapter": return t("microvac.marketplace.kind.adapter");
    default: return kind;
  }
}

const DEFAULT_IDS = new Set(DEFAULT_MICROVAC_MARKETPLACE_SOURCES.map((source) => source.id));

/** A source id from its label: lowercase, dashes, unique among `taken`. */
export function sourceId(label: string, taken: ReadonlySet<string>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56) || "source";
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  return id;
}

/** Text an operator typed: an https URL is a format 1 index, anything else an npm keyword. */
export function sourceFromInput(input: string, taken: ReadonlySet<string>): MicrovacMarketplaceSource {
  const value = input.trim();
  if (/^https:\/\//i.test(value)) {
    const host = new URL(value).host;
    return { id: sourceId(host, taken), kind: "index", label: host, keyword: "", url: value, ecosystem: "custom", packageKind: "microvac", enabled: true };
  }
  const keyword = value.toLowerCase();
  return { id: sourceId(`npm-${keyword}`, taken), kind: "npm-keyword", label: `npm: ${keyword}`, keyword, url: "", ecosystem: "custom", packageKind: "microvac", enabled: true };
}

/** Where the marketplace looks, saved in `microvac.yml` (ADR 0011). */
export function MarketplaceSources({ sources }: { sources: MicrovacMarketplaceSource[] }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const save = useMutation({
    mutationFn: (next: MicrovacMarketplaceSource[]) => microvacPluginsApi.saveMarketplaceSources(next),
    onSuccess: async (saved) => {
      queryClient.setQueryData([...queryKeys.instance.cordisPlugins, "marketplace-sources"], saved);
      await queryClient.invalidateQueries({ queryKey: [...queryKeys.instance.cordisPlugins, "marketplace"] });
      setDraft("");
    },
  });

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    save.mutate([...sources, sourceFromInput(draft, new Set(sources.map((source) => source.id)))]);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("microvac.marketplace.sources.title")}</CardTitle>
        <CardDescription>
          {t("microvac.marketplace.sources.description")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-3" data-testid="marketplace-sources">
          {sources.map((source) => (
            <li key={source.id} className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium">{source.label}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {packageKindLabel(source.packageKind)}
                  {source.kind === "index" ? ` · ${source.url}` : ""}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {DEFAULT_IDS.has(source.id) ? null : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={save.isPending}
                    onClick={() => save.mutate(sources.filter((entry) => entry.id !== source.id))}
                  >
                    {t("microvac.common.remove")}
                  </Button>
                )}
                <ToggleSwitch
                  aria-label={t("microvac.marketplace.sources.search", { label: source.label })}
                  checked={source.enabled}
                  disabled={save.isPending}
                  onCheckedChange={(enabled: boolean) =>
                    save.mutate(sources.map((entry) => (entry.id === source.id ? { ...entry, enabled } : entry)))
                  }
                />
              </div>
            </li>
          ))}
        </ul>
        <form className="space-y-2" onSubmit={add}>
          <Label htmlFor="marketplace-source">{t("microvac.marketplace.sources.add")}</Label>
          <div className="flex gap-2">
            <Input
              id="marketplace-source"
              placeholder={t("microvac.marketplace.sources.placeholder")}
              value={draft}
              maxLength={2048}
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={save.isPending || !draft.trim()}>
              {t("microvac.common.add")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("microvac.marketplace.sources.format")}</p>
        </form>
        {save.error ? (
          <p role="alert" className="text-sm text-destructive">{describeError(save.error, { action: t("microvac.marketplace.sources.saveAction") }).body}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
