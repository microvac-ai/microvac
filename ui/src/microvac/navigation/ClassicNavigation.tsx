import type { ReactNode } from "react";
import { Eye, EyeOff, LayoutList, RotateCcw } from "lucide-react";
import { usePrimaryNavOrder } from "@/hooks/usePrimaryNavOrder";
import { useHiddenNavigation } from "@/hooks/useHiddenNavigation";
import { SortablePinnedList, SortablePinnedRow } from "@/components/PinnedNavigationList";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { t as T } from "@/i18n";
import { mergeVisibleOrder } from "@/components/CoordinatorSidebar";

export const CLASSIC_NAV_ORDER = ["search", "dashboard", "chat", "tasks", "inbox", "decisions", "blocked", "sales", "status", "conference", "projects", "routines", "artifacts", "cases", "goals", "workspaces", "agents", "skills", "apps", "activity"] as const;
export type ClassicNavId = typeof CLASSIC_NAV_ORDER[number];

const labels: Record<ClassicNavId, () => string> = {
  search: () => T("components.Sidebar.search"),
  dashboard: () => T("components.Sidebar.dashboard"), chat: () => T("components.Sidebar.chat"),
  tasks: () => T("components.Sidebar.tasks"), inbox: () => T("components.Sidebar.inbox"),
  decisions: () => T("components.Sidebar.decisions"), blocked: () => T("components.CoordinatorSidebar.blocked"),
  sales: () => T("components.SidebarOrderSettings.sales"), status: () => T("components.Sidebar.status"),
  conference: () => T("components.Sidebar.conferenceRoom"), projects: () => T("components.Sidebar.projects"),
  routines: () => T("components.Sidebar.routines"), artifacts: () => T("components.Sidebar.artifacts"),
  cases: () => T("components.Sidebar.cases"), goals: () => T("components.Sidebar.goals"),
  workspaces: () => T("components.Sidebar.workspaces"), agents: () => T("components.Sidebar.agents"),
  skills: () => T("components.Sidebar.skills"), apps: () => "Plugins", activity: () => T("components.Sidebar.audit"),
};

export function ClassicNavGroup({ userId, entries }: { userId: string | null | undefined; entries: Partial<Record<ClassicNavId, ReactNode>> }) {
  const order = usePrimaryNavOrder(userId, CLASSIC_NAV_ORDER, "classic");
  const hidden = useHiddenNavigation(userId);
  return <>{order.order.filter(id => id in entries && !hidden.hidden.has(id)).map(id => <span key={id} className="contents">{entries[id as ClassicNavId]}</span>)}</>;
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
