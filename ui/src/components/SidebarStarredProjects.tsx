import { useCallback, useMemo } from "react";
import { NavLink, useLocation } from "@/lib/router";
import { useQueries } from "@tanstack/react-query";
import { Lock, Loader2, LogOut, MoreHorizontal, Star } from "lucide-react";
import { useCompany } from "../context/CompanyContext";
import { useSidebar } from "../context/SidebarContext";
import { SIDEBAR_SCROLL_RESET_STATE } from "../lib/navigation-scroll";
import { cn, projectRouteRef } from "../lib/utils";
import {
  isStarred,
  starredResourceIds,
  useResourceMembershipMutation,
} from "../hooks/useResourceMemberships";
import { BudgetSidebarMarker } from "./BudgetSidebarMarker";
import { ProjectTile } from "./ProjectTile";
import { StarToggle } from "./StarToggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Project, ResourceMemberships } from "@paperclipai/shared";
import { companyProjectsQuery } from "@/lib/company-projects-query";
import { queryKeys } from "@/lib/queryKeys";
import { resourceMembershipsApi } from "@/api/resourceMemberships";
import { useAllCompaniesMode } from "@/microvac/all-companies/mode";
import { t as T } from "@/i18n";

// Sidebar star reveals with the row's own group, not the shared unnamed group.
const STAR_ROW_REVEAL =
  "opacity-0 transition-opacity group-hover/starred-project:opacity-100 group-focus-within/starred-project:opacity-100";

type StarredProjectRowProps = {
  activeProjectRef: string | null;
  companyPrefix: string | undefined;
  isMobile: boolean;
  project: Project;
  memberships: ResourceMemberships;
  setSidebarOpen: (open: boolean) => void;
};

