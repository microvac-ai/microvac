import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacStartupStatus } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacConfigApi } from "@/api/microvacConfig";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/queryKeys";

/**
 * The startup safety net (ADR 0014, slice 5): after a config.json change the
 * server restarts, then waits for an instance admin to keep the new file;
 * otherwise the previous file comes back. Shown while that is in progress,
 * and after a restore or a failure.
 */

type Change = NonNullable<MicrovacStartupStatus["change"]>;

function minutesLeft(deadline: string | null): string {
  if (!deadline) return "";
  const minutes = Math.max(0, Math.ceil((new Date(deadline).getTime() - Date.now()) / 60_000));
  return ` within ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function summary(change: Change): string | null {
  const keys = change.keys.join(", ");
  switch (change.phase) {
    case "restarting":
      return `Microvac is restarting to apply ${keys}.`;
    case "waiting":
      return `Microvac restarted with ${keys}. Keep the change${minutesLeft(change.deadline)}, or the previous config.json comes back.`;
    case "restoring":
      return `Restoring the previous config.json: ${change.message ?? "the change was not kept"}.`;
    case "restored":
      return `The previous config.json is back (${keys}): ${change.message ?? "the change was not kept"}.`;
    case "failed":
      return `The config.json change (${keys}) needs attention: ${change.message ?? "the safety net failed"}.`;
    default:
      return null;
  }
}

export function StartupSafetyNet() {
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: queryKeys.instance.configStartup,
    queryFn: () => microvacConfigApi.startup(),
    refetchInterval: (query) => {
      const phase = query.state.data?.change?.phase;
      return phase === "restarting" || phase === "waiting" || phase === "restoring" ? 5000 : false;
    },
  });
  const decide = useMutation({
    mutationFn: (decision: "keep" | "restore") => microvacConfigApi.decideStartup(decision),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKeys.instance.configStartup, next);
      void queryClient.invalidateQueries({ queryKey: queryKeys.instance.configJournal });
    },
  });
  const change = status.data?.change;
  if (!change) return null;
  const text = summary(change);
  if (!text) return null;
  const alert = change.phase === "failed" || change.phase === "restored";
  return (
    <div
      role={alert ? "alert" : "status"}
      className={`space-y-2 rounded-md border p-3 text-sm ${alert ? "border-destructive text-destructive" : "border-border"}`}
    >
      <p>{text}</p>
      {change.phase === "waiting" ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate("keep")}>
            Keep the change
          </Button>
          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate("restore")}>
            Restore the previous file
          </Button>
        </div>
      ) : null}
      {decide.error ? (
        <p role="alert" className="text-destructive">
          {describeError(decide.error, { action: "answer the safety net" }).body}
        </p>
      ) : null}
    </div>
  );
}
