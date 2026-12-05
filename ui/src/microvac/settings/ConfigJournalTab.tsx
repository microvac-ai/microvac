import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacConfigChange } from "@paperclipai/shared";
import { describeError } from "@/api/errors";
import { microvacConfigApi } from "@/api/microvacConfig";
import { QueryErrorState, useQueryView } from "@/components/QueryView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/queryKeys";
import { t, useTranslation } from "@/i18n";
import { StartupSafetyNet } from "./StartupSafetyNet";

/**
 * The configuration journal (ADR 0013): every change to instance settings
 * and plugin configs, by whom, with its before and after values, and an undo.
 */

function shown(value: unknown): string {
  if (value === null || value === undefined) return "—";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function actorLabel(change: MicrovacConfigChange): string {
  switch (change.actor.type) {
    case "agent":
      return t("microvac.journal.actor.agent");
    case "mcp":
      return t("microvac.journal.actor.mcp");
    case "system":
      return "Microvac";
    default:
      return t("microvac.journal.actor.board");
  }
}

export function ConfigJournalTab() {
  return (
    <div className="space-y-3">
      <StartupSafetyNet />
      <ConfigJournalList />
    </div>
  );
}

function ConfigJournalList() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const journal = useQuery({ queryKey: queryKeys.instance.configJournal, queryFn: () => microvacConfigApi.journal() });
  const view = useQueryView(journal);
  const undo = useMutation({
    mutationFn: (change: number) => microvacConfigApi.undo(change),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.configJournal }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.cordisPlugins }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.generalSettings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.instance.experimentalSettings }),
      ]);
    },
  });

  if (journal.error) {
    return (
      <QueryErrorState error={journal.error} action={t("microvac.journal.loadAction")} onRetry={view.retry} retrying={view.isFetching} />
    );
  }
  if (!journal.data) return <p className="text-sm text-muted-foreground">{t("microvac.journal.loading")}</p>;
  if (journal.data.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("microvac.journal.empty")}</p>;
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {t("microvac.journal.intro")}
      </p>
      {undo.error ? (
        <p role="alert" className="text-sm text-destructive">
          {describeError(undo.error, { action: t("microvac.journal.undoAction") }).body}
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-md border border-border">
        {journal.data.map((change) => (
          <li key={change.number} className="flex items-start justify-between gap-4 p-3 text-sm">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">#{change.number}</span>
                <code className="break-all">{change.key}</code>
                {change.undoOf !== null ? <Badge variant="outline">{t("microvac.journal.undoOf", { number: change.undoOf })}</Badge> : null}
              </div>
              <p className="break-all text-muted-foreground">
                {change.secretChange
                  ? t("microvac.journal.secret", { change: change.secretChange })
                  : `${shown(change.before)} → ${shown(change.after)}`}
              </p>
              <p className="text-xs text-muted-foreground">
                {new Date(change.at).toLocaleString()} · {actorLabel(change)}
                {change.origin === "delegated" ? ` · ${t("microvac.journal.delegated")}` : ""}
              </p>
            </div>
            {change.undoable ? (
              <Button
                size="sm"
                variant="outline"
                disabled={undo.isPending}
                onClick={() => undo.mutate(change.number)}
              >
                {t("microvac.journal.undo")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
