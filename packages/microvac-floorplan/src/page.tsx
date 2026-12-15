/**
 * The Floorplan page (MON-1763): pick a project, run the real Floorplan
 * tool on it (server-side, `triggerFloorplanGeneration`), and show the
 * self-contained HTML map it produced plus its provenance (commit,
 * Floorplan version, generation date). A refused run (fail-closed, server
 * side) shows its machine reason as a clear user-facing error instead of a
 * silent failure or a fabricated success. Calqued on `microvac-archify`'s
 * page, with a project selector added since Floorplan reports are
 * project-scoped (one map per project's repo), not company-wide.
 */
import { useState } from "react";
import { api, Badge, Button, cn, relativeTime, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";
import { useT } from "./i18n.js";
import type { FloorplanProjectOption, FloorplanReport } from "./types.js";

const projectsPath = (companyId: string) => `/companies/${companyId}/projects`;
const reportsPath = (companyId: string, projectId: string) => `/companies/${companyId}/floorplan/reports?projectId=${encodeURIComponent(projectId)}`;
const generatePath = (companyId: string) => `/companies/${companyId}/floorplan/reports`;

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function ReportCard({ report }: { report: FloorplanReport }) {
  const t = useT();
  return (
    <div data-floorplan-report={report.id} className="space-y-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={report.ok ? "default" : "secondary"}>{report.ok ? t("page.statusOk") : t("page.statusRefused")}</Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(report.generatedAt)}</span>
        <span className="font-mono text-xs text-muted-foreground">{report.floorplanVersion}</span>
      </div>
      <dl className="grid gap-1 text-sm sm:grid-cols-2">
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
        <p role="alert" className="text-sm text-destructive">
          {t("page.refusalReason", { reason: report.refusalReason })}
        </p>
      ) : report.findings?.html ? (
        <div>
          <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{t("page.map")}</h3>
          <iframe
            title={t("page.map")}
            data-floorplan-map={report.id}
            srcDoc={report.findings.html}
            sandbox="allow-scripts"
            className="h-[70vh] w-full rounded-md border border-border"
          />
        </div>
      ) : null}
    </div>
  );
}

export function FloorplanPage() {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [projectId, setProjectId] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const projectsQuery = useQuery<FloorplanProjectOption[]>({
    queryKey: ["microvac-floorplan-projects", companyId],
    queryFn: () => api.get<FloorplanProjectOption[]>(projectsPath(companyId!)),
    enabled: Boolean(companyId),
  });

  const reportsKey = ["microvac-floorplan-reports", companyId, projectId] as const;
  const reportsQuery = useQuery<{ reports: FloorplanReport[] }>({
    queryKey: reportsKey,
    queryFn: () => api.get<{ reports: FloorplanReport[] }>(reportsPath(companyId!, projectId)),
    enabled: Boolean(companyId) && Boolean(projectId),
  });

  if (!companyId) return <p className="p-6 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;

  const runFloorplan = async () => {
    if (!projectId) return;
    setRunning(true);
    setActionError(null);
    try {
      await api.post(generatePath(companyId), { projectId });
      await queryClient.invalidateQueries({ queryKey: reportsKey });
      toast({ title: t("page.title"), tone: "success" });
    } catch (error) {
      // A 422 refusal (fail-closed) carries only a stable machine reason in
      // the response body (`ApiError.body`), same contract as Archify
      // (MON-1690 review: the raw detail routinely contains internal paths).
      const refusal = (error as { body?: Partial<{ reason: string }> })?.body;
      const detail = refusal?.reason ?? errorText(error);
      setActionError(t("error.generic", { error: detail }));
      toast({ title: t("error.title"), body: detail, tone: "error" });
    } finally {
      setRunning(false);
    }
  };

  const reports = reportsQuery.data?.reports ?? [];

  return (
    <div className="space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">{t("page.title")}</h1>
        <div className="flex items-center gap-2">
          <select
            aria-label={t("page.projectLabel")}
            className="rounded-md border border-border bg-background px-2 py-1 text-sm"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">{t("page.selectProject")}</option>
            {(projectsQuery.data ?? []).map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <Button size="sm" disabled={running || !projectId} onClick={runFloorplan}>
            {running ? t("page.running") : t("page.runFloorplan")}
          </Button>
        </div>
      </div>
      {actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      ) : null}
      {projectsQuery.isPending ? (
        <p className="text-sm text-muted-foreground">{t("page.loadingProjects")}</p>
      ) : projectsQuery.error ? (
        <p role="alert" className="text-sm text-destructive">
          {t("page.loadProjectsError", { error: errorText(projectsQuery.error) })}
        </p>
      ) : !projectsQuery.data?.length ? (
        <p className="text-sm text-muted-foreground">{t("page.noProjects")}</p>
      ) : null}
      <section className={cn("rounded-lg border border-border bg-card p-4")}>
        <h2 className="mb-3 text-sm font-semibold">{t("page.provenance")}</h2>
        {!projectId ? (
          <p className="text-sm text-muted-foreground">{t("page.selectProjectPrompt")}</p>
        ) : reportsQuery.isPending ? (
          <p className="text-sm text-muted-foreground">{t("page.loading")}</p>
        ) : reportsQuery.error ? (
          <p role="alert" className="text-sm text-destructive">
            {t("page.loadError", { error: errorText(reportsQuery.error) })}
          </p>
        ) : !reports.length ? (
          <p className="text-sm text-muted-foreground">{t("page.empty")}</p>
        ) : (
          <div className="space-y-3">
            {reports.map((report) => (
              <ReportCard key={report.id} report={report} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
