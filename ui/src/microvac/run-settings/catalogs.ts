import type { AdapterRunSettingsCatalog } from "@paperclipai/adapter-utils";
import { hermesRunSettings } from "@paperclipai/hermes-paperclip-adapter/ui";
import { t } from "@/i18n";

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

function effortLabel(value: string): string {
  switch (value) {
    case "none": return t("microvac.runSettings.efforts.none");
    case "off": return t("microvac.runSettings.efforts.off");
    case "minimal": return t("microvac.runSettings.efforts.minimal");
    case "low": return t("microvac.runSettings.efforts.low");
    case "medium": return t("microvac.runSettings.efforts.medium");
    case "high": return t("microvac.runSettings.efforts.high");
    case "xhigh": return t("microvac.runSettings.efforts.xhigh");
    case "max": return t("microvac.runSettings.efforts.max");
    case "ultra": return t("microvac.runSettings.efforts.ultra");
    default: return value;
  }
}

/** Picker options for a catalog's efforts, with the agent's default first. */
export function catalogEffortOptions(catalog: AdapterRunSettingsCatalog, model: string) {
  return [
    { value: "", label: t("microvac.runSettings.efforts.default") },
    ...catalog.efforts(model).map((value) => ({ value, label: effortLabel(value) })),
  ];
}
