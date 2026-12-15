/**
 * The Archify page (MON-1484, refaite en plugin fin par MON-1762): pick a
 * project workspace with a local git checkout, run Archify's own CLI
 * against it (no sandbox, see `server/src/services/archify-run.ts`), and
 * view the generated HTML diagram. A refused analysis (fail-closed, server
 * side) shows its machine reason as a clear user-facing error instead of a
 * silent failure or a fabricated success.
 */
import { useEffect, useState } from "react";
import { api, Badge, Button, cn, relativeTime, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";
import { useT } from "./i18n.js";
import type { ArchifyProject, ArchifyProjectWorkspace, ArchifyReport } from "./types.js";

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

function DiagramModal({ companyId, reportId, onClose }: { companyId: string; reportId: string; onClose: () => void }) {
  const t = useT();
  const query = useQuery<ArchifyReport>({
    queryKey: ["microvac-archify", "report", companyId, reportId],
    queryFn: () => api.get<ArchifyReport>(reportPath(companyId, reportId)),
  });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex h-[85vh] w-full max-w-5xl flex-col rounded-lg bg-background shadow-lg">
        <div className="flex items-center justify-between border-b border-border p-3">
          <h2 className="text-sm font-semibold">{t("page.title")}</h2>
          <Button size="sm" variant="secondary" onClick={onClose}>
            {t("page.close")}
          </Button>
        </div>
        <div className="flex-1 overflow-hidden">
          {query.isPending ? (
            <p className="p-4 text-sm text-muted-foreground">{t("page.diagramLoading")}</p>
          ) : query.error ? (
            <p role="alert" className="p-4 text-sm text-destructive">
              {t("page.diagramLoadError", { error: errorText(query.error) })}
            </p>
          ) : query.data?.html ? (
            <iframe title="archify-diagram" srcDoc={query.data.html} className="h-full w-full border-0" />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ReportRow({ companyId, report, onView }: { companyId: string; report: ArchifyReport; onView: (id: string) => void }) {
  const t = useT();
  return (
    <li data-archify-report={report.id} className="rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={report.ok ? "default" : "secondary"}>{report.ok ? t("page.statusOk") : t("page.statusRefused")}</Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(report.analyzedAt)}</span>
        <span className="font-mono text-xs text-muted-foreground">{report.archifyVersion}</span>
        {report.ok ? (
          <Button size="sm" variant="secondary" onClick={() => onView(report.id)}>
            {t("page.viewDiagram")}
          </Button>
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

export function ArchifyPage() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [viewingReportId, setViewingReportId] = useState<string | null>(null);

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
  const reportsQuery = useQuery<{ reports: ArchifyReport[] }>({
    queryKey: reportsKey(companyId),
    queryFn: () => api.get<{ reports: ArchifyReport[] }>(reportsPath(companyId!)),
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
              <ReportRow key={report.id} companyId={companyId} report={report} onView={setViewingReportId} />
            ))}
          </ul>
        )}
      </section>
      {viewingReportId ? (
        <DiagramModal companyId={companyId} reportId={viewingReportId} onClose={() => setViewingReportId(null)} />
      ) : null}
    </div>
  );
}
