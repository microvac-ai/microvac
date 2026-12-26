import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { companyPluginsApi } from "@/api/microvacPlugins";
import { Card } from "@/components/ui/card";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useCompany } from "@/context/CompanyContext";
import { useTranslation } from "@/i18n";
import { setSwitchedOffPlugins } from "../pages/registry";

const companyPluginsKey = (companyId: string | null) => ["microvac", "company-plugins", companyId] as const;

function useCompanyPlugins(companyId: string | null) {
  return useQuery({
    queryKey: companyPluginsKey(companyId),
    queryFn: () => companyPluginsApi.list(companyId!),
    enabled: companyId !== null,
  });
}

/** Hides the pages and entries of the plugins the selected company switched off. Renders nothing. */
export function CompanyPluginsSync() {
  const { selectedCompanyId } = useCompany();
  const { data } = useCompanyPlugins(selectedCompanyId ?? null);
  useEffect(() => {
    setSwitchedOffPlugins(data?.filter((plugin) => !plugin.enabled).map((plugin) => plugin.name) ?? []);
  }, [data]);
  return null;
}

/** The switches of the selected company's plugins. */
export function CompanyPluginsSection() {
  const { t } = useTranslation();
  const { selectedCompany } = useCompany();
  const companyId = selectedCompany?.id ?? null;
  const queryClient = useQueryClient();
  const { data: plugins, error } = useCompanyPlugins(companyId);
  const toggle = useMutation({
    mutationFn: (change: { companyId: string; pluginId: string; enabled: boolean }) =>
      companyPluginsApi.setEnabled(change.companyId, change.pluginId, change.enabled),
    onSuccess: (list, change) => queryClient.setQueryData(companyPluginsKey(change.companyId), list),
  });
  const failure = toggle.error ?? error;
  if (!companyId || (!plugins?.length && !failure)) return null;

  return (
    <section className="space-y-3" aria-labelledby="company-plugins-heading">
      <div className="space-y-1">
        <h2 id="company-plugins-heading" className="text-sm font-semibold">
          {t("microvac.companyPlugins.title", { company: selectedCompany?.name })}
        </h2>
        <p className="text-sm text-muted-foreground">{t("microvac.companyPlugins.description")}</p>
      </div>
      {failure ? <p role="alert" className="text-sm text-destructive">{failure.message}</p> : null}
      {plugins?.map((plugin) => (
        <Card key={plugin.id} className="flex flex-row items-center justify-between gap-4 bg-transparent p-5">
          <h3 className="text-sm font-semibold">{plugin.displayName}</h3>
          <ToggleSwitch
            checked={plugin.enabled}
            onCheckedChange={(enabled) => toggle.mutate({ companyId, pluginId: plugin.id, enabled })}
            disabled={toggle.isPending}
            aria-label={t("microvac.plugins.toggleLine", { name: plugin.displayName })}
          />
        </Card>
      ))}
    </section>
  );
}
