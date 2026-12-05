import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SecretAgentScope, SecretRequestScope, SecretRequestScopeKind } from "@paperclipai/shared";
import { agentsApi } from "@/api/agents";
import { api, ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { queryKeys } from "@/lib/queryKeys";
import { t, useTranslation } from "@/i18n";

/**
 * Who receives a secret (ADR 0019): the requesting agent, every agent of the
 * company (later hires included) or a chosen list. Shared by the secret
 * request card and the Secrets page.
 */

export function scopeLabel(kind: SecretRequestScopeKind): string {
  switch (kind) {
    case "requester": return t("microvac.secretScope.requester");
    case "all": return t("microvac.secretScope.all");
    case "agents": return t("microvac.secretScope.agents");
    default: return kind;
  }
}

export function secretScopesKey(companyId: string) {
  return ["microvac", "secret-scopes", companyId] as const;
}

export function fetchSecretScopes(companyId: string) {
  return api.get<SecretAgentScope[]>(`/microvac/companies/${companyId}/secret-scopes`);
}

export function apiErrorText(error: unknown, fallback: string) {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : fallback;
}

export function ScopePicker({
  companyId,
  value,
  onChange,
  kinds = ["requester", "all", "agents"],
  disabled,
}: {
  companyId: string;
  value: SecretRequestScope;
  onChange: (scope: SecretRequestScope) => void;
  kinds?: SecretRequestScopeKind[];
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    staleTime: 30_000,
    enabled: value.kind === "agents",
  });
  const agents = useMemo(
    () => (agentsQuery.data ?? []).filter((agent) => agent.status !== "terminated"),
    [agentsQuery.data],
  );
  const chosen = value.kind === "agents" ? value.agentIds : [];

  return (
    <fieldset className="grid gap-2" disabled={disabled} data-slot="secret-scope-picker">
      <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("microvac.secretScope.whoReceives")}</legend>
      <div className="flex flex-wrap gap-2" role="radiogroup">
        {kinds.map((kind) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            variant={value.kind === kind ? "default" : "outline"}
            role="radio"
            aria-checked={value.kind === kind}
            onClick={() => onChange(kind === "agents" ? { kind, agentIds: chosen } : { kind })}
          >
            {scopeLabel(kind)}
          </Button>
        ))}
      </div>
      {value.kind === "agents" ? (
        <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-border p-2">
          {agentsQuery.isLoading ? <p className="text-xs text-muted-foreground">{t("microvac.guardrails.loadingAgents")}</p> : null}
          {agentsQuery.error ? <p className="text-xs text-destructive">{apiErrorText(agentsQuery.error, t("microvac.secretScope.agentsError"))}</p> : null}
          {agents.map((agent) => {
            const checked = chosen.includes(agent.id);
            return (
              <label key={agent.id} className="flex min-h-9 items-center gap-2 text-sm">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(next) => onChange({
                    kind: "agents",
                    agentIds: next ? [...chosen, agent.id] : chosen.filter((id) => id !== agent.id),
                  })}
                />
                <span className="truncate">{agent.name}</span>
              </label>
            );
          })}
        </div>
      ) : null}
    </fieldset>
  );
}

/** Secrets page: the scope of one company secret, editable. */
export function SecretScopeSection({ companyId, secretId }: { companyId: string; secretId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const scopesQuery = useQuery({ queryKey: secretScopesKey(companyId), queryFn: () => fetchSecretScopes(companyId) });
  const current = scopesQuery.data?.find((row) => row.secretId === secretId) ?? null;
  const [draft, setDraft] = useState<SecretRequestScope | null>(null);
  const save = useMutation({
    mutationFn: (scope: SecretRequestScope) =>
      api.put<SecretAgentScope & { conflictAgentIds: string[] }>(`/microvac/companies/${companyId}/secret-scopes/${secretId}`, { scope }),
    onSuccess: async () => {
      setDraft(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: secretScopesKey(companyId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.agents.list(companyId) }),
      ]);
    },
  });

  if (scopesQuery.isLoading) return null;
  if (scopesQuery.error) {
    return <p className="text-sm text-destructive">{apiErrorText(scopesQuery.error, t("microvac.secretScope.loadError"))}</p>;
  }
  const saved: SecretRequestScope | null = current?.scope === "agents"
    ? { kind: "agents", agentIds: current.agentIds }
    : current?.scope ? { kind: current.scope } as SecretRequestScope : null;
  const value = draft ?? saved ?? { kind: "agents", agentIds: current?.agentIds ?? [] };
  const kinds: SecretRequestScopeKind[] = current?.scope === "requester" ? ["requester", "all", "agents"] : ["all", "agents"];
  const invalid = value.kind === "agents" && value.agentIds.length === 0;

  return (
    <section className="grid gap-3" data-slot="secret-scope">
      <div className="grid gap-1">
        <h3 className="text-sm font-medium text-foreground">{t("microvac.secretScope.title")}</h3>
        <p className="text-xs text-muted-foreground">
          {saved ? scopeLabel(saved.kind) : t("microvac.secretScope.unmanaged")}
          {current?.envKey ? ` · ${current.envKey}` : ""}
        </p>
        {saved ? (
          <p className="text-xs text-muted-foreground">
            {t("microvac.secretScope.hint")}
          </p>
        ) : null}
      </div>
      <ScopePicker companyId={companyId} value={value} onChange={setDraft} kinds={kinds} disabled={save.isPending} />
      {save.error ? <p className="text-sm text-destructive">{apiErrorText(save.error, t("microvac.secretScope.saveError"))}</p> : null}
      {save.data?.conflictAgentIds.length ? (
        <p className="text-xs text-muted-foreground">
          {t("microvac.secretScope.conflicts", { count: save.data.conflictAgentIds.length })}
        </p>
      ) : null}
      {draft ? (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>{t("microvac.common.cancel")}</Button>
          <Button type="button" size="sm" disabled={invalid || save.isPending} onClick={() => save.mutate(value)}>
            {save.isPending ? t("microvac.common.saving") : t("microvac.secretScope.save")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
