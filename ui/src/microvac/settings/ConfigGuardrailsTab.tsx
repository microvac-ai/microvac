import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MICROVAC_DELEGATION_MODES, type MicrovacConfigConfirmation, type MicrovacDelegationMode } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacConfigApi } from "@/api/microvacConfig";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Badge } from "@/components/ui/badge";
import { useOptionalCompany } from "@/context/CompanyContext";
import { t, useTranslation } from "@/i18n";

/**
 * The guardrails of the config tools (ADR 0014): the delegation mode, the
 * agents holding Configure Microvac (granted here, by a human only) and the
 * changes waiting for a human answer. Daneel (ADR 0013) is provisioned here,
 * one per company.
 */

export const guardrailQueryKeys = {
  delegationMode: ["microvac", "config", "delegation-mode"] as const,
  grants: ["microvac", "config", "grants"] as const,
  confirmations: ["microvac", "config", "confirmations", "pending"] as const,
  daneel: (companyId: string) => ["microvac", "daneel", companyId] as const,
};

export const DELEGATION_MODE_KEY = "microvac.delegationMode";

function modeLabel(mode: MicrovacDelegationMode): string {
  switch (mode) {
    case "confirm": return t("microvac.guardrails.mode.confirm");
    case "refuse": return t("microvac.guardrails.mode.refuse");
    case "execute": return t("microvac.guardrails.mode.execute");
    default: return mode;
  }
}

function shown(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value ?? null);
}

function DelegationMode() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const mode = useQuery({
    queryKey: guardrailQueryKeys.delegationMode,
    queryFn: async () => (await microvacConfigApi.read([DELEGATION_MODE_KEY])).values[DELEGATION_MODE_KEY] as MicrovacDelegationMode,
  });
  const save = useMutation({
    mutationFn: (next: MicrovacDelegationMode) => microvacConfigApi.set(DELEGATION_MODE_KEY, next),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: guardrailQueryKeys.delegationMode }),
  });
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{t("microvac.guardrails.delegationMode")}</h3>
      <p className="text-sm text-muted-foreground">
        {t("microvac.guardrails.delegationHint")}
      </p>
      <select
        aria-label={t("microvac.guardrails.delegationMode")}
        className="rounded-md border border-border bg-background px-2 py-1 text-sm"
        value={mode.data ?? "confirm"}
        disabled={!mode.data || save.isPending}
        onChange={(event) => save.mutate(event.target.value as MicrovacDelegationMode)}
      >
        {MICROVAC_DELEGATION_MODES.map((value) => (
          <option key={value} value={value}>
            {modeLabel(value)}
          </option>
        ))}
      </select>
      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(save.error, { action: t("microvac.guardrails.delegationAction") }).body}
        </p>
      ) : null}
    </section>
  );
}

function Grants() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const grants = useQuery({ queryKey: guardrailQueryKeys.grants, queryFn: () => microvacConfigApi.grants() });
  const view = useQueryView(grants);
  const toggle = useMutation({
    mutationFn: ({ agentId, granted }: { agentId: string; granted: boolean }) => microvacConfigApi.setGrant(agentId, granted),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: guardrailQueryKeys.grants }),
  });
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{t("microvac.guardrails.configure")}</h3>
      <p className="text-sm text-muted-foreground">
        {t("microvac.guardrails.configureHint")}
      </p>
      {grants.error ? (
        <QueryErrorState error={grants.error} action={t("microvac.guardrails.loadAgentsAction")} onRetry={view.retry} retrying={view.isFetching} />
      ) : !grants.data ? (
        <p className="text-sm text-muted-foreground">{t("microvac.guardrails.loadingAgents")}</p>
      ) : grants.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("microvac.guardrails.noAgent")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {grants.data.map((grant) => (
            <li key={grant.agentId} className="flex items-center justify-between gap-4 p-3 text-sm">
              <label className="flex min-w-0 items-center gap-2">
                <input
                  type="checkbox"
                  checked={grant.granted}
                  disabled={grant.implicit || toggle.isPending}
                  onChange={(event) => toggle.mutate({ agentId: grant.agentId, granted: event.target.checked })}
                />
                <span className="truncate">{grant.agentName}</span>
                <span className="truncate text-muted-foreground">{grant.companyName}</span>
              </label>
              {grant.implicit ? <Badge variant="outline">{t("microvac.guardrails.builtIn")}</Badge> : null}
            </li>
          ))}
        </ul>
      )}
      {toggle.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(toggle.error, { action: t("microvac.guardrails.permissionAction") }).body}
        </p>
      ) : null}
    </section>
  );
}

