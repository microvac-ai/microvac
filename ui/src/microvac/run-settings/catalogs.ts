import type { AdapterRunSettingsCatalog } from "@paperclipai/adapter-utils";
import { hermesRunSettings } from "@paperclipai/hermes-paperclip-adapter/ui";

/**
 * Run settings catalogs declared by adapters. An adapter listed here gets
 * the run settings pickers (new issue composer, issue properties) from its
 * catalog; the others keep their hand-written tables.
 */
const CATALOGS: Readonly<Record<string, AdapterRunSettingsCatalog>> = {
  hermes_local: hermesRunSettings,
};

export const RUN_SETTINGS_ADAPTER_TYPES: readonly string[] = Object.keys(CATALOGS);

export function runSettingsCatalogFor(adapterType: string | null | undefined): AdapterRunSettingsCatalog | undefined {
  return adapterType && Object.hasOwn(CATALOGS, adapterType) ? CATALOGS[adapterType] : undefined;
}

const EFFORT_OPTION_LABELS: Record<string, string> = {
  none: "None", off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High",
  xhigh: "Extra High", max: "Max", ultra: "Ultra",
};

/** Picker options for a catalog's efforts, with the agent's default first. */
export function catalogEffortOptions(catalog: AdapterRunSettingsCatalog, model: string) {
  return [
    { value: "", label: "Default" },
    ...catalog.efforts(model).map((value) => ({ value, label: EFFORT_OPTION_LABELS[value] ?? value })),
  ];
}
