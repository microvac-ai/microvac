import { t as T } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentDetail as AgentDetailRecord, BudgetOverview, BudgetPolicySummary } from "@paperclipai/shared";
import { budgetsApi } from "../api/budgets";
import { costsApi } from "../api/costs";
import { BudgetIncidentCard } from "../components/BudgetIncidentCard";
import { BudgetPolicyCard } from "../components/BudgetPolicyCard";
import { QuotaBudgetCard } from "../components/QuotaBudgetCard";
import { PageSkeleton } from "../components/PageSkeleton";
import { queryKeys } from "../lib/queryKeys";
import { QUOTA_BUDGET_WINDOW_KINDS, providerForAdapterType, quotaWindowReading } from "../lib/quota-budget";

type BudgetAgent = Pick<
  AgentDetailRecord,
  "id" | "name" | "status" | "pauseReason" | "budgetMonthlyCents" | "spentMonthlyCents" | "adapterType"
>;

export function agentBudgetSummary(overview: BudgetOverview | undefined, agent: BudgetAgent, companyId: string): BudgetPolicySummary {
  const matched = overview?.policies.find((policy) => policy.scopeType === "agent" && policy.scopeId === agent.id);
  if (matched) return matched;
  const amount = agent.budgetMonthlyCents ?? 0;
  const observed = agent.spentMonthlyCents ?? 0;
  return {
    policyId: "",
    companyId,
    scopeType: "agent",
    scopeId: agent.id,
    scopeName: agent.name,
    metric: "billed_cents",
    windowKind: "calendar_month_utc",
    amount,
    unpricedEventCount: 0,
    pendingRunCount: 0,
    unpricedUsagePolicy: "block",
    observedAmount: observed,
    remainingAmount: Math.max(0, amount - observed),
    utilizationPercent: amount > 0 ? Number(((observed / amount) * 100).toFixed(2)) : 0,
    warnPercent: 80,
    hardStopEnabled: true,
    notifyEnabled: true,
    isActive: amount > 0,
    status: amount > 0 && observed >= amount ? "hard_stop" : "ok",
    paused: agent.status === "paused",
    pauseReason: agent.pauseReason ?? null,
    windowStart: new Date(),
    windowEnd: new Date(),
  };
}

