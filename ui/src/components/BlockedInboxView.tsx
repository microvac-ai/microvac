import { AgentIdentity } from "@/components/AgentIdentity";
import { useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronRight } from "lucide-react";
import type { Issue } from "@paperclipai/shared";
import { describeError } from "../api/errors";
import { issuesApi } from "../api/issues";
import { queryKeys } from "../lib/queryKeys";
import { cn } from "../lib/utils";
import { applyIssueFilters, type IssueFilterState, type IssueFilterWorkspaceContext } from "../lib/issue-filters";
import { useIssueUpdatedFilterNow } from "../hooks/useIssueUpdatedFilterNow";
import { InboxRowCompanyChip, useInboxCompanyPath } from "../hooks/useInboxCompanyScope";
import { createIssueDetailPath } from "../lib/issueDetailBreadcrumb";
import { resolveInboxIssueBlockerAttention } from "../lib/inbox-live-descendants";
import {
  blockedRowMatchesSearch,
  buildBlockedInboxNesting,
  buildBlockedInboxRows,
  formatStoppedAge,
  groupBlockedInboxRows,
  sortBlockedInboxRows,
  type BlockedInboxGroupBy,
  type BlockedInboxIssueRow,
  type BlockedInboxSort,
} from "../lib/blockedInbox";
import { BlockedReasonChip } from "./BlockedReasonChip";
import { useQueryView } from "./QueryView";
import { IssueGroupHeader } from "./IssueGroupHeader";
import { IssueRow, type IssueRowPresentation } from "./IssueRow";
import { Identity } from "./Identity";
import { StatusIcon } from "./StatusIcon";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { taskStatusIconProps } from "@/lib/task-status-presentation";
import { t as T } from "@/i18n";

const BLOCKED_LIST_LIMIT = 200;

interface BlockedInboxViewProps {
  /** One company, or every company of the All companies Inbox; each is read under its own key. */
  companyIds: readonly string[];
  searchQuery: string;
  agentNameById: ReadonlyMap<string, string>;
  agents?: import("./AgentAvatar").AvatarAgent[];
  userLabelById?: ReadonlyMap<string, string>;
  issueLinkState: unknown;
  groupBy: BlockedInboxGroupBy;
  sortBy: BlockedInboxSort;
  issueFilters: IssueFilterState;
  currentUserId: string | null;
  liveIssueIds: ReadonlySet<string>;
  subtreeLiveCounts: ReadonlyMap<string, number>;
  workspaceFilterContext: IssueFilterWorkspaceContext;
  showStatusColumn: boolean;
  showIdentifierColumn: boolean;
  showUpdatedColumn: boolean;
  presentation?: IssueRowPresentation;
}

