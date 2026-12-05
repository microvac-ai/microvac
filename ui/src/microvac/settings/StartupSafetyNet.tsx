import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacStartupStatus } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacConfigApi } from "@/api/microvacConfig";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/queryKeys";
import { t, useTranslation } from "@/i18n";

/**
 * The startup safety net (ADR 0014, slice 5): after a config.json change the
 * server restarts, then waits for an instance admin to keep the new file;
 * otherwise the previous file comes back. Shown while that is in progress,
 * and after a restore or a failure.
 */

type Change = NonNullable<MicrovacStartupStatus["change"]>;

function summary(change: Change): string | null {
  const keys = change.keys.join(", ");
  const notKept = t("microvac.safetyNet.notKept");
  switch (change.phase) {
    case "restarting":
      return t("microvac.safetyNet.restarting", { keys });
    case "waiting": {
      if (!change.deadline) return t("microvac.safetyNet.waiting", { keys });
      const count = Math.max(0, Math.ceil((new Date(change.deadline).getTime() - Date.now()) / 60_000));
      return t("microvac.safetyNet.waitingWithin", { keys, count });
    }
    case "restoring":
      return t("microvac.safetyNet.restoring", { message: change.message ?? notKept });
    case "restored":
      return t("microvac.safetyNet.restored", { keys, message: change.message ?? notKept });
    case "failed":
      return t("microvac.safetyNet.failed", { keys, message: change.message ?? t("microvac.safetyNet.netFailed") });
    default:
      return null;
  }
}

export function StartupSafetyNet() {
  const { t } = useTranslation();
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
            {t("microvac.safetyNet.keep")}
          </Button>
          <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate("restore")}>
            {t("microvac.safetyNet.restore")}
          </Button>
        </div>
      ) : null}
      {decide.error ? (
        <p role="alert" className="text-destructive">
          {describeError(decide.error, { action: t("microvac.safetyNet.errorAction") }).body}
        </p>
      ) : null}
    </div>
  );
}
