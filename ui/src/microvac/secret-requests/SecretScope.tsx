import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SecretAgentScope, SecretRequestScope, SecretRequestScopeKind } from "@paperclipai/shared";
import { agentsApi } from "@/api/agents";
import { api, ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Who receives a secret (ADR 0019): the requesting agent, every agent of the
 * company (later hires included) or a chosen list. Shared by the secret
 * request card and the Secrets page.
 */

export const SCOPE_LABELS: Record<SecretRequestScopeKind, string> = {
  requester: "Requesting agent only",
  all: "All agents",
  agents: "Chosen agents",
};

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
      <legend className="mb-1 text-xs font-medium text-muted-foreground">Who receives it</legend>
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
            {SCOPE_LABELS[kind]}
          </Button>
        ))}
      </div>
      {value.kind === "agents" ? (
        <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-border p-2">
          {agentsQuery.isLoading ? <p className="text-xs text-muted-foreground">Loading agents…</p> : null}
          {agentsQuery.error ? <p className="text-xs text-destructive">{apiErrorText(agentsQuery.error, "Agents could not be loaded.")}</p> : null}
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
    return <p className="text-sm text-destructive">{apiErrorText(scopesQuery.error, "The scope could not be loaded.")}</p>;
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
        <h3 className="text-sm font-medium text-foreground">Scope</h3>
        <p className="text-xs text-muted-foreground">
          {saved ? SCOPE_LABELS[saved.kind] : "Not managed by a scope yet: set one to give this secret to agents automatically."}
          {current?.envKey ? ` · ${current.envKey}` : ""}
        </p>
        {saved ? (
          <p className="text-xs text-muted-foreground">
            Added to each run of the agents in scope, unless an agent sets this variable itself.
          </p>
        ) : null}
      </div>
      <ScopePicker companyId={companyId} value={value} onChange={setDraft} kinds={kinds} disabled={save.isPending} />
      {save.error ? <p className="text-sm text-destructive">{apiErrorText(save.error, "The scope was not saved.")}</p> : null}
      {save.data?.conflictAgentIds.length ? (
        <p className="text-xs text-muted-foreground">
          {save.data.conflictAgentIds.length} agent(s) already set this variable and keep their own value.
        </p>
      ) : null}
      {draft ? (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>Cancel</Button>
          <Button type="button" size="sm" disabled={invalid || save.isPending} onClick={() => save.mutate(value)}>
            {save.isPending ? "Saving…" : "Save scope"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
