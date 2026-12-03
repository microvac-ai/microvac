import { useMemo } from "react";
import { LayoutList } from "lucide-react";
import {
  PRIMARY_NAV_LABELS,
  PRIMARY_NAV_ORDER,
  buildPinnedNavigationItems,
  moreDestinations,
  type PrimaryNavId,
} from "@/components/CoordinatorSidebar";
import { NavigationPinButton } from "@/components/NavigationPinButton";
import { PinnedNavigationList, SortablePinnedList, SortablePinnedRow } from "@/components/PinnedNavigationList";
import { Card } from "@/components/ui/card";
import { useCoordinatorWorkspaceEnabled } from "@/hooks/useCoordinatorWorkspaceEnabled";
import { usePinnedNavigation } from "@/hooks/usePinnedNavigation";
import { usePrimaryNavOrder } from "@/hooks/usePrimaryNavOrder";
import { useResponsibilitiesEnabled } from "@/hooks/useResponsibilitiesEnabled";

function PrimaryOrderRow({ id }: { id: PrimaryNavId }) {
  return (
    <SortablePinnedRow id={id} label={PRIMARY_NAV_LABELS[id]} className="relative"
      handleClassName="right-3 size-7" handleIconClassName="size-3.5">
      {handle => (
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-background px-3 py-2 pr-10 text-sm">
          {PRIMARY_NAV_LABELS[id]}
          {handle}
        </div>
      )}
    </SortablePinnedRow>
  );
}

/**
 * Settings UI for the left (coordinator) sidebar's menu order: the five
 * always-on rows (Dashboard/Chat/Tasks/Inbox/Blocked) and which "more" pages
 * are pinned into the main list, in what order. Starred chats, tasks and
 * projects keep reordering in place in the sidebar (their pin button),
 * since that list depends on live data this page does not load.
 */
export function SidebarOrderSettings() {
  const workspace = useCoordinatorWorkspaceEnabled();
  const responsibilities = useResponsibilitiesEnabled();
  const userId = workspace.enabled ? workspace.userId ?? null : null;
  const primaryOrder = usePrimaryNavOrder(userId, PRIMARY_NAV_ORDER);
  const pins = usePinnedNavigation(userId);

  const visiblePrimaryOrder = useMemo(
    () => primaryOrder.order.filter(id => id !== "dashboard" || responsibilities.enabled) as PrimaryNavId[],
    [primaryOrder.order, responsibilities.enabled],
  );
  const pinnedItems = useMemo(
    () => buildPinnedNavigationItems(pins.pins, [], moreDestinations),
    [pins.pins],
  );

  if (!workspace.loaded || !responsibilities.loaded) {
    return <div className="text-sm text-muted-foreground">Loading sidebar preferences...</div>;
  }

  if (!workspace.enabled) {
    return null;
  }

  return (
    <Card className="space-y-6 p-4 sm:p-6">
      <div className="flex items-center gap-2">
        <LayoutList className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-base font-semibold">Left menu order</h2>
      </div>
      <p className="text-sm text-muted-foreground">
        Drag to reorder. This is saved to this browser, for your account.
      </p>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Main rows</p>
        <SortablePinnedList keys={visiblePrimaryOrder} onReorder={next => primaryOrder.reorder(next)}>
          <div className="space-y-1">
            {visiblePrimaryOrder.map(id => <PrimaryOrderRow key={id} id={id} />)}
          </div>
        </SortablePinnedList>
        {primaryOrder.error ? <p className="text-xs text-destructive">{primaryOrder.error}</p> : null}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Pinned, in this order</p>
        {pinnedItems.length > 0
          ? <PinnedNavigationList items={pinnedItems} userId={userId} onReorder={pins.reorder} onUnpin={pins.toggle} />
          : <p className="text-sm text-muted-foreground">Pin a page below to add it here.</p>}
        {pins.error ? <p className="text-xs text-destructive">{pins.error}</p> : null}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Available pages</p>
        <ul className="divide-y divide-border/60 rounded-md border border-border/60">
          {moreDestinations.map(({ label, to, icon: Icon }) => (
            <li key={to} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="flex items-center gap-2 text-sm">
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                {label}
              </span>
              <NavigationPinButton pinKey={to} label={label} pins={pins} className="relative size-8" />
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