function PendingConfirmations() {
  const pending = useQuery({
    queryKey: guardrailQueryKeys.confirmations,
    queryFn: () => microvacConfigApi.confirmations("pending"),
    refetchInterval: 30_000,
  });
  const { t } = useTranslation();
  if (!pending.data || pending.data.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{t("microvac.guardrails.waiting")}</h3>
      <p className="text-sm text-muted-foreground">{t("microvac.guardrails.waitingHint")}</p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {pending.data.map((confirmation: MicrovacConfigConfirmation) => (
          <li key={confirmation.id} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <code className="break-all">{confirmation.key}</code>
              <Badge variant="outline">{confirmation.reason}</Badge>
            </div>
            <p className="break-all text-muted-foreground">
              {shown(confirmation.before)} → {shown(confirmation.value)}
            </p>
            <p className="text-xs text-muted-foreground">{t("microvac.guardrails.expires", { date: new Date(confirmation.expiresAt).toLocaleString() })}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Daneel() {
  const { t } = useTranslation();
  const company = useOptionalCompany();
  const companyId = company?.selectedCompanyId ?? null;
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: guardrailQueryKeys.daneel(companyId ?? ""),
    queryFn: () => microvacConfigApi.daneel(companyId!),
    enabled: Boolean(companyId),
  });
  const provision = useMutation({
    mutationFn: () => microvacConfigApi.provisionDaneel(companyId!),
    onSuccess: (next) => {
      queryClient.setQueryData(guardrailQueryKeys.daneel(companyId!), next);
      void queryClient.invalidateQueries({ queryKey: guardrailQueryKeys.grants });
    },
  });
  if (!companyId) return null;
  const data = status.data;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Daneel</h3>
      <p className="text-sm text-muted-foreground">
        {t("microvac.guardrails.daneelHint", { company: company?.selectedCompany?.name ?? t("microvac.guardrails.thisCompany") })}
      </p>
      {status.error ? <QueryErrorState error={status.error} action={t("microvac.guardrails.loadDaneelAction")} onRetry={() => void status.refetch()} /> : null}
      {data && !data.enabled ? (
        <p className="text-sm text-muted-foreground">{t("microvac.guardrails.daneelMissing")}</p>
      ) : null}
      {data?.enabled && data.agent ? (
        <ul className="space-y-1 text-sm">
          <li>
            {t("microvac.guardrails.agent")} <span className="font-medium">{data.agent.name}</span> <Badge variant="outline">{data.agent.status}</Badge>
          </li>
          <li>{t("microvac.guardrails.codeChangeAssignee", { name: data.codeChangeAssignee?.name ?? t("microvac.guardrails.nobody") })}</li>
          <li>
            {t("microvac.guardrails.reportTo")}{" "}
            {data.reportToSource === "setting" ? t("microvac.guardrails.reportToSetting") : t("microvac.guardrails.reportToDefault")}
          </li>
        </ul>
      ) : null}
      {data?.enabled && !data.agent ? (
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1 text-sm"
          disabled={provision.isPending}
          onClick={() => provision.mutate()}
        >
          {t("microvac.guardrails.addDaneel")}
        </button>
      ) : null}
      {provision.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(provision.error, { action: t("microvac.guardrails.addDaneelAction") }).body}
        </p>
      ) : null}
    </section>
  );
}

export function ConfigGuardrailsTab() {
  return (
    <div className="space-y-6">
      <Daneel />
      <PendingConfirmations />
      <DelegationMode />
      <Grants />
    </div>
  );
}