export function BlockedInboxView({
  companyIds,
  searchQuery,
  agentNameById,
  agents,
  userLabelById,
  issueLinkState,
  groupBy,
  sortBy,
  issueFilters,
  currentUserId,
  liveIssueIds,
  subtreeLiveCounts,
  workspaceFilterContext,
  showStatusColumn,
  showIdentifierColumn,
  showUpdatedColumn,
  presentation = "legacy",
}: BlockedInboxViewProps) {
  const [collapsedVariants, setCollapsedVariants] = useState<Set<string>>(() => new Set());
  const [collapsedBlockedParents, setCollapsedBlockedParents] = useState<Set<string>>(() => new Set());
  const [loadedPages, setLoadedPages] = useState(1);
  const companyPath = useInboxCompanyPath();

  const blockedPages = companyIds.flatMap((companyId) =>
    Array.from({ length: loadedPages }, (_, page) => ({ companyId, offset: page * BLOCKED_LIST_LIMIT })),
  );
  const blockedQueries = useQueries({
    queries: blockedPages.map(({ companyId, offset }) => ({
      queryKey: [...queryKeys.issues.listBlockedAttention(companyId), "live-descendant-summary", issueFilters.showAgentCreatedTasks, offset],
      queryFn: () =>
        issuesApi.list(companyId, {
          attention: "blocked",
          includeRoutineExecutions: true,
          includeAgentCreatedTasks: issueFilters.showAgentCreatedTasks,
          includeParticipatedTasks: true,
          includeBlockedInboxAttention: true,
          includeBlockedBy: true,
          includeLiveDescendantSummary: true,
          limit: BLOCKED_LIST_LIMIT,
          offset,
        }),
    })),
  });
  const answeredQueries = blockedQueries.filter((query) => query.data !== undefined);
  const blockedIssues = answeredQueries.flatMap((query) => query.data ?? []);
  const blockedFailures = blockedQueries.flatMap((query, index) => query.error
    ? [{ companyId: blockedPages[index]!.companyId, error: query.error }]
    : []);
  const hasData = answeredQueries.length > 0;
  const blockedQuery = {
    data: hasData ? blockedIssues : undefined,
    isLoading: !hasData && blockedQueries.some((query) => query.isLoading),
    error: !hasData ? blockedFailures[0]?.error ?? null : null,
    failures: blockedFailures,
    hasMore: blockedPages.some((page, index) => page.offset === (loadedPages - 1) * BLOCKED_LIST_LIMIT
      && blockedQueries[index]?.data?.length === BLOCKED_LIST_LIMIT),
    status: hasData ? "success" as const : blockedFailures.length > 0 ? "error" as const : "pending" as const,
    fetchStatus: blockedQueries.some((query) => query.fetchStatus === "fetching") ? "fetching" as const
      : blockedQueries.some((query) => query.fetchStatus === "paused") ? "paused" as const : "idle" as const,
    failureReason: blockedQueries.find((query) => query.failureReason)?.failureReason ?? null,
    refetch: () => Promise.all(blockedQueries.map((query) => query.refetch())),
  };
  const isLoading = blockedQuery.isLoading;
  const blockedView = useQueryView(blockedQuery);
  const partialFailure = blockedQuery.failures.length > 0 && hasData ? (
    <div data-testid="blocked-inbox-partial-error" role="alert" className="flex items-center gap-2 rounded-md border border-amber-300/70 bg-amber-50/90 p-3 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {T("components.BlockedInboxView.couldnTLoadThe")} {[...new Set(blockedQuery.failures.map((failure) => failure.companyId))].join(", ")}.
        {" "}{describeError(blockedQuery.failures[0]!.error, { action: T("components.BlockedInboxView.loadTheBlockedTab") }).body}
      </span>
      <Button type="button" variant="outline" size="sm" className="h-7 shrink-0" onClick={blockedView.retry} disabled={blockedView.isFetching}>
        {blockedView.isFetching ? T("components.BlockedInboxView.trying") : T("components.BlockedInboxView.tryAgain")}
      </Button>
    </div>
  ) : null;
  const loadMore = blockedQuery.hasMore ? (
    <div className="flex justify-center">
      <Button type="button" variant="outline" size="sm" disabled={blockedView.isFetching} onClick={() => setLoadedPages((count) => count + 1)}>
        {blockedView.isFetching ? T("components.coordinator.CoordinatorConversationTasksPanel.loading") : T("components.coordinator.CoordinatorConversationTasksPanel.loadMoreTasks")}
      </Button>
    </div>
  ) : null;

  const allRows = useMemo(() => buildBlockedInboxRows(blockedIssues), [blockedIssues]);
  const filteredRows = useMemo(
    () => allRows.filter((row) => blockedRowMatchesSearch(row, searchQuery)),
    [allRows, searchQuery],
  );
  const updatedFilterNow = useIssueUpdatedFilterNow(blockedIssues, issueFilters.updatedWithin);
  const issueFilteredRows = useMemo(() => {
    const visibleIssueIds = new Set(
      applyIssueFilters(
        filteredRows.map((row) => row.issue),
        issueFilters,
        currentUserId,
        false,
        liveIssueIds,
        workspaceFilterContext,
        updatedFilterNow,
      ).map((issue) => issue.id),
    );
    return filteredRows.filter((row) => visibleIssueIds.has(row.issue.id));
  }, [currentUserId, filteredRows, issueFilters, liveIssueIds, workspaceFilterContext, updatedFilterNow]);
  const sortedRows = useMemo(() => sortBlockedInboxRows(issueFilteredRows, sortBy), [issueFilteredRows, sortBy]);
  const groups = useMemo(
    () => groupBlockedInboxRows(issueFilteredRows, sortBy),
    [issueFilteredRows, sortBy],
  );
  const nestedRoot = useMemo(() => buildBlockedInboxNesting(sortedRows), [sortedRows]);
  const nestedGroups = useMemo(
    () => groups.map((group) => ({ ...group, nested: buildBlockedInboxNesting(group.rows) })),
    [groups],
  );

  const toggleVariant = (variant: string) => {
    setCollapsedVariants((prev) => {
      const next = new Set(prev);
      if (next.has(variant)) next.delete(variant);
      else next.add(variant);
      return next;
    });
  };

  const toggleBlockedParent = (issueId: string) => {
    setCollapsedBlockedParents((prev) => {
      const next = new Set(prev);
      if (next.has(issueId)) next.delete(issueId);
      else next.add(issueId);
      return next;
    });
  };

  const renderBlockedRowTree = (
    row: BlockedInboxIssueRow,
    depth: number,
    childrenByIssueId: ReadonlyMap<string, BlockedInboxIssueRow[]>,
    seen: ReadonlySet<string>,
  ): ReturnType<typeof BlockedInboxRow>[] => {
    if (seen.has(row.issue.id)) return [];
    const nextSeen = new Set(seen);
    nextSeen.add(row.issue.id);
    const childRows = childrenByIssueId.get(row.issue.id) ?? [];
    const hasChildren = childRows.length > 0;
    const isExpanded = hasChildren && !collapsedBlockedParents.has(row.issue.id);
    const node = (
      <BlockedInboxRow
        key={row.issue.id}
        row={row}
        issueLinkState={issueLinkState}
        companyPath={companyPath}
        agentNameById={agentNameById} agents={agents}
        userLabelById={userLabelById}
        liveIssueIds={liveIssueIds}
        subtreeLiveCounts={subtreeLiveCounts}
        showStatusColumn={showStatusColumn}
        showIdentifierColumn={showIdentifierColumn}
        showUpdatedColumn={showUpdatedColumn}
        presentation={presentation}
        depth={depth}
        hasChildren={hasChildren}
        isExpanded={isExpanded}
        childCount={childRows.length}
        onToggleCollapse={hasChildren ? () => toggleBlockedParent(row.issue.id) : undefined}
      />
    );
    if (!isExpanded) return [node];
    return [
      node,
      ...childRows.flatMap((child) => renderBlockedRowTree(child, depth + 1, childrenByIssueId, nextSeen)),
    ];
  };

  // A loaded list stays on screen through a failed refetch; an outage before
  // the first load shows the skeleton, and only a real failure shows copy.
  if (isLoading || blockedView.kind === "reconnecting") {
    return (
      <div data-testid="blocked-inbox-loading" className="space-y-3" aria-busy="true">
        {Array.from({ length: 3 }).map((_, groupIdx) => (
          <div key={groupIdx} className="space-y-1">
            <div className="h-4 w-40 animate-pulse rounded bg-muted/70" />
            {Array.from({ length: 2 }).map((__, rowIdx) => (
              <div
                key={rowIdx}
                className={cn(
                  "flex items-center gap-3 px-3 py-2.5 sm:px-4",
                  presentation === "legacy" && "border-b border-border/60",
                )}
              >
                <div className="h-3.5 w-3.5 animate-pulse rounded-full bg-muted" />
                <div className="h-4 w-16 animate-pulse rounded bg-muted/70" />
                <div className="h-4 w-32 animate-pulse rounded-md bg-muted/70" />
                <div className="h-4 flex-1 animate-pulse rounded bg-muted/60" />
                <div className="hidden h-3 w-24 animate-pulse rounded bg-muted/60 sm:block" />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (blockedView.kind === "error") {
    return (
      <div
        data-testid="blocked-inbox-error"
        role="alert"
        className="flex flex-col gap-2 rounded-md border border-amber-300/70 bg-amber-50/90 p-4 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="flex-1 space-y-1">
            <p className="text-sm font-medium">{T("components.BlockedInboxView.couldnTLoadThe")}</p>
            <p className="text-xs opacity-80">
              {T("components.BlockedInboxView.otherInboxTabsStill")} {describeError(blockedView.error, { action: T("components.BlockedInboxView.loadTheBlockedTab") }).body}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 shrink-0 border-amber-400/70 bg-white/40 text-amber-900 hover:bg-white/70 dark:bg-amber-500/20 dark:text-amber-100"
            onClick={blockedView.retry}
            disabled={blockedView.isFetching}
          >
            {blockedView.isFetching ? T("components.BlockedInboxView.trying") : T("components.BlockedInboxView.tryAgain")}
          </Button>
        </div>
      </div>
    );
  }

  if (allRows.length === 0) {
    return (
      <div className="space-y-3">
        {partialFailure}
        <Card
          data-testid="blocked-inbox-empty"
          className="items-center gap-3 border-border/70 bg-card/40 px-6 py-10 text-center"
        >
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">{T("components.BlockedInboxView.noWorkIsStopped")}</p>
            <p className="text-xs text-muted-foreground">
              {T("components.BlockedInboxView.tasksThatNeedA")}
            </p>
          </div>
        </Card>
        {loadMore}
      </div>
    );
  }

  if (groups.length === 0) {
    return (
      <div className="space-y-3">
        {partialFailure}
        <Card
          data-testid="blocked-inbox-no-search-results"
          className="block border-border/70 bg-card/40 px-4 py-6 text-center text-sm text-muted-foreground"
        >
          {T("components.BlockedInboxView.noStoppedItemsMatch")}
        </Card>
        {loadMore}
      </div>
    );
  }

  return (
    <div data-testid="blocked-inbox" className="space-y-3">
      {partialFailure}
      <div className="overflow-hidden rounded-xl">
        {groupBy === "none" ? (
          nestedRoot.displayRows.flatMap((row) => renderBlockedRowTree(row, 0, nestedRoot.childrenByIssueId, new Set()))
        ) : (
          nestedGroups.map((group) => {
            const isCollapsed = collapsedVariants.has(group.variant);
            return (
              <div key={group.variant} data-testid={`blocked-inbox-group-${group.variant}`}>
                <div className={presentation === "task" ? "rounded-lg px-3 sm:pl-0 sm:pr-4" : "px-3 sm:px-4"}>
                  <IssueGroupHeader
                    label={`${group.label} · ${group.rows.length}`}
                    collapsible
                    collapsed={isCollapsed}
                    onToggle={() => toggleVariant(group.variant)}
                  />
                </div>
                {!isCollapsed && (
                  <div>
                    {group.nested.displayRows.flatMap((row) =>
                      renderBlockedRowTree(row, 0, group.nested.childrenByIssueId, new Set()),
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      {loadMore}
    </div>
  );
}

interface BlockedInboxRowProps {
  row: BlockedInboxIssueRow;
  issueLinkState: unknown;
  companyPath: (companyId: string, path: string) => string;
  agentNameById: ReadonlyMap<string, string>;
  agents?: import("./AgentAvatar").AvatarAgent[];
  userLabelById?: ReadonlyMap<string, string>;
  liveIssueIds: ReadonlySet<string>;
  subtreeLiveCounts: ReadonlyMap<string, number>;
  showStatusColumn: boolean;
  showIdentifierColumn: boolean;
  showUpdatedColumn: boolean;
  presentation: IssueRowPresentation;
  /** Ancestor depth in the blocked parent/child tree; 0 for a root row. */
  depth?: number;
  /** Whether this row has at least one child also present in the blocked list. */
  hasChildren?: boolean;
  /** Whether this row's children are currently rendered below it. */
  isExpanded?: boolean;
  /** Number of direct children, shown as a count badge while collapsed. */
  childCount?: number;
  /** Collapses/expands this row's children; omitted when hasChildren is false. */
  onToggleCollapse?: () => void;
}

function resolveOwnerName(
  row: BlockedInboxIssueRow,
  agentNameById: ReadonlyMap<string, string>,
  userLabelById?: ReadonlyMap<string, string>,
): { label: string | null; isAgent: boolean } {
  const owner = row.attention.owner;
  if (owner.label) return { label: owner.label, isAgent: owner.type === "agent" };
  if (owner.agentId) {
    return { label: agentNameById.get(owner.agentId) ?? null, isAgent: true };
  }
  if (owner.userId) {
    return { label: userLabelById?.get(owner.userId) ?? null, isAgent: false };
  }
  return { label: null, isAgent: false };
}

function BlockedInboxRow({
  row,
  issueLinkState,
  companyPath,
  agentNameById,
  agents,
  userLabelById,
  liveIssueIds,
  subtreeLiveCounts,
  showStatusColumn,
  showIdentifierColumn,
  showUpdatedColumn,
  presentation,
  depth = 0,
  hasChildren = false,
  isExpanded = false,
  childCount = 0,
  onToggleCollapse,
}: BlockedInboxRowProps) {
  const { label: ownerName, isAgent } = resolveOwnerName(row, agentNameById, userLabelById);
  const stoppedAge = formatStoppedAge(row.attention.stoppedSinceAt);
  const blockerAttention = resolveInboxIssueBlockerAttention(row.issue, {
    isLive: liveIssueIds.has(row.issue.id),
    loadedSubtreeLiveCount: subtreeLiveCounts.get(row.issue.id) ?? 0,
  });

  const collapseButton = hasChildren && onToggleCollapse ? (
    <button
      type="button"
      data-slot="icon-button"
      data-testid="blocked-row-collapse-toggle"
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
      aria-label={isExpanded
        ? T("components.BlockedInboxView.collapseSubTasks")
        : T("components.BlockedInboxView.expandSubTasks")}
      aria-expanded={isExpanded}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggleCollapse();
      }}
    >
      <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", isExpanded && "rotate-90")} aria-hidden="true" />
    </button>
  ) : null;

  const desktopTrailing = (
    <span className="flex shrink-0 items-center gap-3 text-xs">
      <span
        className="hidden w-(--sz-10_5rem) shrink-0 justify-start sm:inline-flex"
        data-testid="blocked-row-reason-column"
      >
        <BlockedReasonChip
          reason={row.attention.reason}
          severity={row.attention.severity}
          className="max-w-full"
        />
      </span>
      {ownerName ? (
        <span className="hidden w-(--sz-150px) min-w-0 items-center text-muted-foreground sm:inline-flex">
          {isAgent ? <AgentIdentity agent={agents?.find((agent) => agent.id === row.attention.owner.agentId) ?? { id: row.attention.owner.agentId ?? undefined, name: ownerName }} size="xs" className="max-w-full" /> : <Identity name={ownerName} size="xs" className="max-w-full" />}
        </span>
      ) : (
        <span className="hidden w-(--sz-150px) shrink-0 sm:inline-flex" aria-hidden="true" />
      )}
      {presentation === "legacy" && showUpdatedColumn ? (
        <span className="hidden w-(--sz-5_75rem) text-right text-muted-foreground sm:inline" data-testid="blocked-row-age">
          {stoppedAge}
        </span>
      ) : null}
    </span>
  );

  const mobileMeta = (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      {presentation === "legacy" && <span data-testid="blocked-row-age-mobile">{stoppedAge}</span>}
      {ownerName ? (
        <>
          {presentation === "legacy" && <span aria-hidden="true">·</span>}
          <span
            className={cn(isAgent ? "font-medium text-foreground/90" : null)}
            data-testid="blocked-row-owner-mobile"
          >
            {ownerName}
          </span>
        </>
      ) : null}
    </span>
  );

  return (
    <IssueRow
      issue={row.issue}
      issueLinkState={issueLinkState}
      issueHref={companyPath(row.issue.companyId, createIssueDetailPath(row.issue.identifier ?? row.issue.id))}
      presentation={presentation}
      showDivider={presentation === "legacy"}
      treeGuides={depth}
      chevronInGuide={presentation === "task" && depth > 0 && hasChildren}
      leadingControl={presentation === "task" ? (
        collapseButton ?? <span data-slot="task-row-disclosure-spacer" className="h-4 w-4 shrink-0" aria-hidden="true" />
      ) : undefined}
      statusSlot={presentation === "task"
        ? showStatusColumn
          ? <StatusIcon {...taskStatusIconProps(row.issue)} blockerAttention={blockerAttention} />
          : <span className="inline-flex size-4" aria-hidden="true" />
        : undefined}
      showIdentifier={presentation === "task" ? showIdentifierColumn : undefined}
      desktopMetaLeading={presentation === "legacy" ? (
        <>
          {depth === 0 && collapseButton ? collapseButton : <span className="block w-4 shrink-0" aria-hidden="true" />}
          <BlockedRowDesktopMeta
            row={row}
            blockerAttention={blockerAttention}
            showStatusColumn={showStatusColumn}
            showIdentifierColumn={showIdentifierColumn}
          />
        </>
      ) : undefined}
      mobileLeading={
        <span className="flex shrink-0 items-center gap-1.5 pt-px">
          {presentation === "legacy" && depth === 0 && collapseButton
            ? collapseButton
            : <StatusIcon {...taskStatusIconProps(row.issue)} blockerAttention={blockerAttention} />}
        </span>
      }
      titleSuffix={
        <>
          {hasChildren && !isExpanded ? (
            <span className="ml-1.5 text-xs text-muted-foreground" data-testid="blocked-row-collapsed-count">
              ({childCount} sub-task{childCount !== 1 ? "s" : ""})
            </span>
          ) : null}
          <InboxRowCompanyChip companyId={row.issue.companyId} />
          <BlockedReasonChip
            reason={row.attention.reason}
            severity={row.attention.severity}
            className="ml-2 max-w-(--sz-12rem) align-middle sm:hidden"
          />
        </>
      }
      mobileMeta={mobileMeta}
      mobileTitleMeta={presentation === "task" ? <span data-testid="blocked-row-age-mobile">{stoppedAge}</span> : undefined}
      desktopTrailing={desktopTrailing}
      trailingMeta={presentation === "task" && showUpdatedColumn ? stoppedAge : null}
    />
  );
}

function BlockedRowDesktopMeta({
  row,
  blockerAttention,
  showStatusColumn,
  showIdentifierColumn,
}: {
  row: BlockedInboxIssueRow;
  blockerAttention: Issue["blockerAttention"] | null;
  showStatusColumn: boolean;
  showIdentifierColumn: boolean;
}) {
  const identifier = row.issue.identifier ?? row.issue.id.slice(0, 8);
  return (
    <span className="hidden shrink-0 items-center gap-2 sm:inline-flex">
      {showStatusColumn ? <StatusIcon {...taskStatusIconProps(row.issue)} blockerAttention={blockerAttention} /> : null}
      {showIdentifierColumn ? <span className="font-mono text-xs text-muted-foreground">{identifier}</span> : null}
    </span>
  );
}
