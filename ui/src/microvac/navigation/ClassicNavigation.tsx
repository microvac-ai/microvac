import { isValidElement, useState, type ReactNode } from "react";
import { Check, Eye, EyeOff, LayoutList, SlidersHorizontal, RotateCcw, Search, Compass, House, ListChecks, LayoutGrid, MessagesSquare, FolderOpen, Repeat, Package, Layers, Target, GitBranch, Users, Boxes, Unplug, History } from "lucide-react";
import { SidebarNavItem } from "@/components/SidebarNavItem";
import { SidebarStarredProjects } from "@/components/SidebarStarredProjects";
import { usePrimaryNavOrder } from "@/hooks/usePrimaryNavOrder";
import { useHiddenNavigation } from "@/hooks/useHiddenNavigation";
import { SortablePinnedList, SortablePinnedRow } from "@/components/PinnedNavigationList";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { t as T } from "@/i18n";
import { mergeVisibleOrder } from "@/components/CoordinatorSidebar";
import { cn } from "@/lib/utils";
import { PageCount, PageNavEntry, usePageOccupant } from "@/microvac/pages/PageSlot";

export const CLASSIC_NAV_ORDER = ["search", "home", "dashboard", "responsibilities", "chat", "tasks", "inbox", "decisions", "blocked", "sales", "archify", "floorplan", "publications", "planning", "status", "conference", "projects", "routines", "artifacts", "cases", "goals", "workspaces", "agents", "skills", "apps", "activity"] as const;
export type ClassicNavId = typeof CLASSIC_NAV_ORDER[number];

const labels: Record<ClassicNavId, () => string> = {
  search: () => T("components.Sidebar.search"),
  home: () => T("components.MobileBottomNav.home"),
  responsibilities: () => T("components.responsibilities.DashboardOutline.responsibilities"),
  dashboard: () => T("components.Sidebar.dashboard"), chat: () => T("components.Sidebar.chat"),
  tasks: () => T("components.Sidebar.tasks"), inbox: () => T("components.Sidebar.inbox"),
  decisions: () => T("components.Sidebar.decisions"), blocked: () => T("components.CoordinatorSidebar.blocked"),
  sales: () => T("components.SidebarOrderSettings.sales"), archify: () => "Archify", floorplan: () => "Floorplan", publications: () => "Publications", planning: () => "Planning", status: () => T("components.Sidebar.status"),
  conference: () => T("components.Sidebar.conferenceRoom"), projects: () => T("components.Sidebar.projects"),
  routines: () => T("components.Sidebar.routines"), artifacts: () => T("components.Sidebar.artifacts"),
  cases: () => T("components.Sidebar.cases"), goals: () => T("components.Sidebar.goals"),
  workspaces: () => T("components.Sidebar.workspaces"), agents: () => T("components.Sidebar.agents"),
  skills: () => T("components.Sidebar.skills"), apps: () => "Plugins", activity: () => T("components.Sidebar.audit"),
};

interface ClassicSidebarNavigationProps {
  userId: string | null | undefined;
  companyId: string | null;
  allCompanies: boolean;
  responsibilitiesHome: boolean;
  dashboardItem: ReactNode;
  chatItem: ReactNode;
  tasksItem: ReactNode;
  inboxItem: ReactNode;
  agentChatEnabled: boolean;
  showDecisions: boolean;
  attentionCount: number;
  showStatusCards: boolean;
  conferenceRoomChatEnabled: boolean;
  showCases: boolean;
  showGoalsLink: boolean;
  showWorkspacesLink: boolean;
}

