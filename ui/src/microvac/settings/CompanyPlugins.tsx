import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacCompanyPlugin } from "@paperclipai/shared";
import { companyPluginsApi } from "@/api/microvacPlugins";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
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

/** Asks for a confirmation before the data of `plugin` is deleted. */
function DeleteDataDialog({ plugin, company, onClose, onConfirm }: {
  plugin: MicrovacCompanyPlugin | null;
  company: string;
  onClose: () => void;
  onConfirm: (plugin: MicrovacCompanyPlugin) => void;
}) {
  const { t } = useTranslation();
  if (!plugin) return null;
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("microvac.companyPlugins.confirmTitle", { name: plugin.displayName, company })}</AlertDialogTitle>
          <AlertDialogDescription>{t("microvac.companyPlugins.confirmBody")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("microvac.common.cancel")}</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => onConfirm(plugin)}>
            {t("microvac.companyPlugins.deleteData")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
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
  const [deleting, setDeleting] = useState<MicrovacCompanyPlugin | null>(null);
  const remove = useMutation({
    mutationFn: (target: { companyId: string; pluginId: string }) => companyPluginsApi.deleteData(target.companyId, target.pluginId),
    onSuccess: (list, target) => queryClient.setQueryData(companyPluginsKey(target.companyId), list),
  });
  const busy = toggle.isPending || remove.isPending;
  const failure = toggle.error ?? remove.error ?? error;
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
          <div className="flex items-center gap-4">
            {!plugin.enabled && plugin.hasData ? (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setDeleting(plugin)}>
                {t("microvac.companyPlugins.deleteData")}
              </Button>
            ) : null}
            <ToggleSwitch
              checked={plugin.enabled}
              onCheckedChange={(enabled) => {
                remove.reset();
                toggle.mutate({ companyId, pluginId: plugin.id, enabled });
              }}
              disabled={busy}
              aria-label={t("microvac.plugins.toggleLine", { name: plugin.displayName })}
            />
          </div>
        </Card>
      ))}
      <DeleteDataDialog
        plugin={deleting}
        company={selectedCompany?.name ?? ""}
        onClose={() => setDeleting(null)}
        onConfirm={(plugin) => {
          setDeleting(null);
          toggle.reset();
          remove.mutate({ companyId, pluginId: plugin.id });
        }}
      />
    </section>
  );
}
