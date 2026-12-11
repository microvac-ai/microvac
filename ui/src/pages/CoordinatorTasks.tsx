import { PERSONAL_ARCHIVE_QUERY_KEY } from "@/lib/inboxArchiveCache";
import { companyProjectsQuery } from "@/lib/company-projects-query";
import { readTaskListSortParams, taskListOrderToIssueSort, type TaskListSort } from "@/lib/task-list";
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from "react";
import { useWarmTaskDetailCode } from "@/hooks/useWarmTaskDetailCode";
import { queryOptions, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { TaskCancellationDismissedError, useTaskCancellation } from "@/hooks/useTaskCancellation";
import { ListChecks, SearchX } from "lucide-react";
import { accessApi } from "@/api/access";
import { agentsApi } from "@/api/agents";
import { attentionApi } from "@/api/attention";
import { heartbeatsApi } from "@/api/heartbeats";
import { issuesApi } from "@/api/issues";
import { EmptyState } from "@/components/EmptyState";
import { KanbanBoard } from "@/components/KanbanBoard";
import { TaskList, type TaskListItem } from "@/components/TaskList";
import { TaskListToolbar } from "@/components/TaskListToolbar";
import { TruncatedTextMarqueeProvider } from "@/components/TruncatedText";
import { Button } from "@/components/ui/button";
import { FlyoutAppearanceProvider } from "@/components/ui/flyout";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useDialogActions } from "@/context/DialogContext";
import { useTaskListCollection } from "@/hooks/useTaskListCollection";
import { useTaskArchiveAction } from "@/hooks/useTaskArchiveAction";
import { useIssueRowDetails } from "@/hooks/useIssueRowDetails";
import { useCoordinatorWorkspaceEnabled } from "@/hooks/useCoordinatorWorkspaceEnabled";
import { usePublishSharedQueryData, useSharedPollingQuery } from "@/hooks/useSharedPolling";
import { collectLiveIssueIds } from "@/lib/liveIssueIds";
import { formatUserLabel } from "@/lib/assignees";
import { buildCompanyUserProfileMap } from "@/lib/company-members";
import { coordinatorAttentionTasksQueryKey } from "@/lib/coordinator-attention";
import { createIssueDetailLocationState } from "@/lib/issueDetailBreadcrumb";
import { defaultIssueFilterState, issueUpdatedServerBefore, readIssueUpdatedParams, writeIssueUpdatedParams, type IssueFilterState } from "@/lib/issue-filters";
import { queryKeys } from "@/lib/queryKeys";
import { useLocation, useNavigate, useSearchParams } from "@/lib/router";
import { loadTaskListView, saveTaskListView, taskListViews, taskListViewStorageKey, type TaskListView } from "@/lib/task-list-views";
import { normalizeTaskViewKey, ORGANIZATION_SCOPED_PARAMS, taskView } from "@/lib/task-views";
import type { Issue } from "@paperclipai/shared";
import { t as T } from "@/i18n";

const pageSize = 200;

/** Coordinator's existing IA and attention feed, rendered with the production
 * components reviewed in Design proposals / Pages / Tasks. */
