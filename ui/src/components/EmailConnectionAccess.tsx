import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Agent } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { toolsApi } from "@/api/tools";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { queryKeys } from "@/lib/queryKeys";
import { AgentMultiSelect } from "@/components/AgentMultiSelect";
import { RadioCardGroup } from "@/components/ui/radio-card";
import { t as T } from "@/i18n";

export function EmailConnectionAccess({
  companyId,
  connectionId,
  agents,
}: {
  companyId: string;
  connectionId: string;
  agents: Agent[];
}) {
  const cache = useQueryClient();
  const grants = useQuery({
    queryKey: queryKeys.tools.connectionGrants(connectionId),
    queryFn: () => toolsApi.listConnectionGrants(connectionId),
  });
  const installs = useQuery({
    queryKey: queryKeys.tools.connectionInstalls(connectionId),
    queryFn: () => toolsApi.getConnectionInstalls(connectionId),
  });
  const save = useMutation({
    mutationFn: (
      next: Array<{ targetType: "company" | "agent"; targetId: string }>,
    ) => toolsApi.putConnectionInstalls(connectionId, next),
    onSuccess: () => {
      void cache.invalidateQueries({
        queryKey: queryKeys.tools.connectionInstalls(connectionId),
      });
    },
  });
  const grantsView = useQueryView(grants);
  const installsView = useQueryView(installs);
  const failedView = [grantsView, installsView].find((view) => view.kind === "error");
  if (failedView)
    return (
      <QueryErrorState
        error={failedView.error}
        action={T("components.EmailConnectionAccess.loadConnectionAccess")}
        onRetry={failedView.retry}
        retrying={failedView.isFetching}
      />
    );
  if (grants.isLoading || installs.isLoading || grantsView.kind === "reconnecting" || installsView.kind === "reconnecting")
    return <p className="text-sm text-muted-foreground">{T("components.EmailConnectionAccess.loadingAccess")}</p>;
  const active = grants.data?.grants.filter((g) => g.status === "active") ?? [];
  const everyone = active.some((g) => g.kind === "organization");
  const personal = active.find((g) => g.kind === "user");
  const humanLabel = everyone
    ? T("components.EmailConnectionAccess.anyHumanInThe")
    : personal
      ? personal.subjectUserId === grants.data?.currentUserId
        ? T("components.EmailConnectionAccess.justMe")
        : T("components.EmailConnectionAccess.onlyTheCredentialOwner")
      : T("components.EmailConnectionAccess.accessRevoked");
  const allAgents =
    installs.data?.installs.some((i) => i.targetType === "company") ?? false;
  const selected = new Set(
    installs.data?.installs
      .filter((i) => i.targetType === "agent")
      .map((i) => i.targetId),
  );
  const disabled = !grants.data?.capabilities.canConfigure || save.isPending;
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          {T("components.EmailConnectionAccess.whichHumansCanUse")}
        </h2>
        <p className="text-sm">{humanLabel}</p>
      </section>
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">
          {T("components.EmailConnectionAccess.whichAgentsCanUse")}
        </h2>
        <RadioCardGroup
          ariaLabel={T("components.EmailConnectionAccess.whichAgentsCanUse")}
          value={allAgents ? "all" : "selected"}
          disabled={disabled}
          className="sm:grid-cols-2"
          options={[
            { value: "selected", title: T("components.EmailConnectionAccess.justAgentsIPick") },
            { value: "all", title: T("components.EmailConnectionAccess.anyAgent") },
          ]}
          onValueChange={(value) =>
            save.mutate(
              value === "all"
                ? [{ targetType: "company", targetId: companyId }]
                : Array.from(selected, (targetId) => ({
                    targetType: "agent",
                    targetId,
                  })),
            )
          }
        />
        {!allAgents && (
          <AgentMultiSelect
            agents={agents.filter((a) => a.status !== "terminated")}
            selectedAgentIds={selected}
            disabled={disabled}
            onSave={(ids) =>
              save.mutate(
                Array.from(ids, (targetId) => ({
                  targetType: "agent",
                  targetId,
                })),
              )
            }
          />
        )}
        <p className="text-xs text-muted-foreground">
          {T("components.EmailConnectionAccess.removingAnAssignedAgent")}
        </p>
        {save.error && (
          <p role="alert" className="text-sm text-destructive">
            {describeError(save.error).body}
          </p>
        )}
      </section>
    </div>
  );
}