function StarredProjectRow({
  activeProjectRef,
  companyPrefix,
  isMobile,
  project,
  memberships,
  setSidebarOpen,
}: StarredProjectRowProps) {
  const membershipMutation = useResourceMembershipMutation(project.companyId);
  const routeRef = projectRouteRef(project);
  const isActive = activeProjectRef === routeRef || activeProjectRef === project.id;
  const pending = membershipMutation.isPending
    && membershipMutation.variables?.resourceType === "project"
    && membershipMutation.variables.resourceId === project.id;
  const unstarPending = pending && membershipMutation.variables?.starred === false;
  const leavePending = pending && membershipMutation.variables?.state === "left";

  const unstar = useCallback(() => membershipMutation.mutate({
    resourceType: "project",
    resourceId: project.id,
    resourceName: project.name,
    starred: false,
  }), [membershipMutation, project]);
  const leave = useCallback(() => membershipMutation.mutate({
    resourceType: "project",
    resourceId: project.id,
    resourceName: project.name,
    state: "left",
  }), [membershipMutation, project]);

  return (
    <div className="group/starred-project relative flex items-center">
      <NavLink
        to={companyPrefix ? `/${companyPrefix}/projects/${routeRef}/issues` : `/projects/${routeRef}/issues`}
        state={SIDEBAR_SCROLL_RESET_STATE}
        onClick={() => {
          if (isMobile) setSidebarOpen(false);
        }}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2.5 mx-2 rounded-lg px-2 py-1.5 pointer-coarse:py-1 pr-8 text-(length:--text-compact) font-medium transition-colors",
          "pl-6",
          isActive
            ? "bg-sidebar-accent text-sidebar-accent-foreground"
            : "text-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
        )}
      >
        <ProjectTile color={project.color ?? null} icon={project.icon ?? null} size="xs" />
        <span className="flex-1 truncate">{project.name}</span>
        {project.visibility === "private" ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label={T("components.SidebarStarredProjects.privateProject")} /> : null}
        {project.pauseReason === "budget" ? (
          <BudgetSidebarMarker title={T("components.SidebarStarredProjects.projectPausedByBudget")} />
        ) : null}
      </NavLink>

      {!isMobile ? (
        <span className="absolute right-3 top-1/2 -translate-y-1/2">
          <StarToggle
            size="row"
            quiet
            starred={isStarred(memberships, "project", project.id)}
            pending={unstarPending}
            resourceName={project.name}
            onToggle={unstar}
            revealClassName={STAR_ROW_REVEAL}
          />
        </span>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className="absolute right-3 top-1/2 h-6 w-6 -translate-y-1/2 opacity-100"
              aria-label={T("components.SidebarStarredProjects.openActionsForName", { name: project.name })}
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => { if (!pending) unstar(); }} disabled={pending}>
              {unstarPending ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <Star className="size-4 fill-amber-500 text-amber-500" />}
              <span>{T("components.SidebarStarredProjects.removeFromStarred")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => { if (!pending) leave(); }} disabled={pending}>
              {leavePending ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <LogOut className="size-4" />}
              <span>{T("components.SidebarStarredProjects.leaveProject")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/**
 * Compact starred-project children rendered directly below the top-level
 * `Projects` nav row. In All companies mode, projects, memberships, links and
 * mutations remain scoped to each project's owning company. Archived projects
 * are never included; a stale star cannot resurrect a hidden project.
 */
export function SidebarStarredProjects() {
  const { companies, selectedCompanyId } = useCompany();
  const { isMobile, setSidebarOpen } = useSidebar();
  const location = useLocation();
  const allCompaniesMode = useAllCompaniesMode();

  const projectCompanyIds = useMemo(() => {
    if (allCompaniesMode) {
      return companies.filter((company) => company.status !== "archived").map((company) => company.id);
    }
    return selectedCompanyId ? [selectedCompanyId] : [];
  }, [allCompaniesMode, companies, selectedCompanyId]);
  const projectQueries = useQueries({
    queries: projectCompanyIds.map((companyId) => companyProjectsQuery(companyId)),
  });
  const membershipQueries = useQueries({
    queries: projectCompanyIds.map((companyId) => ({
      queryKey: queryKeys.resourceMemberships.mine(companyId),
      queryFn: () => resourceMembershipsApi.listMine(companyId),
      enabled: !!companyId,
    })),
  });
  const projectMatch = location.pathname.match(/^\/(?:[^/]+\/)?projects\/([^/]+)/);
  const activeProjectRef = projectMatch?.[1] ?? null;

  // A company's membership query can fail independently (access revoked, outage,
  // etc.); that must only hide that company's favorites, not every company's.
  const anyMembershipLoading = membershipQueries.length > 0
    && membershipQueries.some((query) => query.isSuccess === false && query.isError === false);

  const starredProjects = useMemo(() => {
    const projectsByCompany = new Map<string, Project[]>();
    projectQueries.forEach((query, index) => {
      const companyId = projectCompanyIds[index];
      projectsByCompany.set(companyId, (query.data ?? []) as Project[]);
    });
    return projectCompanyIds.flatMap((companyId, index) => {
      if (!membershipQueries[index]?.isSuccess) return [];
      const memberships = membershipQueries[index].data as ResourceMemberships;
      const starredIds = new Set(starredResourceIds(memberships, "project"));
      const byId = new Map((projectsByCompany.get(companyId) ?? []).map((project) => [project.id, project]));
      return [...starredIds]
        .map((id) => byId.get(id))
        .filter((project): project is Project => !!project)
        .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }))
        .map((project) => ({ project, memberships, companyId }));
    });
  }, [membershipQueries, projectCompanyIds, projectQueries]);

  // Don't render anything while every list is still loading — no skeleton flash in
  // the nav. Once at least one company has resolved (success or failure), render
  // whatever starred projects are available from the companies that did load.
  if (membershipQueries.length === 0 || anyMembershipLoading) return null;
  if (starredProjects.length === 0) return null;

  const companyPrefixById = new Map(companies.map((company) => [company.id, company.issuePrefix]));
  return (
    <div className="flex flex-col gap-0.5" aria-label={T("components.SidebarStarredProjects.starredProjects")}>
      {allCompaniesMode ? companies.map((company) => {
        const entries = starredProjects.filter((entry) => entry.companyId === company.id);
        if (entries.length === 0) return null;
        return (
          <section key={company.id} aria-label={company.name}>
            <h3 className="px-3 pb-0.5 pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{company.name}</h3>
            {entries.map(({ project, memberships }) => (
              <StarredProjectRow key={project.id} activeProjectRef={activeProjectRef} companyPrefix={companyPrefixById.get(project.companyId)} isMobile={isMobile} project={project} memberships={memberships} setSidebarOpen={setSidebarOpen} />
            ))}
          </section>
        );
      }) : starredProjects.map(({ project, memberships }) => (
        <StarredProjectRow key={project.id} activeProjectRef={activeProjectRef} companyPrefix={companyPrefixById.get(project.companyId)} isMobile={isMobile} project={project} memberships={memberships} setSidebarOpen={setSidebarOpen} />
      ))}
    </div>
  );
}