export function ClassicSidebarNavigation(p: ClassicSidebarNavigationProps) {
  return <ClassicNavGroup userId={p.userId} entries={{
    search: <SidebarNavItem to="/search" label={T("components.Sidebar.search")} icon={Search} />,
    home: <SidebarNavItem to="/home" label={T("components.MobileBottomNav.home")} icon={House} />,
    dashboard: p.dashboardItem,
    responsibilities: p.responsibilitiesHome ? <SidebarNavItem to="/responsibilities" label={T("components.responsibilities.DashboardOutline.responsibilities")} icon={Compass} /> : null,
    chat: p.agentChatEnabled ? p.chatItem : null, tasks: p.tasksItem, inbox: p.inboxItem,
    decisions: p.showDecisions ? <PageCount slot="decisions" fallback={p.attentionCount} companyId={p.companyId} allCompanies={p.allCompanies}>{count => <SidebarNavItem to="/decisions" label={T("components.Sidebar.decisions")} icon={ListChecks} badge={count} badgeLabel="decisions" />}</PageCount> : null,
    blocked: <PageNavEntry slot="blocked" companyId={p.companyId} allCompanies={p.allCompanies}>{(entry, count) => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} badge={count} badgeLabel={entry.label.toLowerCase()} badgeTone="danger" />}</PageNavEntry>,
    sales: <PageNavEntry slot="sales" companyId={p.companyId}>{entry => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} />}</PageNavEntry>,
    archify: <PageNavEntry slot="archify" companyId={p.companyId}>{entry => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} />}</PageNavEntry>,
    floorplan: <PageNavEntry slot="floorplan" companyId={p.companyId}>{entry => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} />}</PageNavEntry>,
    publications: <PageNavEntry slot="publications" companyId={p.companyId}>{entry => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} />}</PageNavEntry>,
    planning: <PageNavEntry slot="planning" companyId={p.companyId}>{(entry, count) => <SidebarNavItem to={entry.to} label={entry.label} iconNode={<entry.icon className="h-4 w-4" />} badge={count} badgeLabel={entry.label.toLowerCase()} />}</PageNavEntry>,
    status: p.showStatusCards ? <SidebarNavItem to="/status" label={T("components.Sidebar.status")} icon={LayoutGrid} textBadge="beta" /> : null,
    conference: p.conferenceRoomChatEnabled ? <SidebarNavItem to="/board-chat" label={T("components.Sidebar.conferenceRoom")} icon={MessagesSquare} /> : null,
    projects: <>
      <SidebarNavItem to="/projects" label={T("components.Sidebar.projects")} icon={FolderOpen} />
      <SidebarStarredProjects />
    </>,
    routines: <SidebarNavItem to="/routines" label={T("components.Sidebar.routines")} icon={Repeat} />,
    artifacts: <SidebarNavItem to="/artifacts" label={T("components.Sidebar.artifacts")} icon={Package} />,
    cases: p.showCases ? <SidebarNavItem to="/cases" label={T("components.Sidebar.cases")} icon={Layers} textBadge="beta" /> : null,
    goals: p.showGoalsLink ? <SidebarNavItem to="/goals" label={T("components.Sidebar.goals")} icon={Target} /> : null,
    workspaces: p.showWorkspacesLink ? <SidebarNavItem to="/workspaces" label={T("components.Sidebar.workspaces")} icon={GitBranch} /> : null,
    agents: <SidebarNavItem to="/agents" label={T("components.Sidebar.agents")} icon={Users} />,
    skills: <SidebarNavItem to="/skills" label={T("components.Sidebar.skills")} icon={Boxes} />,
    apps: <SidebarNavItem to="/apps" label="Plugins" icon={Unplug} />,
    activity: <SidebarNavItem to="/activity" label={T("components.Sidebar.audit")} icon={History} />,
  }} />;
}

