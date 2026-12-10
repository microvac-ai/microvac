import { useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Folder, FolderOpen } from "lucide-react";
import type { Issue, Project } from "@paperclipai/shared";
import { issuesApi } from "@/api/issues";
import { queryKeys } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";
import { taskStatusIconProps } from "@/lib/task-status-presentation";
import { RecentTaskNavItem } from "./RecentTaskNavItem";
import { TruncatedText } from "./TruncatedText";
import { StatusIcon } from "./StatusIcon";
import { t as T } from "@/i18n";
import { ProjectPauseSidebarMarker } from "@/microvac/project-pause/ProjectPauseSidebarMarker";
import { isManuallyPaused } from "@/microvac/project-pause/state";

export function SidebarProjectTasks({ project, userId, renderRow, className, renderTask }: {
  project: Pick<Project, "id" | "companyId" | "name"> & Partial<Pick<Project, "pausedAt" | "pauseReason" | "resumeAt" | "pauseNote">>;
  userId?: string | null;
  renderRow: (toggle: ReactNode) => ReactNode;
  className?: string;
  renderTask?: (task: Issue) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  const { data: tasks, isPending, error } = useQuery({
    queryKey: [...queryKeys.issues.listByProject(project.companyId, project.id), "sidebar-tasks", userId ?? "__local_board__"],
    queryFn: ({ signal }) => issuesApi.list(project.companyId, {
      projectId: project.id, includeReadState: true, limit: 12, sortField: "updated", sortDir: "desc",
    }, { signal }),
    enabled: expanded,
  });
  const FolderIcon = expanded ? FolderOpen : Folder;
  const pauseFields = {
    pausedAt: project.pausedAt ?? null, pauseReason: project.pauseReason ?? null,
    resumeAt: project.resumeAt ?? null, pauseNote: project.pauseNote ?? null,
  };
  const paused = isManuallyPaused(pauseFields);
  return <div className="design-sidebar-primary">
    {renderRow(
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? contentId : undefined}
        onClick={() => setExpanded(previous => !previous)}
        className={cn("design-sidebar-item design-sidebar-project-toggle flex items-center gap-2.5 rounded-lg py-1.5 text-left font-medium focus-visible:outline-ring", className)}
      >
        <FolderIcon aria-hidden className={cn("size-4 shrink-0", paused && "opacity-60")} />
        <TruncatedText className={cn("min-w-0 flex-1 truncate", paused && "text-muted-foreground")}>{project.name}</TruncatedText>
        <ProjectPauseSidebarMarker project={pauseFields} />
      </button>
    )}
    {expanded && <div id={contentId} className="design-sidebar-primary ms-2">
      {isPending ? <p className="px-3 py-2 text-xs text-muted-foreground" role="status">{T("components.SidebarProjectTasks.loadingTasks")}</p>
        : error ? <p className="px-3 py-2 text-xs text-muted-foreground" role="alert">{T("components.SidebarProjectTasks.couldnTLoadTasks")}</p>
          : tasks?.length ? tasks.map(task => <div key={task.id}>{renderTask ? renderTask(task)
            : <RecentTaskNavItem className="design-sidebar-item" task={task} label={task.title} iconNode={<StatusIcon {...taskStatusIconProps(task)} />} />}</div>)
            : <p className="px-3 py-2 text-xs text-muted-foreground">{T("components.SidebarProjectTasks.noTasksYet")}</p>}
    </div>}
  </div>;
}
