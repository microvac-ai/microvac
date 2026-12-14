/**
 * The Archify page (MON-1484): a company's stored Archify analysis reports
 * with their provenance (commit, Archify version, analysis date), a button
 * to request a new analysis, and the distribution license notice. A refused
 * analysis (fail-closed, server side) shows its machine reason as a clear
 * user-facing error instead of a silent failure or a fabricated success.
 */
import { useState } from "react";
import { api, Badge, Button, cn, relativeTime, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";
import { useT } from "./i18n.js";
import type { ArchifyReport } from "./types.js";

const LICENSE_DOC_URL = "https://github.com/microvac-ai/microvac/blob/rc/doc/archify-distribution/README.md";

const reportsKey = (companyId: string | null) => ["microvac-archify", companyId] as const;
const reportsPath = (companyId: string) => `/companies/${companyId}/archify/reports`;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function ReportRow({ report }: { report: ArchifyReport }) {
  const t = useT();
  return (
    <li data-archify-report={report.id} className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={report.ok ? "default" : "secondary"}>{report.ok ? t("page.statusOk") : t("page.statusRefused")}</Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(report.analyzedAt)}</span>
        <span className="font-mono text-xs text-muted-foreground">{report.archifyVersion}</span>
      </div>
      <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">{t("page.repository")}</dt>
          <dd className="font-mono text-xs">{report.repository}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("page.commit")}</dt>
          <dd className="font-mono text-xs">{report.commitSha ?? t("page.commitUnknown")}</dd>
        </div>
      </dl>
      {!report.ok ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {t("page.refusalReason", { reason: report.refusalReason })}
        </p>
      ) : null}
    </li>
  );
}

export function ArchifyPage() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const query = useQuery<{ reports: ArchifyReport[] }>({
    queryKey: reportsKey(companyId),
    queryFn: () => api.get<{ reports: ArchifyReport[] }>(reportsPath(companyId!)),
    enabled: Boolean(companyId),
  });

  if (!companyId) return <p className="p-6 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;

  const runAnalysis = async () => {
    setRunning(true);
    setActionError(null);
    try {
      await api.post(reportsPath(companyId), {});
      await queryClient.invalidateQueries({ queryKey: reportsKey(companyId) });
      toast({ title: t("page.title"), tone: "success" });
    } catch (error) {
      // A 422 refusal (fail-closed) carries only a stable machine reason in
      // the response body (`ApiError.body`, `ui/src/api/api-error.ts`); the
      // server never sends the raw internal detail (MON-1690 review: it
      // routinely contains internal paths and infra topology). Fall back to
      // the thrown Error's own message for anything else.
      const refusal = (error as { body?: Partial<{ reason: string }> })?.body;
      const detail = refusal?.reason ?? errorText(error);
      setActionError(t("error.generic", { error: detail }));
      toast({ title: t("error.title"), body: detail, tone: "error" });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">{t("page.title")}</h1>
        <Button size="sm" disabled={running} onClick={runAnalysis}>
          {running ? t("page.running") : t("page.runAnalysis")}
        </Button>
      </div>
      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}
      <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-2 text-sm font-semibold">{t("page.licenses.title")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("page.licenses.summary")}{" "}
          <a href={LICENSE_DOC_URL} target="_blank" rel="noreferrer" className={cn("underline")}>
            {t("page.licenses.link")}
          </a>
        </p>
      </section>
      <section className="rounded-lg border border-border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold">{t("page.provenance")}</h2>
        {query.isPending ? (
          <p className="text-sm text-muted-foreground">{t("page.loading")}</p>
        ) : query.error ? (
          <p role="alert" className="text-sm text-destructive">
            {t("page.loadError", { error: errorText(query.error) })}
          </p>
        ) : !query.data?.reports.length ? (
          <p className="text-sm text-muted-foreground">{t("page.empty")}</p>
        ) : (
          <ul className="space-y-2">
            {query.data.reports.map((report) => (
              <ReportRow key={report.id} report={report} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
