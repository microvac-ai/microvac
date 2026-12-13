import { useMemo } from "react";
import { ClassicNavigationSettings } from "@/microvac/navigation/ClassicNavigation";
import { Eye, EyeOff, LayoutList, RotateCcw } from "lucide-react";
import {
  PRIMARY_NAV_LABELS,
  PRIMARY_NAV_ORDER,
  buildPinnedNavigationItems,
  getVisiblePrimaryNavIds,
  mergeVisibleOrder,
  moreDestinations,
  type PrimaryNavId,
} from "@/components/CoordinatorSidebar";
import { NavigationPinButton } from "@/components/NavigationPinButton";
import { PinnedNavigationList, SortablePinnedList, SortablePinnedRow } from "@/components/PinnedNavigationList";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCoordinatorWorkspaceEnabled } from "@/hooks/useCoordinatorWorkspaceEnabled";
import { useHiddenNavigation } from "@/hooks/useHiddenNavigation";
import { usePinnedNavigation } from "@/hooks/usePinnedNavigation";
import { usePrimaryNavOrder } from "@/hooks/usePrimaryNavOrder";
import { useResponsibilitiesEnabled } from "@/hooks/useResponsibilitiesEnabled";
import { t as T } from "@/i18n";

function PrimaryOrderRow({ id, hidden, onToggleHidden }: { id: PrimaryNavId; hidden: boolean; onToggleHidden: () => void }) {
  return (
    <SortablePinnedRow id={id} label={PRIMARY_NAV_LABELS[id]} className="relative"
      handleClassName="right-3 size-7" handleIconClassName="size-3.5">
      {handle => (
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-background px-3 py-2 pr-20 text-sm">
          <span className={hidden ? "text-muted-foreground" : undefined}>{PRIMARY_NAV_LABELS[id]}</span>
          <button type="button" aria-label={hidden ? T("components.SidebarOrderSettings.showId", { id: PRIMARY_NAV_LABELS[id] }) : T("components.SidebarOrderSettings.hideId", { id: PRIMARY_NAV_LABELS[id] })}
            title={hidden ? T("components.SidebarOrderSettings.showIdInThe", { id: PRIMARY_NAV_LABELS[id] }) : T("components.SidebarOrderSettings.hideIdFromThe", { id: PRIMARY_NAV_LABELS[id] })}
            onMouseDown={event => event.stopPropagation()} onClick={onToggleHidden}
            className="absolute right-10 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
          </button>
          {handle}
        </div>
      )}
    </SortablePinnedRow>
  );
}

/**
 * Settings UI for the left (coordinator) sidebar's menu: order and
 * visibility of the five always-on rows (Dashboard/Chat/Tasks/Inbox/Blocked)
 * and the "more" pages — plus which "more" pages are pinned into the main
 * list, in what order. Hiding never removes the route: a hidden entry stays
 * reachable by its URL and reappears here. Starred chats, tasks and projects
 * keep reordering in place in the sidebar (their pin button), since that
 * list depends on live data this page does not load.
 */
