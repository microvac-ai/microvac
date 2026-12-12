import { t as T } from "@/i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Inbox, Boxes, CircleCheck, Compass, EyeOff, Folder, History, LayoutDashboard, MessageCircle, MoreHorizontal, Network, Plus, Repeat, Search, Settings, SquarePen, Unplug, type LucideIcon } from "lucide-react";
import type { Agent, IssueSummary, Project } from "@paperclipai/shared";
import { useCoordinatorAttentionCount } from "@/hooks/useCoordinatorAttentionCount";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { useAgentChatNavigation } from "@/hooks/useAgentChatNavigation";
import { useResponsibilitiesEnabled } from "@/hooks/useResponsibilitiesEnabled";
import { useRecentTasks } from "@/hooks/useRecentTasks";
import { useRecentTaskOpenWarmup } from "@/hooks/useRecentTaskOpenWarmup";
import { projectPinKey, usePinnedNavigation } from "@/hooks/usePinnedNavigation";
import { usePrimaryNavOrder } from "@/hooks/usePrimaryNavOrder";
import { useHiddenNavigation } from "@/hooks/useHiddenNavigation";
import { useDialogActions } from "@/context/DialogContext";
import { useSidebar } from "@/context/SidebarContext";
import { queryKeys } from "@/lib/queryKeys";
import type { RecentTaskEntry } from "@/lib/recent-tasks";
import { Link, useLocation } from "@/lib/router";
import { agentRouteRef, cn, projectRouteRef } from "@/lib/utils";
import { SidebarCompanyMenu } from "./SidebarCompanyMenu";
import { SidebarNavItem } from "./SidebarNavItem";
import { RecentTaskNavItem, recentTaskPathRef } from "./RecentTaskNavItem";
import { SidebarSection } from "./SidebarSection";
import { TruncatedTextMarqueeProvider } from "./TruncatedText";
import { useScrollbarWhileScrolling } from "./side-panel/use-scrollbar-while-scrolling";
import { Flyout, FlyoutContent, FlyoutTrigger, FlyoutAppearanceProvider } from "./ui/flyout";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { StatusIcon } from "./StatusIcon";
import { taskStatusIconProps } from "@/lib/task-status-presentation";
import { AgentAvatar } from "./AgentAvatar";
import { agentChatPinKey } from "./AgentChatPin";
import { PinnedNavigationList, SortablePinnedList, SortablePinnedRow, type PinnedNavigationItem } from "./PinnedNavigationList";
import { companyProjectsQuery } from "@/lib/company-projects-query";
import { NavigationPinButton, type PinControls } from "./NavigationPinButton";
import { SidebarProjectTasks } from "./SidebarProjectTasks";
import { isManuallyPaused } from "@/microvac/project-pause/state";
import { PageCount, PageNavEntry } from "@/microvac/pages/PageSlot";
import { useAllCompaniesMode } from "@/microvac/all-companies/mode";

const NO_RECENT_TASKS: never[] = [];
const TASK_PIN_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const taskPinKey = (companyId: string, id: string) => `task:${companyId}:${id}`;

export const moreDestinations = [
  { get label() { return T("components.CoordinatorSidebar.search"); }, to: "/search", icon: Search },
  { get label() { return T("components.CoordinatorSidebar.dashboard"); }, to: "/dashboard", icon: LayoutDashboard },
  { get label() { return T("components.CoordinatorSidebar.projects"); }, to: "/projects", icon: Folder },
  { get label() { return T("components.CoordinatorSidebar.routines"); }, to: "/routines", icon: Repeat },
  { get label() { return T("components.CoordinatorSidebar.artifacts"); }, to: "/artifacts", icon: Boxes },
  { get label() { return T("components.CoordinatorSidebar.agents"); }, to: "/agents/all", icon: Network },
  { get label() { return T("components.CoordinatorSidebar.skills"); }, to: "/skills", icon: Boxes },
  { label: "Plugins", to: "/apps", icon: Unplug },
  { get label() { return T("components.CoordinatorSidebar.audit"); }, to: "/activity", icon: History },
  { get label() { return T("components.CoordinatorSidebar.settings"); }, to: "/settings", icon: Settings },
] as const;

