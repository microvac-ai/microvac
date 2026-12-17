/**
 * The Floorplan page (MON-1763): pick a project, run the real Floorplan
 * tool on it (server-side, `triggerFloorplanGeneration`), and show the
 * self-contained HTML map it produced plus its provenance (commit,
 * Floorplan version, generation date). A refused run (fail-closed, server
 * side) shows its machine reason as a clear user-facing error instead of a
 * silent failure or a fabricated success. Calqued on `microvac-archify`'s
 * page, with a project selector added since Floorplan reports are
 * project-scoped (one map per project's repo), not company-wide. A map
 * opens on its own full-screen board page (`/floorplan/reports/:reportId`,
 * MON-1803), in the same `allow-scripts` sandbox.
 */
import { useMemo, useState } from "react";
import { api, Badge, Button, cn, Link, relativeTime, useBreadcrumbs, useQuery, useQueryClient, useSelectedCompany, useToast } from "@microvac/ui";
import { useT } from "./i18n.js";
import { NewTabLink, reportRoute, useRouteReportId } from "./link.js";
import type { FloorplanProjectOption, FloorplanReport } from "./types.js";

const projectsPath = (companyId: string) => `/companies/${companyId}/projects`;
const reportsPath = (companyId: string, projectId: string) => `/companies/${companyId}/floorplan/reports?projectId=${encodeURIComponent(projectId)}`;
const generatePath = (companyId: string) => `/companies/${companyId}/floorplan/reports`;
const reportPath = (companyId: string, reportId: string) => `/companies/${companyId}/floorplan/reports/${encodeURIComponent(reportId)}`;
const LIST_ROUTE = "/floorplan";

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Hides, inside the generated map, what the board already provides or what
 * cannot work in the sandbox (MON-1914): the project heading and description
 * over the canvas (`#context`), and the « Ask » box, which needs the Claude
 * Code CLI beside a local `floorplan/serve.mjs` and stays unavailable here
 * (`#ask`). The map keeps the whole frame.
 */
const MAP_CHROME_CSS = "<style data-microvac-floorplan>#context,#ask{display:none!important}</style>";

/** The report's HTML with the board-side chrome overrides appended (last rule wins). */
export function mapDocument(html: string): string {
  const close = html.lastIndexOf("</head>");
  return close === -1 ? `${MAP_CHROME_CSS}${html}` : `${html.slice(0, close)}${MAP_CHROME_CSS}${html.slice(close)}`;
}

/** The short repository name of a clone URL or path (`microvac` for `https://github.com/microvac-ai/microvac.git`). */
export function repositoryName(repository: string): string {
  const last = repository.replace(/[\\/]+$/, "").split(/[\\/:]/).pop() ?? repository;
  return last.replace(/\.git$/, "") || repository;
}

/**
 * One map on its own board page (MON-1803): the map fills the whole content
 * area beside the usual sidebar (MON-1914: no page padding, no bar of its
 * own). The way back and the report's provenance sit in the board's top bar
 * trail. A refused report shows its reason.
 */
function ReportView({ reportId }: { reportId: string }) {
  const t = useT();
  const { companyId } = useSelectedCompany();
  const query = useQuery<FloorplanReport>({
    queryKey: ["microvac-floorplan-report", companyId, reportId],
    queryFn: () => api.get<FloorplanReport>(reportPath(companyId!, reportId)),
    enabled: Boolean(companyId),
  });
  const report = query.data;
  const html = report?.findings?.html;
  const srcDoc = useMemo(() => (html ? mapDocument(html) : undefined), [html]);
  useBreadcrumbs([
    { label: t("page.title"), href: LIST_ROUTE },
    ...(report
      ? [
          {
            label: [
              repositoryName(report.repository),
              report.commitSha ? report.commitSha.slice(0, 12) : t("page.commitUnknown"),
              report.floorplanVersion,
              relativeTime(report.generatedAt),
            ].join(" · "),
          },
        ]
      : []),
  ]);
  if (!companyId) return <p className="p-6 text-sm text-muted-foreground">{t("page.selectCompany")}</p>;
  return (
    <div
      data-floorplan-report-view={reportId}
      data-board-fullbleed=""
      // calc(100dvh-7rem) is a mobile-only fallback (MON-1829); desktop fills
      // `main`'s real height (OrgChart.tsx pattern) instead of guessing it.
      className="flex h-[calc(100dvh-7rem)] min-h-(--sz-420px) flex-col md:h-full md:min-h-0"
    >
      {query.isPending ? (
        <p className="p-6 text-sm text-muted-foreground">{t("page.mapLoading")}</p>
      ) : query.error ? (
        <p role="alert" className="p-6 text-sm text-destructive">
          {t("page.mapLoadError", { error: errorText(query.error) })}
        </p>
      ) : report && !report.ok ? (
        <p role="alert" className="p-6 text-sm text-destructive">
          {t("page.refusalReason", { reason: report.refusalReason })}
        </p>
      ) : srcDoc ? (
        <iframe
          title={t("page.map")}
          data-floorplan-map={report!.id}
          srcDoc={srcDoc}
          // Opaque origin: never add allow-same-origin, or the generated HTML
          // could reach the board's cookies, storage and API with the session.
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
          className="block min-h-0 w-full flex-1 border-0"
        />
      ) : null}
    </div>
  );
}

function ReportCard({ report }: { report: FloorplanReport }) {
  const t = useT();
  return (
    <div data-floorplan-report={report.id} className="space-y-3 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={report.ok ? "default" : "secondary"}>{report.ok ? t("page.statusOk") : t("page.statusRefused")}</Badge>
        <span className="text-xs text-muted-foreground">{relativeTime(report.generatedAt)}</span>
        <span className="font-mono text-xs text-muted-foreground">{report.floorplanVersion}</span>
        {report.ok ? (
          <span className="inline-flex items-center gap-1">
            <Link
              data-floorplan-view-report={report.id}
              to={reportRoute(report.id)}
              className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent"
            >
              {t("page.viewMap")}
            </Link>
            <NewTabLink to={reportRoute(report.id)} label={t("page.openNewTab")} className="text-muted-foreground hover:text-foreground" />
          </span>
        ) : null}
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
      ) : null}
    </div>
  );
}

/**
 * The `floorplan` page slot: the report list, or one map full screen when
 * the route names it (`/floorplan/reports/:reportId`, MON-1803).
 */
export function FloorplanPage() {
  const reportId = useRouteReportId();
  return reportId ? <ReportView reportId={reportId} /> : <ReportList />;
}

function ReportList() {
  const t = useT();
  useBreadcrumbs([{ label: t("page.title") }]);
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
