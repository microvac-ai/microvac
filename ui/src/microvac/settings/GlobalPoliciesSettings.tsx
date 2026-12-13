import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient, useInfiniteQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import type { MicrovacGlobalPolicy, MicrovacGlobalPolicyChange } from "@paperclipai/shared";
import { microvacGlobalPoliciesApi } from "@/api/microvacGlobalPolicies";
import { ApiError } from "@/api/client";
import { describeError } from "@/api/errors";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { queryKeys } from "@/lib/queryKeys";

/**
 * Settings > Global policies (MON-1692, following MON-1611/MON-1656): the
 * instance admin lists every Microvac global policy, switches it on or off,
 * and reads the journal of past switches. Reuses the server's revision
 * check (409 global_policies_revision_mismatch) by reloading the list on
 * conflict rather than racing a stale write.
 */

const CHANGES_PAGE_SIZE = 50;

/** Rough token weight (chars/4), same approximation the prompt budget uses elsewhere. */
function tokenWeight(text: string): number {
  return Math.ceil(text.length / 4);
}

function formatActor(actor: { type: "user" | "agent"; id: string }): string {
  return actor.type === "agent" ? `agent ${actor.id}` : `user ${actor.id}`;
}

function PolicyRow({
  policy,
  pending,
  onToggle,
}: {
  policy: MicrovacGlobalPolicy;
  pending: boolean;
  onToggle: (enabled: boolean) => void;
}) {
  const weight = tokenWeight(policy.instructions);
  return (
    <Card className="block space-y-3 bg-transparent p-5" data-testid={`global-policy-${policy.id}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">{policy.title}</h3>
            <Badge variant={policy.enforcement === "server" ? "default" : "outline"}>
              {policy.enforcement === "server" ? "Server-enforced" : "Guidance only"}
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">~{weight} tokens</span>
          </div>
          <p className="max-w-2xl whitespace-pre-wrap text-sm text-muted-foreground">{policy.instructions}</p>
          <p className="text-xs text-muted-foreground">
            {policy.changedAt
              ? `Last switched ${new Date(policy.changedAt).toLocaleString()} by ${formatActor(policy.changedBy!)}`
              : "Never switched; using its default."}
          </p>
        </div>
        <ToggleSwitch
          checked={policy.enabled}
          onCheckedChange={onToggle}
          disabled={pending}
          aria-label={`Turn ${policy.enabled ? "off" : "on"} ${policy.title}`}
        />
      </div>
    </Card>
  );
}

function PoliciesTab() {
  const queryClient = useQueryClient();
  const policiesQuery = useQuery({ queryKey: queryKeys.instance.globalPolicies, queryFn: () => microvacGlobalPoliciesApi.list() });
  const view = useQueryView(policiesQuery);

  const switchMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      microvacGlobalPoliciesApi.switch(id, { enabled, expectedRevision: policiesQuery.data?.revision }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.globalPolicies }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.globalPolicyChanges }),
      ]);
    },
    onError: async (error) => {
      // The server refuses a switch decided on a stale revision (409
      // global_policies_revision_mismatch): reload the list so the next
      // attempt starts from the current state instead of racing it again.
      const isRevisionConflict =
        error instanceof ApiError
        && typeof error.body === "object" && error.body !== null
        && (error.body as { code?: string }).code === "global_policies_revision_mismatch";
      if (isRevisionConflict) await queryClient.invalidateQueries({ queryKey: queryKeys.instance.globalPolicies });
    },
  });

  if (policiesQuery.error) {
    return (
      <QueryErrorState size="page" error={policiesQuery.error} action="load the global policies" onRetry={view.retry} retrying={view.isFetching} />
    );
  }
  if (!policiesQuery.data) return <p className="text-sm text-muted-foreground">Loading policies…</p>;

  const totalWeight = policiesQuery.data.policies.reduce((sum, policy) => sum + tokenWeight(policy.instructions), 0);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Instructions of every enabled policy are prepended to every agent run's prompt, in this order. Total weight: ~{totalWeight} tokens.
      </p>
      {switchMutation.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(switchMutation.error, { action: "switch the policy" }).body}
        </p>
      ) : null}
      {policiesQuery.data.policies.length === 0 ? (
        <p className="text-sm text-muted-foreground">No global policy is registered.</p>
      ) : (
        <div className="space-y-3">
          {policiesQuery.data.policies.map((policy) => (
            <PolicyRow
              key={policy.id}
              policy={policy}
              pending={switchMutation.isPending && switchMutation.variables?.id === policy.id}
              onToggle={(enabled) => switchMutation.mutate({ id: policy.id, enabled })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function changeLabel(change: MicrovacGlobalPolicyChange): string {
  return `${change.previousEnabled ? "on" : "off"} → ${change.enabled ? "on" : "off"}`;
}

function ChangesTab() {
  const changesQuery = useInfiniteQuery({
    queryKey: queryKeys.instance.globalPolicyChanges,
    queryFn: ({ pageParam }: { pageParam: number | undefined }) =>
      microvacGlobalPoliciesApi.changes({ limit: CHANGES_PAGE_SIZE, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage) =>
      lastPage.changes.length < CHANGES_PAGE_SIZE ? undefined : lastPage.changes[lastPage.changes.length - 1]?.number,
  });
  const view = useQueryView(changesQuery);
  const items = useMemo(() => changesQuery.data?.pages.flatMap((page) => page.changes) ?? [], [changesQuery.data]);

  if (changesQuery.error) {
    return (
      <QueryErrorState size="page" error={changesQuery.error} action="load the policy changes" onRetry={view.retry} retrying={view.isFetching} />
    );
  }
  if (!changesQuery.data) return <p className="text-sm text-muted-foreground">Loading changes…</p>;
  if (items.length === 0) return <p className="text-sm text-muted-foreground">No global policy was switched yet.</p>;

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-md border border-border" aria-label="Global policy changes">
        {items.map((change) => (
          <li key={change.number} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">#{change.number}</span>
              <code className="break-all">{change.policyId}</code>
              <Badge variant="outline">{changeLabel(change)}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {new Date(change.at).toLocaleString()} · {formatActor(change.actor)}
            </p>
          </li>
        ))}
      </ul>
      {changesQuery.hasNextPage ? (
        <Button variant="outline" size="sm" disabled={changesQuery.isFetchingNextPage} onClick={() => changesQuery.fetchNextPage()}>
          {changesQuery.isFetchingNextPage ? "Loading…" : "Load older changes"}
        </Button>
      ) : null}
    </div>
  );
}

export function GlobalPoliciesSettings() {
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const tab = requestedTab === "changes" ? "changes" : "policies";
  const setTab = (next: string) => setSearchParams(next === "policies" ? {} : { tab: next }, { replace: true });

  useEffect(() => {
    setBreadcrumbs([{ label: "Settings", href: "/company/settings" }, { label: "Global policies" }]);
  }, [setBreadcrumbs]);

  return (
    <div className="max-w-4xl space-y-8">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-muted-foreground" />
          <h1 className="text-lg font-semibold">Global policies</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Instance-wide rules applied to every agent of every company. A server-enforced policy also refuses the
          forbidden action; a guidance-only policy is prompt text only.
        </p>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="policies">Policies</TabsTrigger>
          <TabsTrigger value="changes">Changes</TabsTrigger>
        </TabsList>
        <TabsContent value="policies" className="space-y-4">
          <PoliciesTab />
        </TabsContent>
        <TabsContent value="changes" className="space-y-4">
          <ChangesTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
