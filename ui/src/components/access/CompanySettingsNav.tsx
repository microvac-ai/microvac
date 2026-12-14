import { t as T } from "@/i18n";
import { useMemo } from "react";
import { PageTabBar } from "@/components/PageTabBar";
import { Tabs } from "@/components/ui/tabs";
import { useCompany } from "@/context/CompanyContext";
import { useCloudInstance } from "@/hooks/useCloudInstance";
import { useHiddenSettings } from "@/hooks/useHiddenSettings";
import { INSTANCE_SETTINGS_PATH_PREFIX } from "@/lib/instance-settings";
import { useLocation, useNavigate } from "@/lib/router";
import { usePluginSlots } from "@/plugins/slots";

interface CompanySettingsPluginSlotLike {
  id: string;
  pluginKey: string;
  displayName: string;
  routePath?: string | null;
}

interface CompanySettingsNavItem {
  value: string;
  label: string;
  href: string;
  hiddenKey?: string;
  hideOnCloud?: boolean;
}

const builtInPrefixItems: readonly CompanySettingsNavItem[] = [
  { value: "general", get label() { return T("components.access.CompanySettingsNav.general"); }, href: "/company/settings" },
  { value: "appearance", get label() { return T("components.access.CompanySettingsNav.appearance"); }, href: "/company/settings/appearance" },
  { value: "instance-updates", get label() { return T("components.access.CompanySettingsNav.updates"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/updates` },
  { value: "instance-profile", get label() { return T("components.access.CompanySettingsNav.profile"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/profile`, hiddenKey: "instance.profile" },
  { value: "members", get label() { return T("components.access.CompanySettingsNav.members"); }, href: "/company/settings/members", hiddenKey: "company.members" },
];

const builtInSuffixItems: readonly CompanySettingsNavItem[] = [
  { value: "secrets", get label() { return T("components.access.CompanySettingsNav.secrets"); }, href: "/company/settings/secrets", hiddenKey: "company.secrets" },
  { value: "instance-environments", get label() { return T("components.access.CompanySettingsNav.environments"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/environments`, hiddenKey: "instance.environments" },
  { value: "connections", get label() { return T("components.access.CompanySettingsNav.connections"); }, href: "/company/settings/connections" },
  { value: "instance-features", get label() { return T("components.access.CompanySettingsNav.features"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/features`, hiddenKey: "instance.features" },
  { value: "instance-access", get label() { return T("components.access.CompanySettingsNav.access"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/access`, hiddenKey: "instance.access" },
  { value: "export", get label() { return T("components.access.CompanySettingsNav.export"); }, href: "/company/export", hiddenKey: "company.export" },
  { value: "import", get label() { return T("components.access.CompanySettingsNav.import"); }, href: "/company/import", hiddenKey: "company.import", hideOnCloud: true },
  { value: "instance-experimental", get label() { return T("components.access.CompanySettingsNav.experimental"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/experimental`, hiddenKey: "instance.experimental" },
  { value: "instance-developer", get label() { return T("components.access.CompanySettingsNav.developer"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/developer`, hiddenKey: "instance.developer" },
  { value: "instance-adapters", get label() { return T("components.access.CompanySettingsNav.adapters"); }, href: `${INSTANCE_SETTINGS_PATH_PREFIX}/adapters`, hiddenKey: "instance.adapters" },
  { value: "instance-cordis-plugins", label: "Plugins", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/cordis-plugins`, hiddenKey: "instance.cordis-plugins" },
  { value: "instance-global-policies", label: "Global policies", href: `${INSTANCE_SETTINGS_PATH_PREFIX}/global-policies`, hiddenKey: "instance.global-policies" },
];

export type CompanySettingsTab =
  | "general"
  | "appearance"
  | "export"
  | "import"
  | "members"
  | "secrets"
  | "instance-profile"
  | "instance-updates"
  | "instance-environments"
  | "connections"
  | "instance-features"
  | "instance-access"
  | "instance-experimental"
  | "instance-developer"
  | "instance-plugins"
  | "instance-adapters"
  | "instance-cordis-plugins"
  | "instance-global-policies"
  | `plugin:${string}:${string}`;

function normalizePluginRoutePath(routePath: string | null | undefined): string {
  return routePath?.replace(/^\/+|\/+$/g, "") ?? "";
}

function matchesSettingsPath(normalizedPath: string, suffix: string): boolean {
  return normalizedPath.endsWith(suffix) || normalizedPath.includes(`${suffix}/`);
}

export function getCompanySettingsTab(
  pathname: string,
  pluginSlots?: readonly CompanySettingsPluginSlotLike[],
): CompanySettingsTab {
  const normalizedPath = pathname.replace(/\/+$/, "");

  if (matchesSettingsPath(normalizedPath, "/company/settings/appearance")) {
    return "appearance";
  }

  if (matchesSettingsPath(normalizedPath, "/company/settings/connections")) {
    return "connections";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/profile`)) {
    return "instance-profile";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/updates`)) {
    return "instance-updates";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/environments`)) {
    return "instance-environments";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/features`)) {
    return "instance-features";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/access`)) {
    return "instance-access";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/experimental`)) {
    return "instance-experimental";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/developer`)) {
    return "instance-developer";
  }

  // Microvac: the upstream isolated plugin pages belong to Settings > Plugins.
  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/plugins`)) {
    return "instance-cordis-plugins";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/adapters`)) {
    return "instance-adapters";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/cordis-plugins`)) {
    return "instance-cordis-plugins";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/global-policies`)) {
    return "instance-global-policies";
  }

  if (matchesSettingsPath(normalizedPath, `${INSTANCE_SETTINGS_PATH_PREFIX}/general`)) {
    return "general";
  }

  if (matchesSettingsPath(normalizedPath, "/company/settings/environments")) {
    return "instance-environments";
  }

  if (matchesSettingsPath(normalizedPath, "/company/export")) {
    return "export";
  }

  if (matchesSettingsPath(normalizedPath, "/company/import")) {
    return "import";
  }

  if (
    matchesSettingsPath(normalizedPath, "/company/settings/members")
    || matchesSettingsPath(normalizedPath, "/company/settings/access")
  ) {
    return "members";
  }

  if (matchesSettingsPath(normalizedPath, "/company/settings/invites")) {
    return "members";
  }

  if (matchesSettingsPath(normalizedPath, "/company/settings/secrets")) {
    return "secrets";
  }

  if (pluginSlots && pluginSlots.length > 0) {
    for (const slot of pluginSlots) {
      const routePath = normalizePluginRoutePath(slot.routePath);
      if (!routePath) continue;
      if (matchesSettingsPath(normalizedPath, `/company/settings/${routePath}`)) {
        return `plugin:${slot.pluginKey}:${slot.id}`;
      }
    }
  }

  return "general";
}

export function CompanySettingsNav() {
  const location = useLocation();
  const navigate = useNavigate();
  const { selectedCompanyId } = useCompany();
  const { hidden: hiddenSettings } = useHiddenSettings();
  // Import is floored server-side on cloud-managed instances (403 cloud_managed), so the
  // tab is suppressed there rather than dead-ending.
  const isCloud = Boolean(useCloudInstance());
  const { slots: companySettingsPluginSlots } = usePluginSlots({
    slotTypes: ["companySettingsPage"],
    companyId: selectedCompanyId,
    enabled: !!selectedCompanyId,
  });

  const visibleItems = useMemo<CompanySettingsNavItem[]>(() => {
    const pluginItems: CompanySettingsNavItem[] = companySettingsPluginSlots
      .filter((slot) => Boolean(normalizePluginRoutePath(slot.routePath)))
      .map((slot) => {
        const routePath = normalizePluginRoutePath(slot.routePath);
        return {
          value: `plugin:${slot.pluginKey}:${slot.id}`,
          label: slot.displayName,
          href: `/company/settings/${routePath}`,
        };
      });

    return [...builtInPrefixItems, ...pluginItems, ...builtInSuffixItems].filter((item) => {
      if (item.hideOnCloud && isCloud) return false;
      return !item.hiddenKey || !hiddenSettings.has(item.hiddenKey);
    });
  }, [companySettingsPluginSlots, hiddenSettings, isCloud]);

  const activeTab = getCompanySettingsTab(location.pathname, companySettingsPluginSlots);

  function handleTabChange(value: string) {
    const nextTab = visibleItems.find((item) => item.value === value);
    if (!nextTab || nextTab.value === activeTab) return;
    navigate(nextTab.href);
  }

  return (
    <Tabs value={activeTab} onValueChange={handleTabChange}>
      <PageTabBar
        items={visibleItems.map(({ value, label }) => ({ value, label }))}
        value={activeTab}
        onValueChange={handleTabChange}
        align="start"
      />
    </Tabs>
  );
}
