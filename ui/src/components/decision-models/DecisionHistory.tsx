import { useQuery } from "@tanstack/react-query";
import type { DecisionHistoryEntry } from "@paperclipai/shared";
import { decisionModelsApi } from "@/api/decision-models";
import { Link } from "@/lib/router";
import { formatDateTime, formatTokens, formatDetailedCents } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ANALYTICS_MASK_CLASS } from "@/lib/analytics/privacy";
import { t as T } from "@/i18n";

export function DecisionHistoryTable({ entries, fastResponse = false, fastResponsesEnabled = true }: { entries: (DecisionHistoryEntry & { publicationStatus?: string; connectionName?: string | null })[]; fastResponse?: boolean; fastResponsesEnabled?: boolean }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">{fastResponse ? T("components.decisionModels.DecisionHistory.noFastResponsesIn") : T("components.decisionModels.DecisionHistory.noDecisionRequestsIn")} <Link to={fastResponse && !fastResponsesEnabled ? "/company/settings/instance/experimental" : "/company/settings/connections"} className="underline underline-offset-4">{fastResponse ? fastResponsesEnabled ? T("components.decisionModels.DecisionHistory.configureFastResponse") : T("components.decisionModels.DecisionHistory.enableExperimentalFastResponses") : T("components.decisionModels.DecisionHistory.configureADecisionModel")}</Link> {T("components.decisionModels.DecisionHistory.toRunATest")}</p>;
  return <div className="space-y-3">
    <p className="text-xs text-muted-foreground">{T("components.decisionModels.DecisionHistory.recentRequestsInputsAre")}</p>
    <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={fastResponse ? T("components.decisionModels.DecisionHistory.fastResponses") : T("components.decisionModels.DecisionHistory.decisionRequests")}>
      <thead><tr className="border-b border-border text-muted-foreground">{["When / feature", "Responsible", "Task", ...(fastResponse ? ["Connection"] : []), "Model", "Status", "Duration", "Tokens in / out", "Cost"].map(label => <th key={label} className="px-3 py-2 text-left font-medium">{label}</th>)}</tr></thead>
      <tbody>{entries.map(row => <tr key={row.id} className="border-b border-border last:border-0">
        <td className="px-3 py-3"><div className="whitespace-nowrap">{formatDateTime(row.startedAt)}</div><div className="text-xs text-muted-foreground">{row.feature === "settings.test" ? T("components.decisionModels.DecisionHistory.setupTest") : row.feature}</div></td>
        <td className="px-3 py-3">{row.actorType === "system" ? T("components.decisionModels.DecisionHistory.productServices", { product: "Paperclip" }) : row.userName ?? (row.responsibleUserId === "local-board" ? T("components.decisionModels.DecisionHistory.board") : T("components.decisionModels.DecisionHistory.formerUser"))}</td>
        <td className="px-3 py-3">{row.issueId ? <Link className="underline underline-offset-4" to={`/issues/${row.issueIdentifier ?? row.issueId}`}>{row.issueIdentifier ?? T("components.decisionModels.DecisionHistory.viewTask")}</Link> : "—"}</td>
        {fastResponse && <td className={`px-3 py-3 ${ANALYTICS_MASK_CLASS}`}>{row.connectionName ?? (row.connectionId ? T("components.decisionModels.DecisionHistory.removedConnection") : "—")}</td>}
        <td className="px-3 py-3 font-mono text-xs">{row.model}</td>
        <td className="px-3 py-3"><div>{row.status === "succeeded" ? T("components.decisionModels.DecisionHistory.succeeded") : row.status === "running" ? T("components.decisionModels.DecisionHistory.running") : row.status === "unknown" ? T("components.decisionModels.DecisionHistory.unresolved") : row.status === "skipped" ? T("components.decisionModels.DecisionHistory.skipped") : row.status === "pending" ? T("components.decisionModels.DecisionHistory.pending") : T("components.decisionModels.DecisionHistory.failed")}</div>{row.publicationStatus && <div className="text-xs text-muted-foreground">{row.publicationStatus}</div>}{row.errorCode && <div className="text-xs text-muted-foreground">{row.errorCode.replaceAll("_", " ")}</div>}</td>
        <td className="px-3 py-3 font-mono">{row.durationMs === null ? "—" : `${(row.durationMs / 1000).toFixed(1)}s`}</td>
        <td className="whitespace-nowrap px-3 py-3 font-mono">{row.inputTokens === null ? "—" : formatTokens(row.inputTokens)} / {row.outputTokens === null ? "—" : formatTokens(row.outputTokens)}</td>
        <td className="px-3 py-3 font-mono"><div>{row.costCents === null ? T("components.decisionModels.DecisionHistory.unknown") : formatDetailedCents(row.costCents)}</div>{row.costStatus !== "unpriced" && row.costStatus && <span className="text-xs text-muted-foreground">{row.costStatus === "estimated" ? T("components.decisionModels.DecisionHistory.estimated") : T("components.decisionModels.DecisionHistory.reported")}</span>}</td>
      </tr>)}</tbody>
    </table></div>
  </div>;
}
export function DecisionHistory({ companyId, from, to }: { companyId: string; from?: string | null; to?: string | null }) {
  const query = useQuery({ queryKey: ["decision-history", companyId, from, to], queryFn: () => decisionModelsApi.history(companyId, from, to), refetchInterval: q => q.state.data?.some(row => row.status === "running") ? 5000 : false });
  if (query.isPending) return <p className="text-sm text-muted-foreground">{T("components.decisionModels.DecisionHistory.loadingDecisionRequests")}</p>;
  if (query.error) return <div role="alert" className="space-y-2"><p className="text-sm text-destructive">{T("components.decisionModels.DecisionHistory.couldNotLoadDecision")}</p><Button variant="outline" onClick={() => void query.refetch()}>{T("components.decisionModels.DecisionHistory.tryAgain")}</Button></div>;
  return <DecisionHistoryTable entries={query.data ?? []} />;
}
