/**
 * The project page shortcut (MON-1803): in the project page's toolbar
 * (`paperclip.toolbarButton` kernel slot, project context), a link to the
 * full-screen page of the project's latest successful Floorplan map.
 * Nothing when the project has none, or outside a project page; nothing
 * either when the plugin is off, since then nothing occupies the slot.
 */
import { api, useQuery, useSelectedCompany } from "@microvac/ui";
import { useT } from "./i18n.js";
import { boardHref, reportRoute } from "./link.js";

/** The project page's toolbar context (`ui/src/pages/ProjectDetail.tsx`). */
interface ToolbarContext {
  companyId?: string | null;
  companyPrefix?: string | null;
  projectId?: string;
  entityType?: string;
}

interface LatestReport {
  report: { id: string } | null;
}

export function ProjectShortcut({ context }: { context?: unknown }) {
  const toolbar = (context ?? {}) as ToolbarContext;
  if (toolbar.entityType !== "project" || !toolbar.companyId || !toolbar.projectId) return null;
  return <LatestReportLink companyId={toolbar.companyId} projectId={toolbar.projectId} prefix={toolbar.companyPrefix} />;
}

function LatestReportLink({ companyId, projectId, prefix }: { companyId: string; projectId: string; prefix?: string | null }) {
  const t = useT();
  const { company } = useSelectedCompany();
  const query = useQuery<LatestReport>({
    queryKey: ["microvac-floorplan", "latest-report", companyId, projectId],
    queryFn: () => api.get<LatestReport>(`/companies/${companyId}/floorplan/latest-report?projectId=${encodeURIComponent(projectId)}`),
  });
  const report = query.data?.report;
  if (!report) return null;
  return (
    <a
      data-floorplan-project-shortcut={report.id}
      href={boardHref(prefix ?? company?.issuePrefix, reportRoute(report.id))}
      className="inline-flex items-center rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-accent"
    >
      {t("project.latestReport")}
    </a>
  );
}