/** Ids of the sidebar's always-on primary rows, in their built-in default
 * order. `Dashboard` only renders while Responsibilities (experimental) is
 * on; the others are unconditional. Exported so Settings can present and
 * reorder the exact same set the sidebar renders. */
export const PRIMARY_NAV_ORDER = ["dashboard", "chat", "tasks", "inbox", "blocked"] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV_ORDER)[number];
export const PRIMARY_NAV_LABELS: Record<PrimaryNavId, string> = {
  get dashboard() { return T("components.CoordinatorSidebar.dashboard"); },
  get chat() { return T("components.CoordinatorSidebar.chat"); },
  get tasks() { return T("components.CoordinatorSidebar.tasks"); },
  get inbox() { return T("components.CoordinatorSidebar.inbox"); },
  get blocked() { return T("components.CoordinatorSidebar.blocked"); },
};

/**
 * The ids actually rendered in the sidebar, in order: `order` filtered down
 * to rows the account chose to keep. `dashboard` only ever renders while
 * Responsibilities is on, independent of whether the account hid it; a
 * hidden entry stays reachable by its URL and reappears from Settings.
 */
export function getVisiblePrimaryNavIds(
  order: readonly string[],
  hidden: ReadonlySet<string>,
  responsibilitiesHome: boolean,
): PrimaryNavId[] {
  return order.filter(
    (id): id is PrimaryNavId => (id !== "dashboard" || responsibilitiesHome) && !hidden.has(id),
  );
}

/** Reinserts a reordered visible subsequence into the full order, leaving
 * entries outside that subsequence (hidden, or gated off) in their slot. */
export function mergeVisibleOrder(fullOrder: readonly string[], visibleIds: readonly string[], nextVisibleOrder: readonly string[]): string[] {
  const visible = new Set(visibleIds);
  let index = 0;
  return fullOrder.map(id => (visible.has(id) ? nextVisibleOrder[index++]! : id));
}

/** Drag handle + hide button for a primary row, mounted directly in the
 * sidebar (not only in Settings). Reuses the pinned list's drag mechanics and
 * hover-reveal styling. */
function PrimaryNavRow({ id, label, canCustomize, wide, onHide, children }: {
  id: string; label: string; canCustomize: boolean; wide?: boolean; onHide: () => void; children: ReactNode;
}) {
  if (!canCustomize) return <>{children}</>;
  return <SortablePinnedRow id={id} label={label} className="design-sidebar-pinned-row relative"
    handleClassName={wide ? "right-[4.25rem] size-7" : "right-10 size-7"} handleIconClassName="size-3.5">
    {handle => <>
      {children}
      <button type="button" aria-label={T("components.CoordinatorSidebar.hideLabel", { label })} title={T("components.CoordinatorSidebar.hideLabelFromThe", { label })}
        onMouseDown={event => event.stopPropagation()} onClick={onHide}
        className={cn("absolute top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:opacity-100", wide ? "right-10" : "right-3")}>
        <EyeOff className="size-3.5" />
      </button>
      {handle}
    </>}
  </SortablePinnedRow>;
}

export function buildPinnedNavigationItems(
  pins: readonly string[],
  agents: readonly Agent[],
  destinations: readonly { to: string; label: string; icon: LucideIcon }[],
  tasks: readonly IssueSummary[] = [],
  projects: readonly Project[] = [],
): PinnedNavigationItem[] {
  if (!pins.length) return [];
  const keys = new Set(pins);
  const items = new Map<string, PinnedNavigationItem>(destinations.map(item => [item.to, { key: item.to, to: item.to, label: item.label, icon: <item.icon className="size-4" /> }]));
  for (const agent of agents) {
    const key = agentChatPinKey(agent.companyId, agent.id);
    if (keys.has(key)) items.set(key, { key, to: `/chats/${encodeURIComponent(agentRouteRef(agent))}`, label: agent.name, icon: <AgentAvatar agent={agent} size={16} /> });
  }
  for (const task of tasks) {
    const key = taskPinKey(task.companyId, task.id);
    if (keys.has(key)) items.set(key, { key, to: `/issues/${recentTaskPathRef(task)}`, label: task.title, icon: <StatusIcon {...taskStatusIconProps(task)} />, task });
  }
  for (const project of projects) {
    const key = projectPinKey(project);
    if (keys.has(key)) items.set(key, { key, label: project.name, project });
  }
  return pins.flatMap(key => {
    const item = items.get(key);
    return item ? [item] : [];
  });
}

