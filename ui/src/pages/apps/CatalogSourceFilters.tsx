import { t as T } from "@/i18n";
import { TabFilters } from "@/components/TabBar";

export const CATALOG_SOURCES = ["all", "composio", "arcade", "installed"] as const;
export type CatalogSource = typeof CATALOG_SOURCES[number];
export const CATALOG_SOURCE_NAMES = { get composio() { return T("pages.apps.CatalogSourceFilters.composio"); }, get arcade() { return T("pages.apps.CatalogSourceFilters.arcade"); }, get executor() { return T("pages.apps.CatalogSourceFilters.executor"); }, get installed() { return T("pages.apps.CatalogSourceFilters.installed"); }, get all() { return T("pages.apps.CatalogSourceFilters.all"); } };

export function CatalogSourceFilters({ source, onChange }: { source: CatalogSource; onChange: (source: CatalogSource) => void }) {
  return <TabFilters label={T("pages.apps.CatalogSourceFilters.appFilters")} size="standard" items={CATALOG_SOURCES.map(value => ({ value, label: CATALOG_SOURCE_NAMES[value] }))} value={source} onValueChange={onChange} />;
}
