import { t as T } from "@/i18n";
import { CoordinatorSidebar } from "./CoordinatorSidebar";
import { isWaitingToStart } from "../lib/agent-queue-wait";
import { useCoordinatorWorkspaceEnabled } from "@/hooks/useCoordinatorWorkspaceEnabled";
import {
  Inbox,
  ListChecks,
  CircleCheck,
  Target,
  LayoutDashboard,
  DollarSign,
  History,
  Search,
  SquarePen,
  Network,
  Boxes,
  Repeat,
  Layers,
  GitBranch,
  Package,
  Settings,
  FolderOpen,
  Unplug,
  MessagesSquare,
  MessageCircle,
  GanttChartSquare,
  LayoutGrid,
  Users,
  Compass,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { SidebarSection } from "./SidebarSection";
import { SidebarNavItem } from "./SidebarNavItem";
import { SidebarAgents } from "./SidebarAgents";
import { SidebarProjects } from "./SidebarProjects";
import { SidebarStarredProjects } from "./SidebarStarredProjects";
import { useAgentChatEnabled } from "@/hooks/useAgentChatEnabled";
import { useAgentChatNavigation } from "@/hooks/useAgentChatNavigation";
import { useResponsibilitiesEnabled } from "@/hooks/useResponsibilitiesEnabled";
import { SidebarRecentTasks } from "./SidebarRecentTasks";
import { useDialogActions } from "../context/DialogContext";
import { useCompany } from "../context/CompanyContext";
import { heartbeatsApi } from "../api/heartbeats";
import { instanceSettingsApi } from "../api/instanceSettings";
import { queryKeys } from "../lib/queryKeys";
import { useAttentionBadge } from "../hooks/useAttentionViews";
import { useInboxBadge } from "../hooks/useInboxBadge";
import { useStreamlinedUiEnabled } from "../hooks/useStreamlinedUiEnabled";
import { usePublishSharedQueryData, useSharedPollingQuery } from "../hooks/useSharedPolling";
import { cn } from "../lib/utils";
import { PluginSlotOutlet } from "@/plugins/slots";
import { PluginLauncherOutlet } from "@/plugins/launchers";
import { SidebarCompanyMenu } from "./SidebarCompanyMenu";
import { primarySidebarStyles } from "./primary-sidebar-styles";
import { PageCount, PageNavEntry } from "@/microvac/pages/PageSlot";
import { useAllCompaniesMode } from "@/microvac/all-companies/mode";
import { useCoreUpdateBadge } from "@/microvac/updates/useCoreUpdates";
import { ClassicNavGroup } from "@/microvac/navigation/ClassicNavigation";

export function Sidebar({ children }: { children?: ReactNode }) {
  const { enabled } = useCoordinatorWorkspaceEnabled();
  return enabled ? <CoordinatorSidebar>{children}</CoordinatorSidebar> : <ClassicSidebar>{children}</ClassicSidebar>;
}

function ClassicSidebar({ children }: { children?: ReactNode }) {
  const { userId } = useCoordinatorWorkspaceEnabled();
  const { openNewIssue } = useDialogActions();
  const { enabled: agentChatEnabled } = useAgentChatEnabled();
  const chatNavigation = useAgentChatNavigation();
  const unreadChatCount = chatNavigation.chats.data?.filter(chat => chat.isUnreadForMe).length ?? 0;
  // Every labeled section is collapsible (session-scoped, default open) —
  // one policy across static nav groups and the data-driven sections.
  const [workOpen, setWorkOpen] = useState(true);
  const [organizationOpen, setOrganizationOpen] = useState(true);
  const { selectedCompanyId, selectedCompany } = useCompany();
  const allCompaniesMode = useAllCompaniesMode();
  const coreUpdateBadge = useCoreUpdateBadge();
  const { enabled: streamlinedUiEnabled } = useStreamlinedUiEnabled();
  const inboxBadge = useInboxBadge(selectedCompanyId, allCompaniesMode);
  const { data: experimentalSettings } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  const liveRunsQueryKey = queryKeys.liveRuns(selectedCompanyId!);
  const sharedLiveRuns = useSharedPollingQuery({
    companyId: selectedCompanyId,
    resourceKey: "live-runs",
    queryKey: liveRunsQueryKey,
    enabled: !!selectedCompanyId,
    // Event-sourced via LiveUpdatesProvider (GitHub issue 9627) + reconnect reconcile — no
    // interval poll needed. Polling here also re-armed React Query's timer on
    // every live-event cache write, a major source of steady-state churn.
    refetchInterval: false,
    leaderOnly: true,
  });
  const { data: liveRuns, dataUpdatedAt: liveRunsUpdatedAt } = useQuery({
    queryKey: liveRunsQueryKey,
    queryFn: () => heartbeatsApi.liveRunsForCompany(selectedCompanyId!),
    enabled: sharedLiveRuns.enabled,
    refetchInterval: sharedLiveRuns.refetchInterval,
  });
  usePublishSharedQueryData(sharedLiveRuns, liveRuns, liveRunsUpdatedAt);
  const liveRunCount = (liveRuns ?? []).filter((run) => !isWaitingToStart(run)).length;
  const liveIssueIds = new Set(
    (liveRuns ?? []).flatMap((run) => run.issueId ? [run.issueId] : []),
  );
  const chatRail = agentChatEnabled && streamlinedUiEnabled;
  // The merged Tasks page only exists in the streamlined shell, so the legacy
  // shell keeps its Inbox row even with the flag on.
  const combinedInboxTasks = streamlinedUiEnabled && experimentalSettings?.enableCombinedInboxTasks === true;
  const showWorkspacesLink = experimentalSettings?.enableIsolatedWorkspaces === true;
  const showStatusCards = experimentalSettings?.enableStatusCards === true;
  const goalsLinkPending = experimentalSettings === undefined;
  const showGoalsLink = experimentalSettings?.enableGoalsSidebarLink === true;
  // Decisions (attention home) is an experimental surface (PAP-13481): the nav
  // item is hidden entirely until the flag is enabled (same no-flash pattern as
  // showWorkspacesLink — it defaults hidden, so no placeholder is needed).
  const showDecisions = experimentalSettings?.enableDecisions === true;
  // The shared "For you" badge (PAP-749 Rule 5): same query as the Decisions
  // page and the coordinator navigation, with no midnight reset.
  const { count: attentionCount } = useAttentionBadge(selectedCompanyId, {
    enabled: showDecisions,
    refetchInterval: 60_000,
  });
  const showCases = experimentalSettings?.enableCases === true;
  // Conference Room Chat flag (PAP-136/PAP-137): the Conference Room nav item
  // is a new surface, hidden entirely while the flag is off (same no-flash
  // pattern as showWorkspacesLink above).
  const conferenceRoomChatEnabled = experimentalSettings?.enableConferenceRoomChat === true;
  // Responsibilities (experimental) is home: it leads the primary group with
  // Chat, Tasks and Inbox directly beneath it, and Dashboard moves down into
  // Work. Hidden until the flag is known (no-flash, same as above).
  const { enabled: responsibilitiesHome } = useResponsibilitiesEnabled();

  const chatItem = <SidebarNavItem to="/chats" label={T("components.Sidebar.chat")} icon={MessageCircle} badge={unreadChatCount} badgeLabel={T("components.Sidebar.unreadChats")} />;
  // Combined Inbox + Task List: Inbox is a view inside Tasks, so the
  // unread/failed-run badge rides on Tasks.
  const tasksItem = combinedInboxTasks ? (
    <SidebarNavItem
      to="/issues"
      label={T("components.Sidebar.tasks")}
      icon={CircleCheck}
      badge={inboxBadge.inbox}
      badgeLabel="unread"
      badgeTone={inboxBadge.failedRuns > 0 ? "danger" : "default"}
      alert={inboxBadge.failedRuns > 0}
    />
  ) : (
    <SidebarNavItem to="/issues" label={T("components.Sidebar.tasks")} icon={CircleCheck} />
  );
  const inboxItem = !combinedInboxTasks ? (
    <SidebarNavItem
      to="/inbox"
      label={T("components.Sidebar.inbox")}
      icon={Inbox}
      badge={inboxBadge.inbox}
      badgeLabel="unread"
      badgeTone={inboxBadge.failedRuns > 0 ? "danger" : "default"}
      alert={inboxBadge.failedRuns > 0}
    />
  ) : null;
  // The classic dashboard. With Responsibilities as home that page takes the "Dashboard" name and this row is not shown.
  const dashboardItem = <SidebarNavItem to="/dashboard" label={T("components.Sidebar.dashboard")} icon={LayoutDashboard} liveCount={liveRunCount} />;

  const pluginContext = {
    companyId: selectedCompanyId,
    companyPrefix: selectedCompany?.issuePrefix ?? null,
  };

  return (
    <aside
      className={cn(
        "w-full h-full min-h-0 flex flex-col",
        streamlinedUiEnabled
          ? primarySidebarStyles.surface
          : "border-r border-border bg-background",
      )}
    >
      {/* Top bar: company name, aligned with top sections and borderless.
          Search deliberately does NOT live here:
          the header's spare width goes to the workspace/organization name,
          which is the user's orientation anchor and truncates otherwise.
          Search is the first nav item below instead. */}
      <div className="flex h-(--sz-60px) shrink-0 items-center gap-1 px-3">
        <SidebarCompanyMenu />
      </div>

      <nav className={primarySidebarStyles.nav}>
        <div className={primarySidebarStyles.group}>
          {/* New Task button aligned with nav items */}
          <button
            onClick={() => openNewIssue()}
            data-slot="icon-button"
            className="flex items-center gap-2.5 mx-2 rounded-lg px-2 py-1.5 pointer-coarse:py-1 text-(length:--text-compact) font-medium text-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          >
            <SquarePen className="h-4 w-4 shrink-0" />
            <span className="truncate">{T("components.Sidebar.newTask")}</span>
          </button>
          {!streamlinedUiEnabled ? <SidebarNavItem to="/search" label={T("components.Sidebar.search")} icon={Search} /> : null}
          {streamlinedUiEnabled ? <ClassicNavGroup userId={userId} entries={{
            search: <SidebarNavItem to="/search" label={T("components.Sidebar.search")} icon={Search} />,
            dashboard: responsibilitiesHome ? <SidebarNavItem to="/responsibilities" label={T("components.Sidebar.dashboard")} icon={Compass} /> : dashboardItem,
            chat: agentChatEnabled ? chatItem : null,
            tasks: tasksItem,
            inbox: inboxItem,
            decisions: showDecisions ? <PageCount slot="decisions" fallback={attentionCount} companyId={selectedCompanyId} allCompanies={allCompaniesMode}>{count => <SidebarNavItem to="/decisions" label={T("components.Sidebar.decisions")} icon={ListChecks} badge={count} badgeLabel="decisions" />}</PageCount> : null,
            blocked: <PageNavEntry slot="blocked" companyId={selectedCompanyId} allCompanies={allCompaniesMode}>{(entry, count) => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} badge={count} badgeLabel={entry.label.toLowerCase()} badgeTone="danger" />}</PageNavEntry>,
            sales: <PageNavEntry slot="sales" companyId={selectedCompanyId}>{entry => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} />}</PageNavEntry>,
            status: showStatusCards ? <SidebarNavItem to="/status" label={T("components.Sidebar.status")} icon={LayoutGrid} textBadge="beta" /> : null,
            conference: conferenceRoomChatEnabled ? <SidebarNavItem to="/board-chat" label={T("components.Sidebar.conferenceRoom")} icon={MessagesSquare} /> : null,
            projects: <SidebarNavItem to="/projects" label={T("components.Sidebar.projects")} icon={FolderOpen} />,
            routines: <SidebarNavItem to="/routines" label={T("components.Sidebar.routines")} icon={Repeat} />,
            artifacts: <SidebarNavItem to="/artifacts" label={T("components.Sidebar.artifacts")} icon={Package} />,
            cases: showCases ? <SidebarNavItem to="/cases" label={T("components.Sidebar.cases")} icon={Layers} textBadge="beta" /> : null,
            goals: showGoalsLink ? <SidebarNavItem to="/goals" label={T("components.Sidebar.goals")} icon={Target} /> : null,
            workspaces: showWorkspacesLink ? <SidebarNavItem to="/workspaces" label={T("components.Sidebar.workspaces")} icon={GitBranch} /> : null,
            agents: <SidebarNavItem to="/agents" label={T("components.Sidebar.agents")} icon={Users} />,
            skills: <SidebarNavItem to="/skills" label={T("components.Sidebar.skills")} icon={Boxes} />,
            apps: <SidebarNavItem to="/apps" label="Plugins" icon={Unplug} />,
            activity: <SidebarNavItem to="/activity" label={T("components.Sidebar.audit")} icon={History} />,
          }} /> : <>
          {responsibilitiesHome ? (
            <>
              <SidebarNavItem to="/responsibilities" label={T("components.Sidebar.dashboard")} icon={Compass} />
              {agentChatEnabled ? chatItem : null}
              {tasksItem}
              {inboxItem}
            </>
          ) : (
            <>
              {dashboardItem}
              {inboxItem}
              {agentChatEnabled && !chatRail ? chatItem : null}
            </>
          )}
          {showDecisions ? (
            <PageCount slot="decisions" fallback={attentionCount} companyId={selectedCompanyId} allCompanies={allCompaniesMode}>
              {(count) => (
                <SidebarNavItem
                  to="/decisions"
                  label={T("components.Sidebar.decisions")}
                  icon={ListChecks}
                  badge={count}
                  badgeLabel="decisions"
                />
              )}
            </PageCount>
          ) : null}
          <PageNavEntry slot="blocked" companyId={selectedCompanyId} allCompanies={allCompaniesMode}>
            {(entry, count) => (
              <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} badge={count} badgeLabel={entry.label.toLowerCase()} badgeTone="danger" />
            )}
          </PageNavEntry>
          <PageNavEntry slot="sales" companyId={selectedCompanyId}>
            {(entry) => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} />}
          </PageNavEntry>
          {showStatusCards ? (
            <SidebarNavItem to="/status" label={T("components.Sidebar.status")} icon={LayoutGrid} textBadge="beta" />
          ) : null}
          {conferenceRoomChatEnabled ? (
            <SidebarNavItem to="/board-chat" label={T("components.Sidebar.conferenceRoom")} icon={MessagesSquare} />
          ) : null}
          </>}
        </div>

        <SidebarSection label={T("components.Sidebar.work")} collapsible={{ open: workOpen, onOpenChange: setWorkOpen }}>
          {/* Agent Chat: Chat leads the Work group as a single row — the
              agents you talk to live in the Chat surface's own secondary rail
              (ChatContextualSidebar), not in the primary nav. */}
          {!streamlinedUiEnabled && <>
          {responsibilitiesHome ? null : (
            <>
              {chatRail ? chatItem : null}
              {tasksItem}
            </>
          )}
          {streamlinedUiEnabled ? (
            <>
              <SidebarNavItem to="/projects" label={T("components.Sidebar.projects")} icon={FolderOpen} />
              <SidebarStarredProjects />
            </>
          ) : null}
          <SidebarNavItem to="/routines" label={T("components.Sidebar.routines")} icon={Repeat} />
          <SidebarNavItem to="/artifacts" label={T("components.Sidebar.artifacts")} icon={Package} />
          {showCases ? (
            <SidebarNavItem to="/cases" label={T("components.Sidebar.cases")} icon={Layers} textBadge="beta" />
          ) : null}
          {showGoalsLink ? (
            <SidebarNavItem to="/goals" label={T("components.Sidebar.goals")} icon={Target} />
          ) : goalsLinkPending ? (
            <div
              data-testid="sidebar-goals-placeholder"
              className="h-8 pointer-coarse:h-7"
              aria-hidden="true"
            />
          ) : null}
          {showWorkspacesLink ? (
            <SidebarNavItem to="/workspaces" label={T("components.Sidebar.workspaces")} icon={GitBranch} />
          ) : null}
          </>}
          {streamlinedUiEnabled ? <SidebarStarredProjects /> : null}
          <PluginSlotOutlet
            slotTypes={["sidebar"]}
            context={pluginContext}
            className="flex flex-col gap-0.5"
            itemClassName="text-(length:--text-compact) font-medium"
            missingBehavior="placeholder"
          />
          <PluginLauncherOutlet
            placementZones={["sidebar"]}
            context={pluginContext}
            className="flex flex-col gap-0.5"
            itemClassName="text-(length:--text-compact) font-medium"
          />
        </SidebarSection>

        {children ?? (streamlinedUiEnabled ? <SidebarAgents streamlined /> : null)}

        {streamlinedUiEnabled ? (
          <SidebarRecentTasks companyId={selectedCompanyId} liveIssueIds={liveIssueIds} />
        ) : (
          <>
            <SidebarProjects />
            <SidebarAgents />
            <SidebarSection
              label={T("components.Sidebar.organization")}
              collapsible={{ open: organizationOpen, onOpenChange: setOrganizationOpen }}
            >
              <SidebarNavItem to="/org" label={T("components.Sidebar.org")} icon={Network} />
              <SidebarNavItem to="/apps" label="Plugins" icon={Unplug} />
              <SidebarNavItem to="/timeline" label={T("components.Sidebar.timeline")} icon={GanttChartSquare} />
              <SidebarNavItem to="/costs" label={T("components.Sidebar.costs")} icon={DollarSign} />
              <SidebarNavItem to="/activity" label={T("components.Sidebar.activity")} icon={History} />
              <SidebarNavItem to="/activity/commentary" label={T("components.Sidebar.commentary")} icon={History} />
              <SidebarNavItem {...coreUpdateBadge} to="/company/settings" label={T("components.Sidebar.settings")} icon={Settings} />
            </SidebarSection>
          </>
        )}

        <PluginSlotOutlet
          slotTypes={["sidebarPanel"]}
          context={pluginContext}
          className="flex flex-col gap-3"
          itemClassName="rounded-lg border border-border p-3"
          missingBehavior="placeholder"
        />
      </nav>
    </aside>
  );
}