type RecentTaskLink = Omit<RecentTaskEntry, "recordedAt">;

function RecentPinRow({ pinKey, label, pins, children }: { pinKey: string; label: string; pins: PinControls; children: ReactNode }) {
  if (!pins.canPin) return <>{children}</>;
  return <div className="design-sidebar-pin-target relative min-w-0">
    {children}
    <NavigationPinButton pinKey={pinKey} label={label} pins={pins} className="absolute right-3 top-1/2 size-7 -translate-y-1/2" />
  </div>;
}

function RecentTaskPinRow({ task, pins }: { task: RecentTaskLink; pins: PinControls }) {
  return <RecentPinRow pinKey={taskPinKey(task.companyId, task.id)} label={task.title} pins={pins}>
    <RecentTaskNavItem className="design-sidebar-item" task={task} label={task.title} iconNode={<StatusIcon {...taskStatusIconProps(task)} />} />
  </RecentPinRow>;
}

function RecentNavigationList({ children }: { children: ReactNode }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const handleScroll = useScrollbarWhileScrolling();
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    if (!viewport) return;
    const measure = () => {
      viewport.dataset.overflowTop = String(viewport.scrollTop > 1);
      viewport.dataset.overflowBottom = String(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop > 1);
    };
    measure();
    viewport.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(viewport);
    if (contentRef.current) observer?.observe(contentRef.current);
    return () => { viewport.removeEventListener("scroll", measure); observer?.disconnect(); };
  }, []);
  return <div ref={scrollRef} className="design-sidebar-recent-list scrollbar-while-scrolling" onScroll={handleScroll} role="region" aria-label={T("components.CoordinatorSidebar.recents")} tabIndex={0}>
    <div ref={contentRef} className="design-sidebar-recent-content">{children}</div>
  </div>;
}

/** The navigation is a view of the existing records; it never creates a chat
 * or task just because someone visits or switches agents. */
