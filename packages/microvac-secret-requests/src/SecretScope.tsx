import { useMemo } from "react";
import { Button, Checkbox, api, ApiError, queryKeys, useQuery } from "@microvac/ui";
import type { SecretAgentScope, SecretRequestScope, SecretRequestScopeKind, Agent } from "@paperclipai/shared";
import { useT } from "./i18n.js";

/**
 * Who receives a secret (ADR 0019): the requesting agent, every agent of the
 * company (later hires included) or a chosen list.
 *
 * This is a plugin-local copy of the picker the host's Secrets page also
 * draws (`ui/src/microvac/secret-requests/SecretScope.tsx`, which stays in
 * core because it also owns `SecretScopeSection`, a host page section with
 * no dependency on this plugin). Both copies read and write the same
 * `secretScopesKey(companyId)` query key, so a write from either refreshes
 * the other's cached view.
 */

export function scopeLabel(kind: SecretRequestScopeKind, t: ReturnType<typeof useT>): string {
  switch (kind) {
    case "requester": return t("scope.requester");
    case "all": return t("scope.all");
    case "agents": return t("scope.agents");
    default: return kind;
  }
}

export function secretScopesKey(companyId: string) {
  return ["microvac", "secret-scopes", companyId] as const;
}

export function apiErrorText(error: unknown, fallback: string) {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : fallback;
}

export function ScopePicker({
  companyId,
  value,
  onChange,
  disabled,
}: {
  companyId: string;
  value: SecretRequestScope;
  onChange: (scope: SecretRequestScope) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const kinds: SecretRequestScopeKind[] = ["requester", "all", "agents"];
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => api.get<Agent[]>(`/companies/${companyId}/agents`),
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
      <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("scope.whoReceives")}</legend>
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
            {scopeLabel(kind, t)}
          </Button>
        ))}
      </div>
      {value.kind === "agents" ? (
        <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-border p-2">
          {agentsQuery.isLoading ? <p className="text-xs text-muted-foreground">{t("scope.loadingAgents")}</p> : null}
          {agentsQuery.error ? <p className="text-xs text-destructive">{apiErrorText(agentsQuery.error, t("scope.agentsError"))}</p> : null}
          {agents.map((agent) => {
            const checked = chosen.includes(agent.id);
            return (
              <label key={agent.id} className="flex min-h-9 items-center gap-2 text-sm">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(next: boolean) => onChange({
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