export function CoordinatorTasks({ viewControl, companyIds: scopedCompanyIds }: { viewControl?: ReactNode; companyIds?: readonly string[] } = {}) {
  const { selectedCompanyId, companies } = useCompany();
  const multiCompany = scopedCompanyIds !== undefined;
  const companyIds = multiCompany ? scopedCompanyIds : selectedCompanyId ? [selectedCompanyId] : [];
  const companyId = multiCompany ? null : selectedCompanyId;
  const { userId, loaded: identitySettled } = useCoordinatorWorkspaceEnabled();
  const { openNewIssue } = useDialogActions();
  const { setBreadcrumbs } = useBreadcrumbs();
  const client = useQueryClient();
  const listRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [layout, setLayout] = useState<"list" | "board">("list");
  const [groupByCompany, setGroupByCompany] = useState(false);
  const urlAssignee = JSON.stringify(params.getAll("assignee"));
  const urlStatuses = JSON.stringify(params.getAll("status"));
  const urlLabels = JSON.stringify(params.getAll("label").filter(Boolean));
  const urlView = params.get("view");
  const urlUpdatedFilter = readIssueUpdatedParams(params);
  const urlUpdated = JSON.stringify(urlUpdatedFilter);
  const updatedBefore = issueUpdatedServerBefore(urlUpdatedFilter);
  const viewStorageKey = taskListViewStorageKey(multiCompany ? "all-companies-tasks" : "coordinator", userId ?? "local-board");
  const [preference, setPreference] = useState(() => ({ key: viewStorageKey, view: loadTaskListView(viewStorageKey) }));
  const savedView = preference.key === viewStorageKey ? preference.view : loadTaskListView(viewStorageKey);
  const explicitView = urlView === "needs_attention" ? "blocked" : taskListViews.find(option => option.value === urlView)?.value;
  const organizationScoped = [...ORGANIZATION_SCOPED_PARAMS, "workspaceId", "status", "label", "sortField", "sortDir"].some(param => params.getAll(param).some(Boolean));
  const view: TaskListView = explicitView ?? (organizationScoped || normalizeTaskViewKey(urlView) ? "all" : savedView);
  useEffect(() => {
    if (!identitySettled) return;
    saveTaskListView(viewStorageKey, view);
    setPreference(current => current.key === viewStorageKey && current.view === view ? current : { key: viewStorageKey, view });
  }, [identitySettled, viewStorageKey, view]);
  useEffect(() => {
    if (!identitySettled || urlView) return;
    setParams(current => {
      const next = new URLSearchParams(current);
      next.set("view", view === "blocked" ? "needs_attention" : view);
      return next;
    }, { replace: true });
  }, [identitySettled, urlView, view, setParams]);
  const sort = readTaskListSortParams(params);
  const includeBlockedBy = sort?.column === "workflow";
  const setSort = (nextSort: TaskListSort | undefined) => setParams(current => {
    const next = new URLSearchParams(current);
    if (nextSort) {
      const sharedSort = taskListOrderToIssueSort(nextSort);
      next.set("sortField", sharedSort.sortField);
      next.set("sortDir", sharedSort.sortDir);
    } else {
      next.delete("sortField");
      next.delete("sortDir");
    }
    return next;
  }, { replace: true });
  const routineTasksOnly = params.get("originKind") === "routine_execution";
  const originKind = routineTasksOnly ? "routine_execution" : undefined;
  const normalizedView = normalizeTaskViewKey(urlView);
  const presetStatuses = normalizedView && taskView(normalizedView).surface === "issues" ? taskView(normalizedView).statuses ?? [] : [];
  const initialStatuses: string[] = params.has("status") ? params.getAll("status") : presetStatuses;
  const previousUrlFilters = useRef({ assignee: urlAssignee, statuses: urlStatuses, labels: urlLabels, view: urlView, routineTasksOnly, updated: urlUpdated });
  const needsAttention = view === "blocked";
  const archivedView = urlView === "archived";
  const hideArchived = view === "inbox" || view === "unread";
  const inboxArchive = userId && !needsAttention ? (archivedView ? "archived" : "include") : undefined;
  const getArchiveAction = useTaskArchiveAction(companyId, userId, multiCompany);
  const [multiPageCounts, setMultiPageCounts] = useState<Record<string, number>>({});
  const [multiLiveEnabled, setMultiLiveEnabled] = useState(false);
  const query = params.get("q") ?? "";
  const deferredQuery = useDeferredValue(query.trim());
  const useListSort = layout === "list" && !deferredQuery;
  const serverSortField = useListSort && sort?.column === "created" ? "created" : "updated";
  const serverSortDir = useListSort && (sort?.column === "created" || sort?.column === "lastUpdated") && sort.direction === "ascending" ? "asc" : "desc";
  const participantAgentId = params.get("participantAgentId") ?? undefined;
  const workspaces = params.getAll("workspace").filter(Boolean);
  const workspaceIds = [...new Set(workspaces.length ? workspaces : params.getAll("workspaceId").filter(Boolean))];
  const setQuery = (value: string) => setParams(current => {
    const next = new URLSearchParams(current);
    if (value) next.set("q", value); else next.delete("q");
    return next;
  }, { replace: true });
  const setView = (nextView: TaskListView) => setParams(current => {
    const next = new URLSearchParams(current);
    next.set("view", nextView === "blocked" ? "needs_attention" : nextView);
    return next;
  });
  useEffect(() => { setBreadcrumbs([{ label: T("pages.CoordinatorTasks.tasks") }]); }, [setBreadcrumbs]);

  const tasks = useInfiniteQuery({
    queryKey: [...queryKeys.issues.list(companyId!), "coordinator-table", "index", userId, deferredQuery, participantAgentId, workspaceIds, originKind, serverSortField, serverSortDir, includeBlockedBy, updatedBefore ?? "__any__", view === "unread", hideArchived, PERSONAL_ARCHIVE_QUERY_KEY, inboxArchive],
    queryFn: async ({ pageParam, signal }) => {
      const pages = await Promise.all((workspaceIds.length ? workspaceIds : [undefined]).map(workspaceId => issuesApi.listCompact(companyId!, {
      projection: "index", limit: pageSize, offset: pageParam, includeAgentCreatedTasks: true, includeRoutineExecutions: true,
      sortField: serverSortField, sortDir: serverSortDir,
      includeBlockedBy: includeBlockedBy || undefined, updatedBefore, q: deferredQuery || undefined, participantAgentId, workspaceId, originKind,
      unreadForUserId: view === "unread" ? "me" : undefined,
      inboxArchivedByUserId: hideArchived && userId ? "me" : undefined,
      inboxArchive,
      }, { signal })));
      return { items: pages.flat(), hasNextPage: pages.some(page => page.length === pageSize) };
    },
    initialPageParam: 0,
    getNextPageParam: (last, _pages, offset) => last.hasNextPage ? offset + pageSize : undefined,
    enabled: !!companyId && !needsAttention && (!archivedView || !!userId),
  });
  const multiTaskDescriptors = multiCompany ? companyIds.flatMap(scopedCompanyId => Array.from(
    { length: multiPageCounts[scopedCompanyId] ?? 1 }, (_, page) => ({ companyId: scopedCompanyId, page }),
  )) : [];
  const multiTaskQueries = useQueries({ queries: multiTaskDescriptors.map(({ companyId: ownerCompanyId, page }) => queryOptions({
    queryKey: [...queryKeys.issues.list(ownerCompanyId), "coordinator-table", "index", "all-companies", userId, deferredQuery, participantAgentId, workspaceIds, originKind, serverSortField, serverSortDir, includeBlockedBy, updatedBefore ?? "__any__", view === "unread", hideArchived, PERSONAL_ARCHIVE_QUERY_KEY, inboxArchive, page],
    enabled: multiCompany && !needsAttention && (!archivedView || !!userId),
    queryFn: async ({ signal }) => {
      const pages = await Promise.all((workspaceIds.length ? workspaceIds : [undefined]).map(workspaceId => issuesApi.listCompact(ownerCompanyId, {
        projection: "index", limit: pageSize, offset: page * pageSize, includeAgentCreatedTasks: true, includeRoutineExecutions: true,
        sortField: serverSortField, sortDir: serverSortDir, includeBlockedBy: includeBlockedBy || undefined,
        updatedBefore, q: deferredQuery || undefined, participantAgentId, workspaceId, originKind,
        unreadForUserId: view === "unread" ? "me" : undefined,
        inboxArchivedByUserId: hideArchived && userId ? "me" : undefined, inboxArchive,
      }, { signal })));
      return { items: pages.flat(), hasNextPage: pages.some(result => result.length === pageSize) };
    },
  })) });
  const attention = useQuery({ queryKey: coordinatorAttentionTasksQueryKey(companyId!, userId),
    queryFn: () => attentionApi.taskIndex(companyId!), enabled: !!companyId && !!userId && needsAttention });
  const multiAttention = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({
    queryKey: coordinatorAttentionTasksQueryKey(ownerCompanyId, userId),
    queryFn: () => attentionApi.taskIndex(ownerCompanyId),
    enabled: multiCompany && !!userId && needsAttention,
  })) });
  // Resolve every pending task in bounded index batches, including tasks outside
  // the first list page. Keep full task enrichment out of the collection read.
  const attentionIds = needsAttention ? attention.data?.taskIds ?? [] : [];
  const attentionBatches = Array.from({ length: Math.ceil(attentionIds.length / 100) }, (_, index) => attentionIds.slice(index * 100, (index + 1) * 100));
  const attentionTasks = useQueries({ queries: attentionBatches.map(ids => ({
    queryKey: [...queryKeys.issues.list(companyId!), "coordinator-attention-index", userId, participantAgentId, deferredQuery, originKind, includeBlockedBy, ids],
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const rows = await issuesApi.listCompact(companyId!, {
        ids, projection: "index", limit: 100, q: deferredQuery || undefined, participantAgentId, originKind, includeBlockedBy: includeBlockedBy || undefined,
        includeAgentCreatedTasks: true, includeRoutineExecutions: true,
      }, { signal });
      if (!deferredQuery && !participantAgentId && !originKind && ids.some(id => !rows.some(row => row.id === id))) {
        throw new Error("Some tasks with pending decisions couldn’t load.");
      }
      return rows;
    },
    enabled: !!companyId,
  })) });
  const multiAttentionBatches = multiAttention.flatMap((result, index) => {
    const ownerCompanyId = companyIds[index]!;
    const ids = result.data?.taskIds ?? [];
    return Array.from({ length: Math.ceil(ids.length / 100) }, (_, batch) => ({ companyId: ownerCompanyId, ids: ids.slice(batch * 100, (batch + 1) * 100) }));
  });
  const multiAttentionTasks = useQueries({ queries: multiAttentionBatches.map(({ companyId: ownerCompanyId, ids }) => queryOptions({
    queryKey: [...queryKeys.issues.list(ownerCompanyId), "coordinator-attention-index", userId, participantAgentId, deferredQuery, originKind, includeBlockedBy, ids],
    queryFn: async ({ signal }) => issuesApi.listCompact(ownerCompanyId, {
      ids, projection: "index", limit: 100, q: deferredQuery || undefined, participantAgentId, originKind,
      includeBlockedBy: includeBlockedBy || undefined, includeAgentCreatedTasks: true, includeRoutineExecutions: true,
    }, { signal }),
    enabled: multiCompany && needsAttention,
  })) });
  const agents = useQuery({ queryKey: queryKeys.agents.list(companyId!), queryFn: () => agentsApi.list(companyId!), enabled: !!companyId });
  const projects = useQuery({ ...companyProjectsQuery(companyId!, { includeArchived: true }), enabled: !!companyId });
  const directory = useQuery({ queryKey: queryKeys.access.companyUserDirectory(companyId!), queryFn: () => accessApi.listUserDirectory(companyId!), enabled: !!companyId });
  const labels = useQuery({ queryKey: queryKeys.issues.labels(companyId!), queryFn: () => issuesApi.listLabels(companyId!), enabled: !!companyId });
  const multiAgents = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({ queryKey: queryKeys.agents.list(ownerCompanyId), queryFn: () => agentsApi.list(ownerCompanyId), enabled: multiCompany })) });
  const multiProjects = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({ ...companyProjectsQuery(ownerCompanyId, { includeArchived: true }), enabled: multiCompany })) });
  const multiDirectories = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({ queryKey: queryKeys.access.companyUserDirectory(ownerCompanyId), queryFn: () => accessApi.listUserDirectory(ownerCompanyId), enabled: multiCompany })) });
  const multiLabels = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({ queryKey: queryKeys.issues.labels(ownerCompanyId), queryFn: () => issuesApi.listLabels(ownerCompanyId), enabled: multiCompany })) });
  const sharedLiveRuns = useSharedPollingQuery({ companyId, resourceKey: "live-runs", queryKey: queryKeys.liveRuns(companyId!), enabled: !!companyId, refetchInterval: false, leaderOnly: true });
  const liveRuns = useQuery({ queryKey: queryKeys.liveRuns(companyId!), queryFn: () => heartbeatsApi.liveRunsForCompany(companyId!), enabled: sharedLiveRuns.enabled, refetchInterval: sharedLiveRuns.refetchInterval });
  usePublishSharedQueryData(sharedLiveRuns, liveRuns.data, liveRuns.dataUpdatedAt);
  const multiLiveRuns = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({
    queryKey: queryKeys.liveRuns(ownerCompanyId),
    queryFn: () => heartbeatsApi.liveRunsForCompany(ownerCompanyId),
    enabled: multiCompany && multiLiveEnabled,
    refetchInterval: multiLiveEnabled ? 30_000 : false,
  })) });
  const scopedAgents = multiCompany ? multiAgents.flatMap(result => result.data ?? []) : agents.data ?? [];
  const scopedProjects = multiCompany ? multiProjects.flatMap(result => result.data ?? []) : projects.data ?? [];
  const scopedLabels = multiCompany ? multiLabels.flatMap(result => result.data ?? []) : labels.data ?? [];
  const users = buildCompanyUserProfileMap(directory.data?.users);
  const agentById = new Map(scopedAgents.map(agent => [agent.id, agent]));
  const projectById = new Map(scopedProjects.map(project => [project.id, project]));
  const usersByCompany = new Map(companyIds.map((ownerCompanyId, index) => [ownerCompanyId, buildCompanyUserProfileMap(multiDirectories[index]?.data?.users)]));
  const agentsByCompany = new Map(companyIds.map((ownerCompanyId, index) => [ownerCompanyId, new Map((multiAgents[index]?.data ?? []).map(agent => [agent.id, agent]))]));
  const projectsByCompany = new Map(companyIds.map((ownerCompanyId, index) => [ownerCompanyId, new Map((multiProjects[index]?.data ?? []).map(project => [project.id, project]))]));
  const multiTaskRecords = multiTaskQueries.flatMap(result => result.data?.items ?? []) as Issue[];
  const records = (multiCompany
    ? needsAttention ? multiAttentionTasks.flatMap(task => task.data ?? []) : multiTaskRecords
    : needsAttention ? attentionTasks.flatMap(task => task.data ?? []) : tasks.data?.pages.flatMap(page => page.items) ?? []) as Issue[];
  const unreadIds = new Set(view === "unread" ? records.map(issue => issue.id) : []);
  const parentIds = view === "unread" ? [...new Set(records.flatMap(issue =>
    issue.parentId && !unreadIds.has(issue.parentId) ? [issue.parentId] : []))].sort() : [];
  const parentContext = useQuery({
    queryKey: [...queryKeys.issues.list(companyId!), "coordinator-unread-ancestors", userId, parentIds],
    enabled: !!companyId && parentIds.length > 0,
    queryFn: async ({ signal }) => {
      const parents: Issue[] = [];
      const seen = new Set(records.map(issue => issue.id));
      let ids = parentIds;
      while (ids.length) {
        for (const id of ids) seen.add(id);
        const rows: Issue[] = [];
        for (let offset = 0; offset < ids.length; offset += 100) {
          rows.push(...await issuesApi.listCompact(companyId!, {
            ids: ids.slice(offset, offset + 100), projection: "index", limit: 100,
            includeAgentCreatedTasks: true, includeRoutineExecutions: true,
          }, { signal }) as Issue[]);
        }
        parents.push(...rows);
        ids = [...new Set(rows.flatMap(issue => issue.parentId && !seen.has(issue.parentId) ? [issue.parentId] : []))];
      }
      return parents;
    },
  });
  const parentIdsByCompany = new Map(companyIds.map(ownerCompanyId => [ownerCompanyId, [...new Set(records.filter(issue => issue.companyId === ownerCompanyId)
    .flatMap(issue => issue.parentId && !records.some(row => row.id === issue.parentId) ? [issue.parentId] : []))].sort()]));
  const multiParentContexts = useQueries({ queries: companyIds.map(ownerCompanyId => queryOptions({
    queryKey: [...queryKeys.issues.list(ownerCompanyId), "coordinator-unread-ancestors", userId, parentIdsByCompany.get(ownerCompanyId)],
    enabled: multiCompany && view === "unread" && (parentIdsByCompany.get(ownerCompanyId)?.length ?? 0) > 0,
    queryFn: async ({ signal }) => {
      const parents: Issue[] = [];
      const seen = new Set(records.filter(issue => issue.companyId === ownerCompanyId).map(issue => issue.id));
      let ids = parentIdsByCompany.get(ownerCompanyId) ?? [];
      while (ids.length) {
        ids.forEach(id => seen.add(id));
        const rows: Issue[] = [];
        for (let offset = 0; offset < ids.length; offset += 100) rows.push(...await issuesApi.listCompact(ownerCompanyId, {
          ids: ids.slice(offset, offset + 100), projection: "index", limit: 100,
          includeAgentCreatedTasks: true, includeRoutineExecutions: true,
        }, { signal }) as Issue[]);
        parents.push(...rows);
        ids = [...new Set(rows.flatMap(issue => issue.parentId && !seen.has(issue.parentId) ? [issue.parentId] : []))];
      }
      return parents;
    },
  })) });
  const recordsWithContext = [...records, ...(view === "unread"
    ? multiCompany ? multiParentContexts.flatMap(result => result.data ?? []) : parentContext.data ?? []
    : [])];
  const scopedRecords = needsAttention && workspaceIds.length ? records.filter(issue =>
    workspaceIds.includes(issue.executionWorkspaceId ?? "") || workspaceIds.includes(issue.projectWorkspaceId ?? "")) : recordsWithContext;
  const items: TaskListItem[] = [...new Map(scopedRecords.map(issue => [issue.id, issue])).values()].map(issue => ({
    issue: { ...issue, project: issue.project ?? (multiCompany ? projectsByCompany.get(issue.companyId)?.get(issue.projectId ?? "") : projectById.get(issue.projectId ?? "")) },
    unread: unreadIds.has(issue.id) || issue.isUnreadForMe === true,
    createdBy: issue.createdByAgentId ? agentsByCompany.get(issue.companyId)?.get(issue.createdByAgentId)?.name ?? agentById.get(issue.createdByAgentId)?.name ?? "Unknown agent" : (multiCompany ? usersByCompany.get(issue.companyId) ?? users : users).get(issue.createdByUserId ?? "")?.label ?? "Board",
    assignee: issue.assigneeAgentId ? agentsByCompany.get(issue.companyId)?.get(issue.assigneeAgentId)?.name ?? agentById.get(issue.assigneeAgentId)?.name ?? "Unknown agent" : (multiCompany ? usersByCompany.get(issue.companyId) ?? users : users).get(issue.assigneeUserId ?? "")?.label ?? formatUserLabel(issue.assigneeUserId),
    assigneeAgent: agentsByCompany.get(issue.companyId)?.get(issue.assigneeAgentId ?? "") ?? agentById.get(issue.assigneeAgentId ?? ""),
    assigneeUserAvatarUrl: (multiCompany ? usersByCompany.get(issue.companyId) ?? users : users).get(issue.assigneeUserId ?? "")?.image,
  }));
  const collection = useTaskListCollection({ items, companyId, userId, query, onQueryChange: setQuery, view: needsAttention ? "all" : view,
    layout, onLayoutChange: setLayout,
    searchMode: "server",
    liveIssueIds: collectLiveIssueIds(multiCompany ? multiLiveRuns.flatMap(result => result.data ?? []) : liveRuns.data, records),
    multiCompany,
    viewStorageKey,
    initialFilters: { labels: params.getAll("label").filter(Boolean), assignees: params.getAll("assignee"), statuses: initialStatuses, routineTasksOnly, ...urlUpdatedFilter },
  });
  useEffect(() => { setMultiLiveEnabled(collection.filters.liveOnly === true); }, [collection.filters.liveOnly]);
  useEffect(() => {
    const previous = previousUrlFilters.current;
    if (previous.assignee === urlAssignee && previous.view === urlView && previous.statuses === urlStatuses && previous.labels === urlLabels && previous.routineTasksOnly === routineTasksOnly && previous.updated === urlUpdated) return;
    previousUrlFilters.current = { assignee: urlAssignee, statuses: urlStatuses, labels: urlLabels, view: urlView, routineTasksOnly, updated: urlUpdated };
    collection.updateFilters({
      ...(previous.labels !== urlLabels ? { labels: params.getAll("label").filter(Boolean) } : {}),
      ...(previous.routineTasksOnly !== routineTasksOnly ? { routineTasksOnly } : {}),
      ...(previous.updated !== urlUpdated ? JSON.parse(urlUpdated) as Partial<IssueFilterState> : {}),
      ...(previous.assignee !== urlAssignee ? { assignees: params.getAll("assignee") } : {}),
      ...(previous.view !== urlView || previous.statuses !== urlStatuses ? { statuses: initialStatuses } : {}),
    });
  }, [urlAssignee, urlView, urlStatuses, urlLabels, urlUpdated, initialStatuses, routineTasksOnly, collection.updateFilters]);
  const updateFilters = (patch: Partial<IssueFilterState>) => {
    collection.updateFilters(patch);
    const updatedChanged = patch.updatedWithin !== undefined || patch.updatedFrom !== undefined || patch.updatedTo !== undefined;
    if (patch.assignees === undefined && patch.statuses === undefined && patch.labels === undefined && patch.routineTasksOnly === undefined && !updatedChanged) return;
    const next = new URLSearchParams(params);
    if (updatedChanged) writeIssueUpdatedParams(next, { ...collection.filters, ...patch });
    if (patch.routineTasksOnly !== undefined) {
      if (patch.routineTasksOnly) next.set("originKind", "routine_execution");
      else next.delete("originKind");
    }
    if (patch.labels !== undefined) {
      next.delete("label");
      for (const id of patch.labels) next.append("label", id);
    }
    if (patch.assignees !== undefined) {
      next.delete("assignee");
      for (const id of patch.assignees) next.append("assignee", id);
    }
    if (patch.statuses !== undefined) {
      next.delete("status");
      for (const status of patch.statuses) next.append("status", status);
      const preset = normalizeTaskViewKey(next.get("view"));
      if (preset && !archivedView && taskView(preset).surface === "issues") next.set("view", "all");
    }
    navigate({ search: next.toString(), hash: location.hash }, { replace: true });
  };
  const clearFilters = () => {
    collection.updateFilters(defaultIssueFilterState);
    const next = new URLSearchParams(params);
    for (const key of ["q", "assignee", "status", "label", "originKind", "updated", "updatedFrom", "updatedTo"]) next.delete(key);
    if (!needsAttention && !archivedView) next.set("view", "all");
    navigate({ search: next.toString(), hash: location.hash }, { replace: true });
  };
  const cancelTask = useTaskCancellation();
  const update = useMutation({ mutationFn: ({ id, data }: { id: string; companyId: string; data: Record<string, unknown> }) => data.status === "cancelled" ? cancelTask(id, data) : issuesApi.update(id, data),
    onSuccess: (_result, variables) => { void client.invalidateQueries({ queryKey: queryKeys.issues.list(variables.companyId) }); void client.invalidateQueries({ queryKey: queryKeys.attention(variables.companyId) }); },
  });
  const multiCompanyErrors = multiCompany ? [
    ...multiTaskQueries.flatMap((result, index) => result.error ? [{ companyId: multiTaskDescriptors[index]!.companyId, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiAttention.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiAttentionTasks.flatMap((result, index) => result.error ? [{ companyId: multiAttentionBatches[index]!.companyId, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiAgents.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiProjects.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiDirectories.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiLabels.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...multiParentContexts.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []),
    ...(collection.filters.liveOnly ? multiLiveRuns.flatMap((result, index) => result.error ? [{ companyId: companyIds[index]!, error: result.error, retry: () => { void result.refetch(); } }] : []) : []),
  ].filter((entry, index, entries) => entries.findIndex(candidate => candidate.companyId === entry.companyId && candidate.error.message === entry.error.message) === index) : [];
  const error = (!multiCompany ? (needsAttention ? attention.error ?? attentionTasks.find(task => task.error)?.error : tasks.error)
    ?? (view === "unread" ? parentContext.error : null)
    ?? agents.error ?? projects.error ?? directory.error ?? labels.error ?? (update.error instanceof TaskCancellationDismissedError ? null : update.error)
    ?? (collection.filters.liveOnly ? liveRuns.error : null) : update.error instanceof TaskCancellationDismissedError ? null : update.error);
  const pending = (multiCompany
    ? (multiTaskQueries.some(result => result.isPending && !result.data) && multiTaskQueries.every(result => result.isPending && !result.data))
      || (needsAttention && multiAttention.some(result => result.isPending && !result.data) && multiAttention.every(result => result.isPending && !result.data))
    : needsAttention ? attention.isPending || attentionTasks.some(task => task.isPending) : tasks.isPending)
    || (!multiCompany && view === "unread" && parentIds.length > 0 && parentContext.isPending)
    || (!multiCompany && collection.filters.liveOnly && liveRuns.isPending);
  useWarmTaskDetailCode(!pending && !error && items.length > 0);
  const { enrichIssueRow, error: rowDetailsError, retry: retryRowDetails } = useIssueRowDetails(
    multiCompany ? companyIds : companyId, listRef,
    `${collection.visibleItems.map(item => item.issue.id).join(",")}:${[...collection.collapsedIds].join(",")}:${collection.layout}`,
    !pending && !error,
    recordsWithContext,
  );
  const enrichItem = (item: TaskListItem): TaskListItem => ({ ...item, issue: enrichIssueRow(item.issue) });
  const narrowed = query || collection.activeFilterCount || view === "inbox" || view === "unread";
  const empty = <EmptyState icon={narrowed ? SearchX : ListChecks}
    message={narrowed ? T("pages.CoordinatorTasks.noTasksMatchThis") : archivedView ? T("pages.CoordinatorTasks.noArchivedTasks") : needsAttention ? T("pages.CoordinatorTasks.noTasksNeedA") : T("pages.CoordinatorTasks.noTasksInThis")}
    action={narrowed ? T("pages.CoordinatorTasks.clearFilters") : needsAttention || archivedView ? undefined : T("pages.CoordinatorTasks.newTask")}
    onAction={narrowed ? clearFilters : () => openNewIssue()} />;
  const issueLinkState = createIssueDetailLocationState("Tasks", `${location.pathname}${location.search}`, "issues");
  const retry = () => {
    update.reset();
    void (needsAttention ? attention.refetch() : tasks.refetch());
    for (const task of attentionTasks) void task.refetch();
    if (view === "unread" && parentIds.length) void parentContext.refetch();
    void agents.refetch(); void projects.refetch(); void directory.refetch(); void labels.refetch();
    if (collection.filters.liveOnly) void liveRuns.refetch();
  };

  if (!companyId && !multiCompany) return <EmptyState icon={ListChecks} message={T("pages.CoordinatorTasks.selectAnOrganizationTo")} />;
  if (archivedView && identitySettled && !userId) return <EmptyState icon={ListChecks} message={T("pages.CoordinatorTasks.signInToView")} />;
  return <FlyoutAppearanceProvider><TruncatedTextMarqueeProvider><section ref={listRef} className="coordinator-task-list task-row-design-preview flex min-w-0 flex-col gap-8" aria-label={T("pages.CoordinatorTasks.tasks")}>
    <TaskListToolbar view={view} onViewChange={setView} viewControl={viewControl}
      query={collection.query} onQueryChange={collection.setQuery} layout={collection.layout} onLayoutChange={collection.setLayout}
      allExpanded={collection.allExpanded} onToggleExpanded={collection.toggleExpanded} onNewTask={() => openNewIssue()}
      filters={{ enableRoutineTasksFilter: true, state: collection.filters, onChange: updateFilters, activeFilterCount: collection.activeFilterCount,
        agents: scopedAgents, projects: scopedProjects, labels: scopedLabels, currentUserId: userId, creators: collection.creators }} />
    {multiCompany && collection.layout === "list" ? <label className="flex items-center gap-2 text-xs text-muted-foreground">
      {T("microvac.allCompanies.groupBy.label")}
      <select aria-label={T("microvac.allCompanies.groupBy.label")} value={groupByCompany ? "company" : "none"} onChange={event => setGroupByCompany(event.target.value === "company")} className="rounded-md border bg-background p-2 text-foreground">
        <option value="none">{T("microvac.allCompanies.groupBy.none")}</option>
        <option value="company">{T("microvac.allCompanies.groupBy.company")}</option>
      </select>
    </label> : null}
    {error ? <div role="alert" className="flex items-center gap-2 text-sm text-destructive"><span>{error instanceof Error ? error.message : T("pages.CoordinatorTasks.couldNotLoadTasks")}</span><Button variant="outline" size="sm" onClick={retry}>{T("pages.CoordinatorTasks.retry")}</Button></div> : null}
    {multiCompanyErrors.map(({ companyId: failedCompanyId, error: companyError, retry: retryCompany }) => <div key={`${failedCompanyId}:${companyError.message}`} role="alert" className="flex items-center gap-2 text-sm text-destructive">
      <span>{companies.find(company => company.id === failedCompanyId)?.name ?? failedCompanyId}: {companyError instanceof Error ? companyError.message : T("pages.CoordinatorTasks.couldNotLoadTasks")}</span>
      <Button variant="outline" size="sm" onClick={retryCompany}>{T("pages.CoordinatorTasks.retry")}</Button>
    </div>)}
    {rowDetailsError ? <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><span>{T("pages.CoordinatorTasks.taskDetailsCouldnT")}</span><Button variant="ghost" size="sm" onClick={() => void retryRowDetails()}>{T("pages.CoordinatorTasks.retry")}</Button></div> : null}
    {pending ? <p role="status" className="text-sm text-muted-foreground">{T("pages.CoordinatorTasks.loadingTasks")}</p> : (!error || multiCompany) && <>
      <div hidden={collection.layout !== "list"} className="design-task-list-panel">{collection.matchingItems.length ? <TaskList key={companyId ?? "all-companies"}
        items={(needsAttention ? collection.matchingItems : collection.visibleItems).map(enrichItem)} allItems={collection.companyItems.map(enrichItem)}
        preferenceLocation={userId && companyId ? { companyId, collectionKey: `coordinator-tasks:${userId}` } : undefined}
        collectionKey={JSON.stringify([companyIds, userId, needsAttention, deferredQuery, participantAgentId, workspaceIds, collection.view, archivedView, collection.filters])}
        groupBy={multiCompany && groupByCompany ? "company" : "none"} companyNames={new Map(companies.map(company => [company.id, company.name]))}
        sort={sort} onSortChange={setSort} preloadCompanyId={collection.layout === "list" ? companyId : null}
        getArchiveAction={getArchiveAction} getIssueHref={multiCompany ? issue => {
          const prefix = companies.find(owner => owner.id === issue.companyId)?.issuePrefix;
          return prefix ? `/${prefix}/issues/${issue.identifier ?? issue.id}` : undefined;
        } : undefined} issueLinkState={issueLinkState} collapsedIds={collection.collapsedIds} onCollapsedIdsChange={collection.setCollapsedIds} /> : empty}</div>
      {collection.layout === "board" ? collection.matchingItems.length
        ? <KanbanBoard showOverflowFades issues={collection.matchingItems.map(item => enrichIssueRow(item.issue))} agents={scopedAgents} onUpdateIssue={(id, data) => {
          const issue = collection.matchingItems.find(item => item.issue.id === id)?.issue;
          if (issue) update.mutate({ id, companyId: issue.companyId, data });
        }} /> : empty : null}
      {!needsAttention && (multiCompany ? multiTaskDescriptors.some((descriptor, index) => descriptor.page === (multiPageCounts[descriptor.companyId] ?? 1) - 1 && multiTaskQueries[index]?.data?.hasNextPage) : tasks.hasNextPage) ? <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span>{view === "unread" ? unreadIds.size : items.length} {T("pages.CoordinatorTasks.tasksLoadedLoadMore")}</span><Button variant="outline" size="sm" disabled={multiCompany ? multiTaskQueries.some(result => result.isFetching) : tasks.isFetchingNextPage} onClick={() => {
        if (multiCompany) setMultiPageCounts(current => Object.fromEntries(companyIds.map(ownerCompanyId => {
          const pages = multiTaskDescriptors.filter(descriptor => descriptor.companyId === ownerCompanyId);
          const lastPage = pages.at(-1);
          const lastResult = lastPage ? multiTaskQueries[multiTaskDescriptors.indexOf(lastPage)] : undefined;
          return [ownerCompanyId, lastResult?.data?.hasNextPage ? (current[ownerCompanyId] ?? 1) + 1 : (current[ownerCompanyId] ?? 1)];
        })));
        else void tasks.fetchNextPage();
      }}>{(multiCompany ? multiTaskQueries.some(result => result.isFetching) : tasks.isFetchingNextPage) ? T("pages.CoordinatorTasks.loading") : T("pages.CoordinatorTasks.loadMoreTasks")}</Button></div> : null}
    </>}
  </section></TruncatedTextMarqueeProvider></FlyoutAppearanceProvider>;
}