export function SidebarOrderSettings() {
  const workspace = useCoordinatorWorkspaceEnabled();
  const responsibilities = useResponsibilitiesEnabled();
  const userId = workspace.enabled ? workspace.userId ?? null : null;
  const primaryOrder = usePrimaryNavOrder(userId, PRIMARY_NAV_ORDER);
  const pins = usePinnedNavigation(userId);
  const hiddenNav = useHiddenNavigation(userId);

  const primaryRowIds = useMemo(
    () => primaryOrder.order.filter(id => id !== "dashboard" || responsibilities.enabled) as PrimaryNavId[],
    [primaryOrder.order, responsibilities.enabled],
  );
  const visiblePrimaryOrder = useMemo(
    () => getVisiblePrimaryNavIds(primaryOrder.order, hiddenNav.hidden, responsibilities.enabled),
    [primaryOrder.order, hiddenNav.hidden, responsibilities.enabled],
  );
  const pinnedItems = useMemo(
    () => buildPinnedNavigationItems(pins.pins, [], moreDestinations),
    [pins.pins],
  );

  function resetToDefault() {
    primaryOrder.reset();
    hiddenNav.reset();
  }

  if (!workspace.loaded || !responsibilities.loaded) {
    return <div className="text-sm text-muted-foreground">{T("components.SidebarOrderSettings.loadingSidebarPreferences")}</div>;
  }

  if (!workspace.enabled) {
    return <ClassicNavigationSettings userId={workspace.userId} />;
  }

  return (
    <Card className="space-y-6 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LayoutList className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-base font-semibold">{T("components.SidebarOrderSettings.leftMenuOrder")}</h2>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={resetToDefault} className="gap-1.5 text-muted-foreground">
          <RotateCcw className="size-3.5" />{T("components.SidebarOrderSettings.resetToDefaultOrder")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {T("components.SidebarOrderSettings.dragToReorderOr")}
      </p>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">{T("components.SidebarOrderSettings.mainRows")}</p>
        <SortablePinnedList keys={visiblePrimaryOrder} onReorder={next => primaryOrder.reorder(mergeVisibleOrder(primaryOrder.order, visiblePrimaryOrder, next))}>
          <div className="space-y-1">
            {visiblePrimaryOrder.map(id => <PrimaryOrderRow key={id} id={id} hidden={false} onToggleHidden={() => hiddenNav.toggle(id)} />)}
          </div>
        </SortablePinnedList>
        {primaryRowIds.filter(id => hiddenNav.hidden.has(id)).length > 0 && (
          <div className="space-y-1 pt-1">
            {primaryRowIds.filter(id => hiddenNav.hidden.has(id)).map(id => (
              <div key={id} className="flex items-center gap-2 rounded-md border border-dashed border-border/60 bg-background px-3 py-2 pr-3 text-sm text-muted-foreground">
                <span className="flex-1">{PRIMARY_NAV_LABELS[id]}</span>
                <button type="button" aria-label={T("components.SidebarOrderSettings.showId", { id: PRIMARY_NAV_LABELS[id] })} title={T("components.SidebarOrderSettings.showIdInThe", { id: PRIMARY_NAV_LABELS[id] })}
                  onClick={() => hiddenNav.toggle(id)}
                  className="flex size-7 items-center justify-center rounded-md hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  <Eye className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {primaryOrder.error ? <p className="text-xs text-destructive">{primaryOrder.error}</p> : null}
        {hiddenNav.error ? <p className="text-xs text-destructive">{hiddenNav.error}</p> : null}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">{T("components.SidebarOrderSettings.pinnedInThisOrder")}</p>
        {pinnedItems.length > 0
          ? <PinnedNavigationList items={pinnedItems} userId={userId} onReorder={pins.reorder} onUnpin={pins.toggle} />
          : <p className="text-sm text-muted-foreground">{T("components.SidebarOrderSettings.pinAPageBelow")}</p>}
        {pins.error ? <p className="text-xs text-destructive">{pins.error}</p> : null}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">{T("components.SidebarOrderSettings.availablePages")}</p>
        <ul className="divide-y divide-border/60 rounded-md border border-border/60">
          {moreDestinations.map(({ label, to, icon: Icon }) => {
            const hidden = hiddenNav.hidden.has(to);
            return (
              <li key={to} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className={`flex items-center gap-2 text-sm ${hidden ? "text-muted-foreground" : ""}`}>
                  <Icon className="size-4 text-muted-foreground" aria-hidden />
                  {label}
                </span>
                <span className="flex items-center gap-1">
                  <button type="button" aria-label={hidden ? T("components.SidebarOrderSettings.showLabel", { label }) : T("components.SidebarOrderSettings.hideLabel", { label })}
                    title={hidden ? T("components.SidebarOrderSettings.showLabelInThe", { label }) : T("components.SidebarOrderSettings.hideLabelFromThe", { label })}
                    onClick={() => hiddenNav.toggle(to)}
                    className="relative flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                    {hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                  </button>
                  <NavigationPinButton pinKey={to} label={label} pins={pins} className="relative size-8" />
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}