export function CoordinatorSidebar({ children }: { children?: ReactNode }) {
  const { companyId, userId, agents, chats, session } = useAgentChatNavigation();
  const allCompaniesMode = useAllCompaniesMode();
  const unreadChatCount = chats.data?.filter(chat => chat.isUnreadForMe).length ?? 0;
  const pinnedNavigation = usePinnedNavigation(userId);
  const primaryNavOrder = usePrimaryNavOrder(userId, PRIMARY_NAV_ORDER);
  const hiddenNavigation = useHiddenNavigation(userId);
  const pinnedTaskIds = useMemo(() => {
    if (!companyId || !session.isSuccess) return [];
    const prefix = taskPinKey(companyId, "");
    return pinnedNavigation.pins.flatMap(key => {
      if (!key.startsWith(prefix)) return [];
      const id = key.slice(prefix.length);
      return TASK_PIN_ID_PATTERN.test(id) ? [id] : [];
    });
  }, [companyId, pinnedNavigation.pins, session.isSuccess]);
  const { data: experimental } = useQuery({
    queryKey: queryKeys.instance.experimentalSettings,
    queryFn: () => instanceSettingsApi.getExperimental(),
  });
  // Responsibilities (experimental) is home, named Dashboard, and leads Chat,
  // Tasks and Inbox. The classic dashboard leaves More: one Dashboard at a time.
  const { enabled: responsibilitiesHome } = useResponsibilitiesEnabled();
  const destinations = useMemo(() => {
    const base = responsibilitiesHome
      ? moreDestinations.filter((item) => item.to !== "/dashboard")
      : moreDestinations;
    return experimental?.enableCases ? [...base, { label: T("components.CoordinatorSidebar.cases"), to: "/cases", icon: Boxes }] : base;
  }, [experimental?.enableCases, responsibilitiesHome]);
  const visiblePrimaryIds = useMemo(
    () => getVisiblePrimaryNavIds(primaryNavOrder.order, hiddenNavigation.hidden, responsibilitiesHome),
    [primaryNavOrder.order, hiddenNavigation.hidden, responsibilitiesHome],
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const [recentsOpen, setRecentsOpen] = useState(true);
  const moreContentRef = useRef<HTMLDivElement>(null);
  const { entries: recentTasks, pinnedTasks } = useRecentTasks({ companyId, userId, pinnedTaskIds });
  const { isMobile, setSidebarOpen } = useSidebar();
  // Warm opens only while the Recents list is on screen.
  const location = useLocation();
  useRecentTaskOpenWarmup({ companyId, userId, tasks: session.isSuccess ? recentTasks : NO_RECENT_TASKS, navigationKey: location.pathname });
  const { openNewIssue } = useDialogActions();
  const attentionCount = useCoordinatorAttentionCount(companyId);
  const { data: projects } = useQuery({ ...companyProjectsQuery(companyId!), enabled: !!companyId });
  const orderedPins = useMemo(() => buildPinnedNavigationItems(pinnedNavigation.pins, agents.data ?? [], destinations,
    pinnedTasks, session.isSuccess ? projects : undefined), [pinnedNavigation.pins, agents.data, destinations, pinnedTasks, projects, session.isSuccess]);
  // Only project IDs and visit times are kept in memory. Labels and task lists
  // always come from the authorized API, scoped to the current person/company.
  const scope = `${companyId}:${userId}`;
  const [projectVisits, setProjectVisits] = useState<{ scope: string; entries: Record<string, number> }>({ scope, entries: {} });
  useEffect(() => {
    const ref = location.pathname.match(/\/projects\/([^/]+)/)?.[1];
    const project = projects?.find(item => item.id === ref || projectRouteRef(item) === ref);
    if (!project) return;
    setProjectVisits(previous => ({ scope, entries: { ...(previous.scope === scope ? previous.entries : {}), [project.id]: Date.now() } }));
  }, [location.pathname, projects, scope]);
  const recents = useMemo(() => {
    const roster = new Map((agents.data ?? []).map(agent => [agent.id, agent]));
    const taskRows = recentTasks.map(task => ({ kind: "task" as const, id: task.id, time: task.recordedAt, task }));
    const chatRows = (chats.data ?? []).flatMap(chat => {
      const agent = chat.conversationAgentId ? roster.get(chat.conversationAgentId) : null;
      return agent ? [{ kind: "chat" as const, id: chat.id, time: new Date(chat.updatedAt).getTime(), agent }] : [];
    });
    const projectRows = (projects ?? []).flatMap(project => projectVisits.scope === scope && projectVisits.entries[project.id]
      ? [{ kind: "project" as const, id: project.id, time: projectVisits.entries[project.id]!, project }] : []);
    // Microvac ADR 0030: manually paused projects sit below the rest.
    const sinks = (row: { kind: string; project?: Project }) => row.kind === "project" && isManuallyPaused(row.project);
    return [...taskRows, ...chatRows, ...projectRows].sort((a, b) => Number(sinks(a)) - Number(sinks(b)) || b.time - a.time);
  }, [agents.data, chats.data, recentTasks, projects, projectVisits, scope]);
  const newTaskButton = <Button type="button" variant="ghost" className="design-sidebar-new-task rounded-lg" aria-label={T("components.CoordinatorSidebar.newTask")} onClick={() => openNewIssue()}>
    <SquarePen aria-hidden />
    <span className="truncate">{T("components.CoordinatorSidebar.newTask")}</span>
  </Button>;
  return <FlyoutAppearanceProvider><TruncatedTextMarqueeProvider><aside className="coordinator-sidebar design-sidebar w-full">
    <div className="design-sidebar-brand">
      <SidebarCompanyMenu showChevron={false} />
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" className="design-sidebar-search" aria-label={T("components.CoordinatorSidebar.globalSearch")} onClick={() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true }))}><Search aria-hidden /></Button></TooltipTrigger><TooltipContent side="right">{T("components.CoordinatorSidebar.searchTasksAgentsProjects")}</TooltipContent></Tooltip>
    </div>
    <nav className="design-sidebar-navigation" aria-label={T("components.CoordinatorSidebar.workspaceNavigation")}>
      <div className="design-sidebar-primary">
        {newTaskButton}
        <div className="design-sidebar-primary my-2">
          <SortablePinnedList keys={visiblePrimaryIds} onReorder={next => primaryNavOrder.reorder(mergeVisibleOrder(primaryNavOrder.order, visiblePrimaryIds, next))}>
            {visiblePrimaryIds.map(id => {
              const label = PRIMARY_NAV_LABELS[id];
              const onHide = () => hiddenNavigation.toggle(id);
              const canCustomize = primaryNavOrder.canCustomize;
              if (id === "dashboard") return <PrimaryNavRow key="dashboard" id={id} label={label} canCustomize={canCustomize} onHide={onHide}>
                <SidebarNavItem className="design-sidebar-item design-sidebar-pinned-item" to="/responsibilities" label={T("components.CoordinatorSidebar.dashboard")} icon={Compass} />
              </PrimaryNavRow>;
              if (id === "chat") return <PrimaryNavRow key="chat" id={id} label={label} canCustomize={canCustomize} onHide={onHide}>
                <SidebarNavItem className="design-sidebar-item design-sidebar-pinned-item" to="/chats" label={T("components.CoordinatorSidebar.chat")} icon={MessageCircle} badge={unreadChatCount} badgeLabel={T("components.CoordinatorSidebar.unreadChats")} />
              </PrimaryNavRow>;
              if (id === "tasks") return <PrimaryNavRow key="tasks" id={id} label={label} canCustomize={canCustomize} wide onHide={onHide}>
                <div className="group/coordinator-new relative">
                  <SidebarNavItem to="/issues" label={T("components.CoordinatorSidebar.tasks")} icon={CircleCheck} className="design-sidebar-item design-sidebar-pinned-item-wide pr-9" />
                  <button type="button" aria-label={T("components.CoordinatorSidebar.newTask")} title={T("components.CoordinatorSidebar.newTask")} onClick={() => openNewIssue()}
                    className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity group-hover/coordinator-new:opacity-100 group-focus-within/coordinator-new:opacity-100 pointer-coarse:opacity-100 hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring"><Plus className="size-4" /></button>
                </div>
              </PrimaryNavRow>;
              if (id === "inbox") return <PrimaryNavRow key="inbox" id={id} label={label} canCustomize={canCustomize} onHide={onHide}>
                <PageCount slot="decisions" fallback={attentionCount} companyId={companyId ?? null} allCompanies={allCompaniesMode}>
                  {(count) => <SidebarNavItem className="design-sidebar-item design-sidebar-pinned-item" to="/decisions" label={T("components.CoordinatorSidebar.inbox")} icon={Inbox} badge={count} badgeLabel="decisions" />}
                </PageCount>
              </PrimaryNavRow>;
              if (id === "blocked") return <PrimaryNavRow key="blocked" id={id} label={label} canCustomize={canCustomize} onHide={onHide}>
                <PageNavEntry slot="blocked" companyId={companyId ?? null} allCompanies={allCompaniesMode}>
                  {(entry, count) => <SidebarNavItem className="design-sidebar-item design-sidebar-pinned-item" to={entry.to} label={entry.label} iconNode={<entry.icon className="size-4" />} badge={count} badgeLabel={entry.label.toLowerCase()} badgeTone="danger" />}
                </PageNavEntry>
              </PrimaryNavRow>;
              return null;
            })}
          </SortablePinnedList>
          {hiddenNavigation.error && <p role="alert" className="px-4 py-2 text-xs text-destructive">{hiddenNavigation.error}</p>}
          {orderedPins.length > 0 && <PinnedNavigationList key={`${companyId}:${userId}`} items={orderedPins} userId={userId} onReorder={pinnedNavigation.reorder} onUnpin={pinnedNavigation.toggle} />}
        </div>
        <Flyout open={moreOpen} onOpenChange={setMoreOpen}>
          <FlyoutTrigger asChild><button type="button" aria-label={T("components.CoordinatorSidebar.moreWorkspacePages")} className="design-sidebar-item flex w-auto items-center gap-2.5 rounded-lg py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring"><MoreHorizontal className="size-4 shrink-0" /><span>{T("components.CoordinatorSidebar.more")}</span></button></FlyoutTrigger>
          <FlyoutContent ref={moreContentRef} tabIndex={-1} onOpenAutoFocus={(event) => { event.preventDefault(); moreContentRef.current?.focus(); }} side={isMobile ? "bottom" : "right"} align="start" className="w-56 p-1" aria-label={T("components.CoordinatorSidebar.moreWorkspacePages")}>
            {destinations.map(({ label, to, icon: Icon }, index) => hiddenNavigation.hidden.has(to) ? null : <div key={to}>
                {index === 6 || index === 10 ? <div role="separator" className="my-1 border-t border-border" /> : null}
                <div className="group/navigation-pin relative flex items-center rounded-sm transition-colors hover:bg-accent">
                  <Link to={to} onClick={() => { setMoreOpen(false); if (isMobile) setSidebarOpen(false); }} className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2 py-1.5 pr-16 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Icon className="size-4 shrink-0 text-muted-foreground" />{label}
                  </Link>
                  <button type="button" aria-label={T("components.CoordinatorSidebar.hideLabel", { label })} title={T("components.CoordinatorSidebar.hideLabelFromThe", { label })}
                    onClick={() => hiddenNavigation.toggle(to)}
                    className="absolute right-8 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-foreground group-hover/navigation-pin:opacity-100 group-focus-within/navigation-pin:opacity-100 pointer-coarse:opacity-100">
                    <EyeOff className="size-3.5" />
                  </button>
                  <NavigationPinButton pinKey={to} label={label} pins={pinnedNavigation} className="absolute right-0.5 top-1/2 size-8 -translate-y-1/2 rounded-sm opacity-0 transition-opacity group-hover/navigation-pin:opacity-100 group-focus-within/navigation-pin:opacity-100 pointer-coarse:opacity-100" />
                </div>
              </div>)}
          </FlyoutContent>
        </Flyout>
      </div>
      {pinnedNavigation.error && <p role="alert" className="px-4 py-2 text-xs text-destructive">{pinnedNavigation.error}</p>}
      {session.isSuccess && recents.length > 0 && <div className="design-sidebar-recents"><SidebarSection label={T("components.CoordinatorSidebar.recents")} collapsible={{ open: recentsOpen, onOpenChange: setRecentsOpen }}>
        <RecentNavigationList>
        {recents.map(item => item.kind === "task"
          ? <RecentTaskPinRow key={`${scope}:${item.id}`} task={item.task} pins={pinnedNavigation} />
          : item.kind === "chat"
            ? <RecentPinRow key={item.id} pinKey={agentChatPinKey(item.agent.companyId, item.agent.id)} label={item.agent.name} pins={pinnedNavigation}>
                <SidebarNavItem className="design-sidebar-item" to={`/chats/${encodeURIComponent(agentRouteRef(item.agent))}`} label={item.agent.name} iconNode={<AgentAvatar agent={item.agent} size={16} />} />
              </RecentPinRow>
            : <SidebarProjectTasks key={`${scope}:${item.id}`} project={item.project} userId={userId}
                renderTask={task => <RecentTaskPinRow task={task} pins={pinnedNavigation} />}
                renderRow={toggle => <RecentPinRow pinKey={projectPinKey(item.project)} label={item.project.name} pins={pinnedNavigation}>
                  {toggle}
                </RecentPinRow>} />)}
        </RecentNavigationList>
      </SidebarSection></div>}
      {children}
    </nav>
  </aside></TruncatedTextMarqueeProvider></FlyoutAppearanceProvider>;
}
