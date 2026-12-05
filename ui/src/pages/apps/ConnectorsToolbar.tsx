import { t as T } from "@/i18n";
import { ToolbarSearch } from "@/components/ToolbarSearch";
import { CatalogSourceFilters, type CatalogSource } from "./CatalogSourceFilters";

/** Shared catalog search and source filters; data and scope changes stay in Browse. */
export function ConnectorsToolbar({ query, onQueryChange, source, onSourceChange, hideSources = false }: {
  query: string;
  onQueryChange: (value: string) => void;
  source: CatalogSource;
  onSourceChange: (value: CatalogSource) => void;
  /** A category page searches inside one category, so the source tabs do not apply. */
  hideSources?: boolean;
}) {
  return <header data-canonical-toolbar="connectors" role="toolbar" aria-label={T("pages.apps.ConnectorsToolbar.connectorsControls")} className="flex flex-wrap items-center gap-3">
    {hideSources ? null : <CatalogSourceFilters source={source} onChange={onSourceChange} />}
    <div className="ml-auto w-full sm:w-80 [&_.design-task-search]:w-full!">
      <ToolbarSearch query={query} onQueryChange={onQueryChange} label={T("pages.apps.ConnectorsToolbar.searchPlugins")} placeholder={T("pages.apps.ConnectorsToolbar.searchPlugins2")} inputType="search" />
    </div>
  </header>;
}
