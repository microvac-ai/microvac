import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MICROVAC_DELEGATION_MODES, type MicrovacConfigConfirmation, type MicrovacDelegationMode } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacConfigApi } from "@/api/microvacConfig";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Badge } from "@/components/ui/badge";

/**
 * The guardrails of the config tools (ADR 0014): the delegation mode, the
 * agents holding Configure Microvac (granted here, by a human only) and the
 * changes waiting for a human answer.
 */

export const guardrailQueryKeys = {
  delegationMode: ["microvac", "config", "delegation-mode"] as const,
  grants: ["microvac", "config", "grants"] as const,
  confirmations: ["microvac", "config", "confirmations", "pending"] as const,
};

export const DELEGATION_MODE_KEY = "microvac.delegationMode";

const MODE_LABELS: Record<MicrovacDelegationMode, string> = {
  confirm: "Confirm every write (default)",
  refuse: "Refuse and point to the admin",
  execute: "Execute like a direct request",
};

function shown(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value ?? null);
}

function DelegationMode() {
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
      <h3 className="text-sm font-medium">Delegation mode</h3>
      <p className="text-sm text-muted-foreground">
        What happens to a request that does not come straight from you: an issue assigned or commented by an agent, a run
        you did not wake.
      </p>
      <select
        aria-label="Delegation mode"
        className="rounded-md border border-border bg-background px-2 py-1 text-sm"
        value={mode.data ?? "confirm"}
        disabled={!mode.data || save.isPending}
        onChange={(event) => save.mutate(event.target.value as MicrovacDelegationMode)}
      >
        {MICROVAC_DELEGATION_MODES.map((value) => (
          <option key={value} value={value}>
            {MODE_LABELS[value]}
          </option>
        ))}
      </select>
      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(save.error, { action: "change the delegation mode" }).body}
        </p>
      ) : null}
    </section>
  );
}

function Grants() {
  const queryClient = useQueryClient();
  const grants = useQuery({ queryKey: guardrailQueryKeys.grants, queryFn: () => microvacConfigApi.grants() });
  const view = useQueryView(grants);
  const toggle = useMutation({
    mutationFn: ({ agentId, granted }: { agentId: string; granted: boolean }) => microvacConfigApi.setGrant(agentId, granted),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: guardrailQueryKeys.grants }),
  });
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Configure Microvac</h3>
      <p className="text-sm text-muted-foreground">
        Agents allowed to read and change the configuration. Risky and delegated changes still wait for your answer.
      </p>
      {grants.error ? (
        <QueryErrorState error={grants.error} action="load the agents" onRetry={view.retry} retrying={view.isFetching} />
      ) : !grants.data ? (
        <p className="text-sm text-muted-foreground">Loading agents…</p>
      ) : grants.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No agent yet.</p>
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
              {grant.implicit ? <Badge variant="outline">built in</Badge> : null}
            </li>
          ))}
        </ul>
      )}
      {toggle.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(toggle.error, { action: "change the permission" }).body}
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
  if (!pending.data || pending.data.length === 0) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">Waiting for your answer</h3>
      <p className="text-sm text-muted-foreground">Answer each change on the card of its issue.</p>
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
            <p className="text-xs text-muted-foreground">Expires {new Date(confirmation.expiresAt).toLocaleString()}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ConfigGuardrailsTab() {
  return (
    <div className="space-y-6">
      <PendingConfirmations />
      <DelegationMode />
      <Grants />
    </div>
  );
}