export function AgentBudgetsPanel({ agent, companyId }: { agent: BudgetAgent; companyId: string }) {
  const queryClient = useQueryClient();
  const overview = useQuery({
    queryKey: queryKeys.budgets.overview(companyId),
    queryFn: () => budgetsApi.overview(companyId),
    refetchInterval: 30_000,
    staleTime: 5_000,
  });
  const summary = agentBudgetSummary(overview.data, agent, companyId);
  const incidents = (overview.data?.activeIncidents ?? []).filter(
    (incident) => incident.scopeType === "agent" && incident.scopeId === agent.id,
  );
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.budgets.overview(companyId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.agents.detail(agent.id) });
    queryClient.invalidateQueries({ queryKey: queryKeys.agents.list(companyId) });
  };
  const policy = useMutation({
    mutationFn: (changes: { amount?: number; reservationCents?: string; unpricedUsagePolicy?: "block" | "allow" }) =>
      budgetsApi.upsertPolicy(companyId, {
        scopeType: "agent",
        scopeId: agent.id,
        metric: summary.metric,
        windowKind: summary.windowKind,
        ...changes,
      }),
    onSuccess: invalidate,
  });
  const quotaWindows = useQuery({
    queryKey: queryKeys.usageQuotaWindows(companyId),
    queryFn: () => costsApi.quotaWindows(companyId),
    refetchInterval: 300_000,
    staleTime: 5_000,
  });
  const provider = providerForAdapterType(agent.adapterType);
  const quotaPolicy = useMutation({
    mutationFn: (input: { windowKind: (typeof QUOTA_BUDGET_WINDOW_KINDS)[number]; amount: number }) =>
      budgetsApi.upsertPolicy(companyId, {
        scopeType: "agent",
        scopeId: agent.id,
        metric: "quota_percent",
        windowKind: input.windowKind,
        amount: input.amount,
      }),
    onSuccess: invalidate,
  });
  const incident = useMutation({
    mutationFn: (input: { incidentId: string; action: "keep_paused" | "raise_budget_and_resume"; amount?: number }) =>
      budgetsApi.resolveIncident(companyId, input.incidentId, input),
    onSuccess: invalidate,
  });

  if (overview.isLoading) return <PageSkeleton variant="costs" />;
  return (
    <div className="space-y-4">
      {overview.error && !overview.data ? (
        <p role="alert" className="text-sm text-destructive">{T("pages.AgentBudgetsPanel.budgetDataCouldNot")}</p>
      ) : null}
      {policy.error ? (
        <p role="alert" className="text-sm text-destructive">{T("pages.AgentBudgetsPanel.couldNotUpdateName", { name: agent.name })}</p>
      ) : null}
      {incidents.map((entry) => (
        <div key={entry.id} className="space-y-2">
          <BudgetIncidentCard
            incident={entry}
            isMutating={incident.isPending}
            onKeepPaused={() => incident.mutate({ incidentId: entry.id, action: "keep_paused" })}
            onRaiseAndResume={(amount) => incident.mutate({ incidentId: entry.id, action: "raise_budget_and_resume", amount })}
          />
          {incident.error && incident.variables?.incidentId === entry.id ? (
            <p role="alert" className="text-sm text-destructive">
              {incident.variables.action === "keep_paused" ? T("pages.AgentBudgetsPanel.couldNotKeepThis") : T("pages.AgentBudgetsPanel.couldNotRaiseThe")}{" "}
              {incident.error instanceof Error && incident.error.message ? incident.error.message : T("pages.AgentBudgetsPanel.tryAgain")}
            </p>
          ) : null}
        </div>
      ))}
      <BudgetPolicyCard
        summary={summary}
        isSaving={policy.isPending}
        onSave={(amount) => policy.mutate({ amount })}
        onReservationChange={(reservationCents) => policy.mutate({ reservationCents })}
        onUnpricedUsagePolicyChange={(unpricedUsagePolicy) => policy.mutate({ unpricedUsagePolicy })}
      />
      <div className="space-y-3">
        <div>
          <h3 className="text-base font-semibold">{T("pages.AgentBudgetsPanel.quotaBudgets")}</h3>
          <p className="text-sm text-muted-foreground">{T("pages.AgentBudgetsPanel.quotaBudgetsDescription")}</p>
        </div>
        {quotaPolicy.error ? (
          <p role="alert" className="text-sm text-destructive">{T("pages.AgentBudgetsPanel.couldNotUpdateQuotaThreshold")}</p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          {QUOTA_BUDGET_WINDOW_KINDS.map((windowKind) => {
            const companyPolicy = overview.data?.policies.find(
              (p) => p.scopeType === "company" && p.metric === "quota_percent" && p.windowKind === windowKind,
            );
            const agentPolicy = overview.data?.policies.find(
              (p) => p.scopeType === "agent" && p.scopeId === agent.id && p.metric === "quota_percent" && p.windowKind === windowKind,
            );
            const reading = quotaWindowReading(windowKind, quotaWindows.data, provider);
            return (
              <QuotaBudgetCard
                key={windowKind}
                windowKind={windowKind}
                scopeType="agent"
                amount={agentPolicy?.amount ?? null}
                isOverride={Boolean(agentPolicy)}
                companyDefault={companyPolicy?.amount ?? null}
                currentPercent={reading?.percent ?? null}
                nextResetAt={reading?.resetsAt ?? null}
                quotaAvailable={reading !== null}
                isSaving={quotaPolicy.isPending && quotaPolicy.variables?.windowKind === windowKind}
                onSave={(amount) => quotaPolicy.mutate({ windowKind, amount })}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
