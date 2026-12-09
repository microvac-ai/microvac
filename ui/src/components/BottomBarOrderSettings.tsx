import { useMemo } from "react";
import { Eye, EyeOff, ListChecks, RotateCcw } from "lucide-react";
import { SortablePinnedList, SortablePinnedRow } from "@/components/PinnedNavigationList";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useBottomBarLayout } from "@/microvac/bottom-bar/useBottomBar";
import { useBottomBarOrder } from "@/hooks/useBottomBarOrder";
import { useHiddenBottomBar } from "@/hooks/useHiddenBottomBar";
import { useResolvedViewerId } from "@/hooks/useResolvedViewerId";

/** The upstream destinations, in the order `MobileBottomNav` falls back to without an instance layout. */
export const BOTTOM_BAR_DEFAULT_ORDER = ["home", "chat", "new-task", "tasks", "agents", "inbox", "decisions"] as const;

const BOTTOM_BAR_LABELS: Record<string, string> = {
  home: "Home",
  chat: "Chat",
  "new-task": "New task",
  tasks: "Tasks",
  agents: "Agents",
  inbox: "Inbox",
  decisions: "Decisions",
};

function BottomBarOrderRow({ id, label, onToggleHidden }: { id: string; label: string; onToggleHidden: () => void }) {
  return (
    <SortablePinnedRow id={id} label={label} className="relative"
      handleClassName="right-3 size-7" handleIconClassName="size-3.5">
      {handle => (
        <div className="flex items-center gap-2 rounded-md border border-border/60 bg-background px-3 py-2 pr-20 text-sm">
          <span>{label}</span>
          <button type="button" aria-label={`Hide ${label}`}
            title={`Hide ${label} from the bottom bar`}
            onMouseDown={event => event.stopPropagation()} onClick={onToggleHidden}
            className="absolute right-10 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <EyeOff className="size-3.5" />
          </button>
          {handle}
        </div>
      )}
    </SortablePinnedRow>
  );
}

/**
 * Settings UI for the mobile bottom bar (MON-1202, `docs/microvac/
 * decisions.md`, "Bottom bar"): order and visibility of its entries,
 * per account. Hiding never removes the route: a hidden entry stays
 * reachable by its URL and reappears here. Saved to this browser, for
 * this account; `MobileBottomNav` falls back to the full bar rather than
 * rendering empty if hiding would clear it.
 */
export function BottomBarOrderSettings() {
  const viewer = useResolvedViewerId();
  const layout = useBottomBarLayout();
  const defaultOrder = useMemo(() => {
    const extra = layout.entries.map(entry => entry.id).filter(id => !(BOTTOM_BAR_DEFAULT_ORDER as readonly string[]).includes(id));
    return [...BOTTOM_BAR_DEFAULT_ORDER, ...extra];
  }, [layout.entries]);
  const labels = useMemo(() => {
    const map = { ...BOTTOM_BAR_LABELS };
    for (const entry of layout.entries) map[entry.id] ??= entry.label;
    return map;
  }, [layout.entries]);

  const order = useBottomBarOrder(viewer.userId, defaultOrder);
  const hiddenBar = useHiddenBottomBar(viewer.userId);
  const visibleOrder = useMemo(() => order.order.filter(id => !hiddenBar.hidden.has(id)), [order.order, hiddenBar.hidden]);
  const hiddenIds = useMemo(() => order.order.filter(id => hiddenBar.hidden.has(id)), [order.order, hiddenBar.hidden]);

  function resetToDefault() {
    order.reset();
    hiddenBar.reset();
  }

  if (!viewer.loaded) {
    return <div className="text-sm text-muted-foreground">Loading bottom bar preferences...</div>;
  }
  if (!viewer.userId) {
    return null;
  }

  return (
    <Card className="space-y-6 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListChecks className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-base font-semibold">Bottom bar order</h2>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={resetToDefault} className="gap-1.5 text-muted-foreground">
          <RotateCcw className="size-3.5" />Reset to default order
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Drag to reorder, or hide an entry — it stays reachable by its URL and can be brought back here. This is saved to this browser, for your account.
      </p>

      <div className="space-y-2">
        <SortablePinnedList keys={visibleOrder} onReorder={next => order.reorder([...next, ...hiddenIds])}>
          <div className="space-y-1">
            {visibleOrder.map(id => (
              <BottomBarOrderRow key={id} id={id} label={labels[id] ?? id} onToggleHidden={() => hiddenBar.toggle(id)} />
            ))}
          </div>
        </SortablePinnedList>
        {hiddenIds.length > 0 && (
          <div className="space-y-1 pt-1">
            {hiddenIds.map(id => (
              <div key={id} className="flex items-center gap-2 rounded-md border border-dashed border-border/60 bg-background px-3 py-2 pr-3 text-sm text-muted-foreground">
                <span className="flex-1">{labels[id] ?? id}</span>
                <button type="button" aria-label={`Show ${labels[id] ?? id}`} title={`Show ${labels[id] ?? id} in the bottom bar`}
                  onClick={() => hiddenBar.toggle(id)}
                  className="flex size-7 items-center justify-center rounded-md hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  <Eye className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {order.error ? <p className="text-xs text-destructive">{order.error}</p> : null}
        {hiddenBar.error ? <p className="text-xs text-destructive">{hiddenBar.error}</p> : null}
      </div>
    </Card>
  );
}
