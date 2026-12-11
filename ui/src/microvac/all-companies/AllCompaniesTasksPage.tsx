import { useMemo, useState } from "react";
import { queryOptions, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { ListChecks, SearchX } from "lucide-react";
import type { Agent, Issue, Project } from "@paperclipai/shared";
import { accessApi } from "@/api/access";
import { agentsApi } from "@/api/agents";
import { issuesApi } from "@/api/issues";
import { projectsApi } from "@/api/projects";
import { EmptyState } from "@/components/EmptyState";
import { KanbanBoard } from "@/components/KanbanBoard";
import { TaskList, type TaskListItem } from "@/components/TaskList";
import { TaskListToolbar } from "@/components/TaskListToolbar";
import { Button } from "@/components/ui/button";
import { useCompany } from "@/context/CompanyContext";
import { useDialogActions } from "@/context/DialogContext";
import { useResolvedViewerId } from "@/hooks/useResolvedViewerId";
import { useTaskListCollection } from "@/hooks/useTaskListCollection";
import { formatUserLabel } from "@/lib/assignees";
import { buildCompanyUserProfileMap } from "@/lib/company-members";
import { queryKeys } from "@/lib/queryKeys";
import { taskListViewStorageKey } from "@/lib/task-list-views";
import { createIssueDetailPath } from "@/lib/issueDetailBreadcrumb";

import { t as T } from "@/i18n";

const PAGE_SIZE = 100;

/**
 * The all-companies route is the same native task collection, backed by one
 * independently cached and paginated read per accessible company. A failed
 * company does not hide rows from the companies that answered.
 */
export function AllCompaniesTasksPage() {
  const { companies } = useCompany();
  const companyIds = useMemo(() => companies.map(company => company.id), [companies]);
  const companyById = useMemo(() => new Map(companies.map(company => [company.id, company])), [companies]);
  const { userId } = useResolvedViewerId();
  const { openNewIssue } = useDialogActions();
  const queryClient = useQueryClient();
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const pageDescriptors = companyIds.flatMap(companyId => Array.from({ length: pageCounts[companyId] ?? 1 }, (_, page) => ({ companyId, page })));
  const pageQueries = useQueries({ queries: pageDescriptors.map(({ companyId, page }) => queryOptions({
    queryKey: [...queryKeys.issues.list(companyId), "all-companies-native-tasks", PAGE_SIZE, page],
    queryFn: ({ signal }) => issuesApi.listCompact(companyId, {
      projection: "index", limit: PAGE_SIZE, offset: page * PAGE_SIZE,
      includeRoutineExecutions: true, includeAgentCreatedTasks: true, includeReadState: true,
      sortField: "updated", sortDir: "desc",
    }, { signal }),
  })) });
  const agentQueries = useQueries({ queries: companyIds.map(companyId => queryOptions({
    queryKey: queryKeys.agents.list(companyId), queryFn: () => agentsApi.list(companyId),
  })) });
  const projectQueries = useQueries({ queries: companyIds.map(companyId => queryOptions({
    queryKey: queryKeys.projects.list(companyId, { includeArchived: true }),
    queryFn: () => projectsApi.list(companyId, { includeArchived: true }),
  })) });
  const labelQueries = useQueries({ queries: companyIds.map(companyId => queryOptions({
    queryKey: queryKeys.issues.labels(companyId), queryFn: () => issuesApi.listLabels(companyId),
  })) });
  const directoryQueries = useQueries({ queries: companyIds.map(companyId => queryOptions({
    queryKey: queryKeys.access.companyUserDirectory(companyId), queryFn: () => accessApi.listUserDirectory(companyId),
  })) });

  const allIssues = useMemo(() => pageQueries.flatMap(result => result.data ?? []), [pageQueries]);
  const agents = useMemo(() => agentQueries.flatMap(result => result.data ?? []), [agentQueries]);
  const projects = useMemo(() => projectQueries.flatMap(result => result.data ?? []), [projectQueries]);
  const labels = useMemo(() => labelQueries.flatMap(result => result.data ?? []), [labelQueries]);
  const { agentByCompany, projectByCompany, usersByCompany } = useMemo(() => {
    const agentsByCompany = new Map<string, Map<string, Agent>>();
    const projectsByCompany = new Map<string, Map<string, Project>>();
    const users = new Map<string, ReturnType<typeof buildCompanyUserProfileMap>>();
    companyIds.forEach((companyId, index) => {
      agentsByCompany.set(companyId, new Map((agentQueries[index]?.data ?? []).map(agent => [agent.id, agent])));
      projectsByCompany.set(companyId, new Map((projectQueries[index]?.data ?? []).map(project => [project.id, project])));
      users.set(companyId, buildCompanyUserProfileMap(directoryQueries[index]?.data?.users));
    });
    return { agentByCompany: agentsByCompany, projectByCompany: projectsByCompany, usersByCompany: users };
  }, [agentQueries, companyIds, directoryQueries, projectQueries]);
  const items: TaskListItem[] = allIssues.map(issue => {
    const issueCompanyId = issue.companyId;
    const companyAgents = agentByCompany.get(issueCompanyId);
    const companyUsers = usersByCompany.get(issueCompanyId);
    const assigneeAgent = issue.assigneeAgentId ? companyAgents?.get(issue.assigneeAgentId) : undefined;
    const creatorAgent = issue.createdByAgentId ? companyAgents?.get(issue.createdByAgentId) : undefined;
    const assigneeUser = issue.assigneeUserId ? companyUsers?.get(issue.assigneeUserId) : undefined;
    const creatorUser = issue.createdByUserId ? companyUsers?.get(issue.createdByUserId) : undefined;
    const project = issue.projectId ? projectByCompany.get(issueCompanyId)?.get(issue.projectId) : undefined;
    return {
      issue: { ...issue, project: project as Issue["project"] } as Issue,
      unread: issue.isUnreadForMe === true,
      createdBy: creatorAgent?.name ?? creatorUser?.label ?? (issue.createdByAgentId ? "Unknown agent" : "Board"),
      assignee: assigneeAgent?.name ?? assigneeUser?.label ?? formatUserLabel(issue.assigneeUserId),
      assigneeAgent,
      assigneeUserAvatarUrl: assigneeUser?.image,
    };
  });
  const collection = useTaskListCollection({ items, companyId: null, userId: userId ?? null,
    viewStorageKey: taskListViewStorageKey("all-companies-native", userId ?? "local-board"), multiCompany: true });
  const updateIssue = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => issuesApi.update(id, data),
    onSuccess: (_updated, variables) => {
      const ownerCompanyId = allIssues.find(issue => issue.id === variables.id)?.companyId;
      if (ownerCompanyId) void queryClient.invalidateQueries({ queryKey: [...queryKeys.issues.list(ownerCompanyId), "all-companies-native-tasks"] });
    },
  });
  const companyErrors = useMemo(() => {
    const errors: Array<{ companyId: string; error: Error; retry: () => void }> = [];
    pageDescriptors.forEach(({ companyId }, index) => {
      const query = pageQueries[index];
      if (query?.error) errors.push({ companyId, error: query.error, retry: () => { void query.refetch(); } });
    });
    const addFailures = (ids: readonly string[], results: readonly { error: Error | null; refetch: () => Promise<unknown> }[]) => {
      results.forEach((result, index) => {
        if (result.error) errors.push({ companyId: ids[index]!, error: result.error, retry: () => { void result.refetch(); } });
      });
    };
    addFailures(companyIds, agentQueries); addFailures(companyIds, projectQueries); addFailures(companyIds, labelQueries); addFailures(companyIds, directoryQueries);
    return [...new Map(errors.map(error => [`${error.companyId}:${error.error.message}`, error])).values()];
  }, [agentQueries, companyIds, directoryQueries, labelQueries, pageDescriptors, pageQueries, projectQueries]);
  const pending = pageQueries.some(query => query.isPending) || agentQueries.some(query => query.isPending)
    || projectQueries.some(query => query.isPending) || labelQueries.some(query => query.isPending) || directoryQueries.some(query => query.isPending);
  const retryAll = () => {
    for (const result of pageQueries) void result.refetch();
    for (const result of agentQueries) void result.refetch(); for (const result of projectQueries) void result.refetch();
    for (const result of labelQueries) void result.refetch(); for (const result of directoryQueries) void result.refetch();
    updateIssue.reset();
  };
  const hasNextPage = companyIds.some(companyId => {
    const lastDescriptorIndex = pageDescriptors.reduce((last, descriptor, index) => descriptor.companyId === companyId ? index : last, -1);
    return lastDescriptorIndex >= 0 && pageQueries[lastDescriptorIndex]?.data?.length === PAGE_SIZE;
  });
  const fetchingNext = pageQueries.some(query => query.isFetching);
  const nextPage = () => setPageCounts(current => Object.fromEntries(companyIds.map(companyId => {
    const lastDescriptorIndex = pageDescriptors.reduce((last, descriptor, index) => descriptor.companyId === companyId ? index : last, -1);
    const hasMore = lastDescriptorIndex >= 0 && pageQueries[lastDescriptorIndex]?.data?.length === PAGE_SIZE;
    return [companyId, (current[companyId] ?? 1) + (hasMore ? 1 : 0)];
  })));
  const empty = <EmptyState icon={collection.narrowed ? SearchX : ListChecks}
    message={collection.narrowed ? T("pages.CoordinatorTasks.noTasksMatchThis") : T("pages.CoordinatorTasks.noTasksInThis")}
    action={collection.narrowed ? T("pages.CoordinatorTasks.clearFilters") : undefined}
    onAction={collection.narrowed ? collection.clear : undefined} />;

  return <section className="coordinator-task-list task-row-design-preview flex min-w-0 flex-col gap-8" aria-label={T("pages.CoordinatorTasks.tasks")} data-all-companies-native-tasks="">
    <TaskListToolbar view={collection.view} onViewChange={collection.setView} query={collection.query} onQueryChange={collection.setQuery}
      layout={collection.layout} onLayoutChange={collection.setLayout} allExpanded={collection.allExpanded} onToggleExpanded={collection.toggleExpanded}
      onNewTask={openNewIssue} filters={{ enableRoutineTasksFilter: true, state: collection.filters, onChange: collection.updateFilters,
        activeFilterCount: collection.activeFilterCount, agents, projects, labels,
        currentUserId: userId ?? null, creators: collection.creators }} />
    {companyErrors.map(({ companyId, error, retry }, index) => <div key={`${companyId}:${error.message}:${index}`} role="alert" className="flex items-center gap-2 text-sm text-destructive">
      <span>{companyById.get(companyId)?.name ?? companyId}: {error.message}</span>
      <Button variant="outline" size="sm" onClick={retry}>{T("pages.CoordinatorTasks.retry")}</Button>
    </div>)}
    {updateIssue.error ? <div role="alert" className="text-sm text-destructive">{updateIssue.error.message}<Button variant="outline" size="sm" onClick={retryAll}>{T("pages.CoordinatorTasks.retry")}</Button></div> : null}
    {pending ? <p role="status" className="text-sm text-muted-foreground">{T("pages.CoordinatorTasks.loadingTasks")}</p> : <>
      {collection.narrowed ? <p role="status" className="design-task-results">{T("pages.CoordinatorTasks.tasksLoadedLoadMore", { count: collection.matchingItems.length })}</p> : null}
      <div hidden={collection.layout !== "list"} className="design-task-list-panel">
        <TaskList items={collection.visibleItems} allItems={collection.companyItems} collapsedIds={collection.collapsedIds}
          onCollapsedIdsChange={collection.setCollapsedIds} emptyState={empty}
          getIssueHref={issue => {
            const issuePrefix = companyById.get(issue.companyId)?.issuePrefix;
            return issuePrefix ? `/${issuePrefix}${createIssueDetailPath(issue.identifier ?? issue.id)}` : undefined;
          }}
          groupBy="none" collectionKey={JSON.stringify(["all-companies", collection.view, collection.filters])} />
      </div>
      {collection.layout === "board" ? collection.matchingItems.length
        ? <KanbanBoard showOverflowFades issues={collection.matchingItems.map(item => item.issue)} agents={agents}
          onUpdateIssue={(id, data) => updateIssue.mutate({ id, data })} /> : empty : null}
      {hasNextPage ? <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span>{allIssues.length} {T("pages.CoordinatorTasks.tasksLoadedLoadMore")}</span>
        <Button variant="outline" size="sm" disabled={fetchingNext} onClick={nextPage}>{fetchingNext ? T("pages.CoordinatorTasks.loading") : T("pages.CoordinatorTasks.loadMoreTasks")}</Button>
      </div> : null}
    </>}

  </section>;
}
