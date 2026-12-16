/**
 * The Archify page (MON-1484, refaite en plugin fin par MON-1762): pick a
 * project workspace with a local git checkout, run Archify's own CLI
 * against it (no sandbox, see `server/src/services/archify-run.ts`), and
 * view the generated HTML diagram on its own full-screen board page
 * (`/archify/reports/:reportId`, MON-1803). A refused analysis (fail-closed, server
 * side) shows its machine reason as a clear user-facing error instead of a
 * silent failure or a fabricated success.
 */
import { useEffect, useState } from "react";
import { api, Badge, Button, cn, Link, relativeTime, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";
import { useT } from "./i18n.js";
import { NewTabLink, reportRoute, useRouteReportId } from "./link.js";
import type { ArchifyProject, ArchifyProjectWorkspace, ArchifyReport, ArchifyReportSummary } from "./types.js";

const LICENSE_DOC_URL = "https://github.com/microvac-ai/microvac/blob/rc/server/doc/archify-distribution/README.md";

const reportsKey = (companyId: string | null) => ["microvac-archify", "reports", companyId] as const;
const reportsPath = (companyId: string) => `/companies/${companyId}/archify/reports`;
const reportPath = (companyId: string, reportId: string) => `/companies/${companyId}/archify/reports/${reportId}`;
const projectsKey = (companyId: string | null) => ["microvac-archify", "projects", companyId] as const;
const projectsPath = (companyId: string) => `/companies/${companyId}/projects`;
const workspacesKey = (projectId: string | null) => ["microvac-archify", "workspaces", projectId] as const;
const workspacesPath = (projectId: string) => `/projects/${projectId}/workspaces`;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

const LIST_ROUTE = "/archify";

/**
 * One report on its own board page (MON-1803): the diagram fills the content
 * area beside the usual sidebar, under a thin bar with the way back, the
 * report's provenance and a new tab link. A refused report shows its reason.
 */
function ReportView({ reportId }: { reportId: string }) {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const query = useQuery<ArchifyReport>({
    queryKey: ["microvac-archify", "report", companyId, reportId],
    queryFn: () => api.get<ArchifyReport>(reportPath(companyId!, reportId)),
    enabled: Boolean(companyId),
  });
  if (!companyId) return <p className="p-6 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;
  const report = query.data;
  return (
    <div
      data-archify-report-view={reportId}
      // calc(100dvh-7rem) is a mobile-only fallback (MON-1829); desktop fills
      // `main`'s real height (OrgChart.tsx pattern) instead of guessing it.
      className="flex h-[calc(100dvh-7rem)] min-h-(--sz-420px) flex-col gap-2 md:h-full md:min-h-0"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <Link data-archify-back="" to={LIST_ROUTE} className="font-medium text-foreground underline">
          {t("page.backToList")}
        </Link>
        {report ? (
          <>
            <span className="font-mono">{report.repository}</span>
            <span className="font-mono">{report.commitSha ? report.commitSha.slice(0, 12) : t("page.commitUnknown")}</span>
            <span className="font-mono">{report.archifyVersion}</span>
            <span>{relativeTime(report.analyzedAt)}</span>
          </>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1">
          <NewTabLink to={reportRoute(reportId)} label={t("page.openNewTab")} className="text-foreground" />
        </span>
      </div>
      {query.isPending ? (
        <p className="text-sm text-muted-foreground">{t("page.diagramLoading")}</p>
      ) : query.error ? (
        <p role="alert" className="text-sm text-destructive">
          {t("page.diagramLoadError", { error: errorText(query.error) })}
        </p>
      ) : report && !report.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {t("page.refusalReason", { reason: report.refusalReason })}
        </p>
      ) : report?.html ? (
        <iframe
          title="archify-diagram"
          srcDoc={report.html}
          // Opaque origin: never add allow-same-origin, or the generated HTML
          // could reach the board's cookies, storage and API with the session.
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
          className="min-h-0 w-full flex-1 rounded-md border border-border"
        />
      ) : null}
    </div>
  );
}

function ReportRow({ report }: { report: ArchifyReportSummary }) {
  const t = useT();
  return (
    <li data-archify-report={report.id} className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={report.ok ? "default" : "secondary"}>{report.ok ? t("page.statusOk") : t("page.statusRefused")}</Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(report.analyzedAt)}</span>
        <span className="font-mono text-xs text-muted-foreground">{report.archifyVersion}</span>
        {report.ok ? (
          <span className="inline-flex items-center gap-1">
            <Link
              data-archify-view-report={report.id}
              to={reportRoute(report.id)}
              className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent"
            >
              {t("page.viewDiagram")}
            </Link>
            <NewTabLink to={reportRoute(report.id)} label={t("page.openNewTab")} className="text-muted-foreground hover:text-foreground" />
          </span>
        ) : null}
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

/**
 * The `archify` page slot: the report list, or one report full screen when
 * the route names it (`/archify/reports/:reportId`, MON-1803).
 */
export function ArchifyPage() {
  const reportId = useRouteReportId();
  return reportId ? <ReportView reportId={reportId} /> : <ReportList />;
}

function ReportList() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const projectsQuery = useQuery<ArchifyProject[]>({
    queryKey: projectsKey(companyId),
    queryFn: () => api.get<ArchifyProject[]>(projectsPath(companyId!)),
    enabled: Boolean(companyId),
  });
  const workspacesQuery = useQuery<ArchifyProjectWorkspace[]>({
    queryKey: workspacesKey(projectId),
    queryFn: () => api.get<ArchifyProjectWorkspace[]>(workspacesPath(projectId!)),
    enabled: Boolean(projectId),
  });
  const reportsQuery = useQuery<{ reports: ArchifyReportSummary[] }>({
    queryKey: reportsKey(companyId),
    queryFn: () => api.get<{ reports: ArchifyReportSummary[] }>(reportsPath(companyId!)),
    enabled: Boolean(companyId),
  });

  useEffect(() => {
    setWorkspaceId(null);
  }, [projectId]);
  useEffect(() => {
    const first = workspacesQuery.data?.find((workspace) => workspace.cwd);
    if (first) setWorkspaceId(first.id);
  }, [workspacesQuery.data]);

  if (!companyId) return <p className="p-6 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;

  const workspacesWithCheckout = workspacesQuery.data?.filter((workspace) => workspace.cwd) ?? [];

  const runAnalysis = async () => {
    if (!workspaceId) return;
    setRunning(true);
    setActionError(null);
    try {
      await api.post(reportsPath(companyId), { projectWorkspaceId: workspaceId });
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">{t("page.title")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t("page.project")}
            className="rounded-md border border-border bg-background px-2 py-1 text-sm"
            value={projectId ?? ""}
            onChange={(event) => setProjectId(event.target.value || null)}
          >
            <option value="">{t("page.selectProject")}</option>
            {(projectsQuery.data ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          {projectId ? (
            <select
              aria-label={t("page.workspace")}
              className="rounded-md border border-border bg-background px-2 py-1 text-sm"
              value={workspaceId ?? ""}
              onChange={(event) => setWorkspaceId(event.target.value || null)}
            >
              <option value="">{t("page.selectWorkspace")}</option>
              {workspacesWithCheckout.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          ) : null}
          <Button size="sm" disabled={running || !workspaceId} onClick={runAnalysis}>
            {running ? t("page.running") : t("page.runAnalysis")}
          </Button>
        </div>
      </div>
      {projectId && !workspacesQuery.isPending && workspacesWithCheckout.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("page.noWorkspace")}</p>
      ) : null}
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
        {reportsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">{t("page.loading")}</p>
        ) : reportsQuery.error ? (
          <p role="alert" className="text-sm text-destructive">
            {t("page.loadError", { error: errorText(reportsQuery.error) })}
          </p>
        ) : !reportsQuery.data?.reports.length ? (
          <p className="text-sm text-muted-foreground">{t("page.empty")}</p>
        ) : (
          <ul className="space-y-2">
            {reportsQuery.data.reports.map((report) => (
              <ReportRow key={report.id} report={report} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
