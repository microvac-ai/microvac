import { t as T } from "@/i18n";
import { describeError } from "@/api/errors";
import { useQuery } from "@tanstack/react-query";
import { grokBotApi } from "@/api/grokBot";
import { Link } from "@/lib/router";
/** Reports observed Paperclip activity; this is not a provider availability indicator. */
export function GrokBotWorkSummary({ companyId, agentId }: { companyId: string; agentId: string }) {
  const state = useQuery({ queryKey: ["grok-binding", companyId, agentId], queryFn: ({ signal }) => grokBotApi.connection(companyId, agentId, signal), refetchInterval: 10000 });
  const data = state.data, binding = data?.binding, routine = binding?.routine;
  return <div className="space-y-2 text-sm">
    {state.error && <p role="alert" className="text-destructive">{T("components.GrokBotWorkSummary.connectionStatusCouldNot")} {describeError(state.error).body}</p>}
    <p>{data?.recoveryNeeded ? T("components.GrokBotWorkSummary.recoveryNeeded") : binding?.assignment?.status === "offered" ? T("components.GrokBotWorkSummary.awaitingAcknowledgement") : binding?.assignment ? T("components.GrokBotWorkSummary.workingInGrokBot") : routine?.verified ? T("components.GrokBotWorkSummary.noActiveProductWork", { product: "Paperclip" }) : T("components.GrokBotWorkSummary.connectionSetupIncomplete")}</p>
    {data?.currentTask && <Link className="underline" to={`/issues/${data.currentTask.id}`}>{data.currentTask.identifier}: {data.currentTask.title}</Link>}
    <p className="text-muted-foreground">{T("components.GrokBotWorkSummary.queuedTasks")} {data?.queuedTaskCount ?? T("components.GrokBotWorkSummary.checking")}</p>
    <p className="text-muted-foreground">{T("components.GrokBotWorkSummary.lastContact")} {routine?.lastContactAt ? new Date(routine.lastContactAt).toLocaleString() : T("components.GrokBotWorkSummary.notObserved")}</p>
    <p className="text-xs text-muted-foreground">{T("components.GrokBotWorkSummary.showsProductReportedActivity", { product: "Paperclip" })}</p>
  </div>;
}