export function ClassicNavGroup({ userId, entries }: { userId: string | null | undefined; entries: Partial<Record<ClassicNavId, ReactNode>> }) {
  const order = usePrimaryNavOrder(userId, CLASSIC_NAV_ORDER, "classic");
  const hidden = useHiddenNavigation(userId);
  const blocked = usePageOccupant("blocked");
  const sales = usePageOccupant("sales");
  const archify = usePageOccupant("archify");
  const floorplan = usePageOccupant("floorplan");
  const publications = usePageOccupant("publications");
  const planning = usePageOccupant("planning");
  const visible = order.order.filter(id => {
    const entry = entries[id as ClassicNavId];
    if (entry == null || hidden.hidden.has(id)) return false;
    if (isValidElement(entry) && entry.type === PageNavEntry) {
      if (id === "blocked") return !!blocked?.navigation;
      if (id === "sales") return !!sales?.navigation;
      if (id === "archify") return !!archify?.navigation;
      if (id === "floorplan") return !!floorplan?.navigation;
      if (id === "publications") return !!publications?.navigation;
      if (id === "planning") return !!planning?.navigation;
    }
    return true;
  });
  const [editing, setEditing] = useState(false);
  const canEdit = order.canCustomize || hidden.canHide;
  const isEditing = editing && canEdit;
  return <>
    <SortablePinnedList keys={visible} onReorder={next => order.reorder(mergeVisibleOrder(order.order, visible, next))}>
      {visible.map(id => {
        const label = labels[id as ClassicNavId]();
        return <SortablePinnedRow key={id} id={id} label={label} disabled={!isEditing || !order.canCustomize}
          className={cn("relative", isEditing && "[&>a]:pr-20")}
          handleClassName="right-2 size-7 opacity-100" handleIconClassName="size-3.5">
          {handle => <>
            {entries[id as ClassicNavId]}
            {isEditing && hidden.canHide && <button type="button" aria-label={T("components.SidebarOrderSettings.hideLabel", { label })}
              onClick={() => hidden.toggle(id)} className="absolute right-9 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><EyeOff className="size-3.5" /></button>}
            {handle}
          </>}
        </SortablePinnedRow>;
      })}
    </SortablePinnedList>
    {canEdit && <button type="button" aria-pressed={isEditing} onClick={() => setEditing(value => !value)}
      className={cn("mx-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-(length:--text-compact) transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
        isEditing ? "font-medium text-foreground" : "text-muted-foreground")}>
      {isEditing ? <Check className="h-4 w-4 shrink-0" /> : <SlidersHorizontal className="h-4 w-4 shrink-0" />}
      <span className="truncate">{isEditing ? T("components.SidebarOrderSettings.doneCustomizingMenu") : T("components.SidebarOrderSettings.customizeMenu")}</span>
    </button>}
    {order.error && <p role="alert" className="px-4 py-2 text-xs text-destructive">{order.error}</p>}
    {hidden.error && <p role="alert" className="px-4 py-2 text-xs text-destructive">{hidden.error}</p>}
  </>;
}

export function ClassicNavigationSettings({ userId }: { userId: string | null | undefined }) {
  const order = usePrimaryNavOrder(userId, CLASSIC_NAV_ORDER, "classic");
  const hidden = useHiddenNavigation(userId);
  const visible = order.order.filter(id => !hidden.hidden.has(id));
  return <Card className="space-y-6 p-4 sm:p-6">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2"><LayoutList className="h-5 w-5 text-muted-foreground" /><h2 className="text-base font-semibold">{T("components.SidebarOrderSettings.leftMenuOrder")}</h2></div>
      <Button type="button" variant="ghost" size="sm" onClick={() => { order.reset(); hidden.reset(); }} className="gap-1.5 text-muted-foreground"><RotateCcw className="size-3.5" />{T("components.SidebarOrderSettings.resetToDefaultOrder")}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{T("components.SidebarOrderSettings.dragToReorderOr")}</p>
    <SortablePinnedList keys={visible} onReorder={next => order.reorder(mergeVisibleOrder(order.order, visible, next))}>
      <div className="space-y-1">{visible.map(id => {
        const label = labels[id as ClassicNavId]();
        return <SortablePinnedRow key={id} id={id} label={label} className="relative" handleClassName="right-3 size-7" handleIconClassName="size-3.5">{handle => <div className="flex items-center gap-2 rounded-md border border-border/60 bg-background px-3 py-2 pr-20 text-sm">
          <span>{label}</span><button type="button" aria-label={T("components.SidebarOrderSettings.hideLabel", { label })} onClick={() => hidden.toggle(id)} className="absolute right-10 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"><EyeOff className="size-3.5" /></button>{handle}
        </div>}</SortablePinnedRow>;
      })}</div>
    </SortablePinnedList>
    {order.order.filter(id => hidden.hidden.has(id)).map(id => {
      const label = labels[id as ClassicNavId]();
      return <div key={id} className="flex items-center gap-2 rounded-md border border-dashed border-border/60 bg-background px-3 py-2 text-sm text-muted-foreground"><span className="flex-1">{label}</span><button type="button" aria-label={T("components.SidebarOrderSettings.showLabel", { label })} onClick={() => hidden.toggle(id)} className="flex size-7 items-center justify-center rounded-md hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"><Eye className="size-3.5" /></button></div>;
    })}
    {order.error ? <p className="text-xs text-destructive">{order.error}</p> : null}
    {hidden.error ? <p className="text-xs text-destructive">{hidden.error}</p> : null}
  </Card>;
}
