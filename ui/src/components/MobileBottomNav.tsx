import { t as T } from "@/i18n";
import { useCoordinatorWorkspaceEnabled } from "@/hooks/useCoordinatorWorkspaceEnabled";
import { useMemo } from "react";
import { useCoordinatorAttentionCount } from "@/hooks/useCoordinatorAttentionCount";
import { NavLink, useLocation } from "@/lib/router";
import {
  ListChecks,
  House,
  CircleCheck,
  SquarePen,
  Users,
  MessageCircle,
  Inbox,
} from "lucide-react";
import { useCompany } from "../context/CompanyContext";
import { useDialogActions } from "../context/DialogContext";
import { SIDEBAR_SCROLL_RESET_STATE } from "../lib/navigation-scroll";
import { cn } from "../lib/utils";
import { useInboxBadge } from "../hooks/useInboxBadge";
import { useAgentChatEnabled } from "@/hooks/useAgentChatEnabled";
import { useCombinedInboxTasksEnabled } from "@/hooks/useCombinedInboxTasksEnabled";
import { useCompanyHomePath } from "@/hooks/useCompanyHomePath";
import { useResponsibilitiesEnabled } from "@/hooks/useResponsibilitiesEnabled";
import { Badge } from "@/components/ui/badge";
import { PageCount } from "@/microvac/pages/PageSlot";
import { useBottomBarLayout } from "@/microvac/bottom-bar/useBottomBar";
import { arrangeBottomBar } from "@/microvac/bottom-bar/registry";
import { useBottomBarOrder } from "@/hooks/useBottomBarOrder";
import { useHiddenBottomBar } from "@/hooks/useHiddenBottomBar";

interface MobileBottomNavProps {
  visible: boolean;
}

interface MobileNavLinkItem {
  type: "link";
  /** Id an instance layout lists (Microvac bottom bar registry). */
  id?: string;
  to: string;
  label: string;
  icon: typeof House;
  badge?: number;
  /** Page slot whose plugin supplies the badge count (`badge` is the upstream fallback). */
  slot?: string;
  /** Badge count hook of a plugin entry. */
  useBadge?: (context: { companyId: string | null }) => number | undefined;
}

interface MobileNavActionItem {
  type: "action";
  id?: string;
  label: string;
  icon: typeof SquarePen;
  onClick: () => void;
}

type MobileNavItem = MobileNavLinkItem | MobileNavActionItem;

function MobileNavBadge({ count }: { count: number | undefined }) {
  if (count == null || count <= 0) return null;
  return (
    <Badge
      variant="ghost"
      data-slot="mobile-nav-badge"
      className="pointer-events-none absolute -top-1.5 left-3 min-w-4 bg-primary px-1 py-0.5 text-(length:--text-nano) leading-none tabular-nums text-primary-foreground"
    >
      {count > 99 ? "99+" : count}
    </Badge>
  );
}

/** Badge of a plugin entry: its count hook runs in a component of its own. */
function PluginNavBadge({
  useBadge,
  companyId,
}: {
  useBadge: NonNullable<MobileNavLinkItem["useBadge"]>;
  companyId: string | null;
}) {
  return <MobileNavBadge count={useBadge({ companyId })} />;
}

export function MobileBottomNav({ visible }: MobileBottomNavProps) {
  const location = useLocation();
  const { selectedCompanyId } = useCompany();
  const { openNewIssue } = useDialogActions();
  const { enabled: agentChatEnabled } = useAgentChatEnabled();
  const { enabled: coordinatorWorkspaceEnabled, userId } = useCoordinatorWorkspaceEnabled();
  const inboxBadge = useInboxBadge(coordinatorWorkspaceEnabled ? null : selectedCompanyId);
  const { enabled: combinedInboxTasksEnabled } = useCombinedInboxTasksEnabled();
  const attentionCount = useCoordinatorAttentionCount(selectedCompanyId, coordinatorWorkspaceEnabled);
  // Home is the company home (Responsibilities when that experiment is on).
  // Coordinator has no Home tab; it gains one only while Responsibilities is home.
  const { path: homePath } = useCompanyHomePath();
  const { enabled: responsibilitiesHome } = useResponsibilitiesEnabled();

  // PAP-670: with both flags off the bar is the original Home · Tasks · + ·
  // Agents · Inbox. Agent Chat adds Chat in the second slot (Home · Chat · + ·
  // Tasks · Agents). Combined Inbox + Task List drops Inbox as a destination —
  // it is a view inside Tasks, so its unread badge rides on Tasks. The grid
  // tracks the live count, so the bar stays evenly divided in every mix.
  const upstreamItems = useMemo<MobileNavItem[]>(
    () => coordinatorWorkspaceEnabled ? [
      ...(responsibilitiesHome
        ? [{ type: "link", id: "home", to: homePath, label: T("components.MobileBottomNav.home"), icon: House } as MobileNavItem]
        : []),
      { type: "link", id: "chat", to: "/chats", label: T("components.MobileBottomNav.chat"), icon: MessageCircle },
      { type: "link", id: "tasks", to: "/issues", label: T("components.MobileBottomNav.tasks"), icon: CircleCheck },
      { type: "link", id: "decisions", to: "/decisions", label: T("components.MobileBottomNav.inbox"), icon: Inbox, badge: attentionCount, slot: "decisions" },
      { type: "action", id: "new-task", label: T("components.MobileBottomNav.newTask"), icon: SquarePen, onClick: () => openNewIssue() },
    ] : !agentChatEnabled && !combinedInboxTasksEnabled ? [
      { type: "link", id: "home", to: homePath, label: T("components.MobileBottomNav.home"), icon: House },
      { type: "link", id: "tasks", to: "/issues", label: T("components.MobileBottomNav.tasks"), icon: CircleCheck },
      { type: "action", id: "new-task", label: T("components.MobileBottomNav.newTask2"), icon: SquarePen, onClick: () => openNewIssue() },
      { type: "link", id: "agents", to: "/agents/all", label: T("components.MobileBottomNav.agents"), icon: Users },
      {
        type: "link",
        id: "inbox",
        to: "/inbox",
        label: T("components.MobileBottomNav.inbox"),
        icon: Inbox,
        badge: inboxBadge.inbox,
      },
    ] : [
      { type: "link", id: "home", to: homePath, label: T("components.MobileBottomNav.home"), icon: House },
      ...(agentChatEnabled
        ? [{ type: "link", id: "chat", to: "/chats", label: T("components.MobileBottomNav.chat"), icon: MessageCircle } as MobileNavItem]
        : []),
      { type: "action", id: "new-task", label: T("components.MobileBottomNav.newTask2"), icon: SquarePen, onClick: () => openNewIssue() },
      {
        type: "link",
        id: "tasks",
        to: "/issues",
        label: T("components.MobileBottomNav.tasks"),
        icon: CircleCheck,
        badge: combinedInboxTasksEnabled ? inboxBadge.inbox : undefined,
      },
      { type: "link", id: "agents", to: "/agents/all", label: T("components.MobileBottomNav.agents"), icon: Users },
      ...(!combinedInboxTasksEnabled
        ? [{ type: "link", id: "inbox", to: "/inbox", label: T("components.MobileBottomNav.inbox"), icon: Inbox, badge: inboxBadge.inbox } as MobileNavItem]
        : []),
    ],
    [openNewIssue, inboxBadge.inbox, agentChatEnabled, combinedInboxTasksEnabled, coordinatorWorkspaceEnabled, attentionCount, homePath, responsibilitiesHome],
  );

  // Microvac: an instance layout (bottom bar plugin) picks the entries among
  // the upstream destinations and the ones page plugins add. Without one the
  // upstream bar above shows unchanged.
  const layout = useBottomBarLayout();
  const items = useMemo<MobileNavItem[]>(() => {
    if (!layout.ids) return upstreamItems;
    const catalog = new Map<string, MobileNavItem>([
      ["home", { type: "link", id: "home", to: homePath, label: T("components.MobileBottomNav.home"), icon: House }],
      ["chat", { type: "link", id: "chat", to: "/chats", label: T("components.MobileBottomNav.chat"), icon: MessageCircle }],
      ["new-task", { type: "action", id: "new-task", label: T("components.MobileBottomNav.newTask2"), icon: SquarePen, onClick: () => openNewIssue() }],
      ["tasks", { type: "link", id: "tasks", to: "/issues", label: T("components.MobileBottomNav.tasks"), icon: CircleCheck, badge: combinedInboxTasksEnabled ? inboxBadge.inbox : undefined }],
      ["agents", { type: "link", id: "agents", to: "/agents/all", label: T("components.MobileBottomNav.agents"), icon: Users }],
      ["inbox", { type: "link", id: "inbox", to: "/inbox", label: T("components.MobileBottomNav.inbox"), icon: Inbox, badge: inboxBadge.inbox }],
      ["decisions", { type: "link", id: "decisions", to: "/decisions", label: T("components.MobileBottomNav.decisions"), icon: ListChecks, badge: attentionCount, slot: "decisions" }],
    ]);
    for (const entry of layout.entries) {
      catalog.set(entry.id, { type: "link", id: entry.id, to: entry.to, label: entry.label, icon: entry.icon as typeof House, slot: entry.slot, useBadge: entry.useBadge });
    }
    return arrangeBottomBar(layout.ids, catalog, upstreamItems);
  }, [layout, upstreamItems, homePath, openNewIssue, combinedInboxTasksEnabled, inboxBadge.inbox, attentionCount]);

  // Microvac (MON-1202): a personal order/hidden-set, when the account set
  // one, further reorders and filters the entries above. Falls back to the
  // unfiltered bar rather than rendering empty if hiding would clear it.
  const baseIds = useMemo(() => items.map((item, index) => item.id ?? `item-${index}`), [items]);
  const bottomBarOrder = useBottomBarOrder(userId, baseIds);
  const hiddenBottomBar = useHiddenBottomBar(userId);
  const itemsById = useMemo(() => new Map(items.map((item, index) => [item.id ?? `item-${index}`, item])), [items]);
  const personalizedItems = useMemo<MobileNavItem[]>(() => {
    const visible = bottomBarOrder.order
      .filter((id) => !hiddenBottomBar.hidden.has(id))
      .flatMap((id) => (itemsById.has(id) ? [itemsById.get(id)!] : []));
    return visible.length > 0 ? visible : items;
  }, [bottomBarOrder.order, hiddenBottomBar.hidden, itemsById, items]);

  return (
    <nav
      className={cn(
        "mobile-bottom-nav fixed bottom-0 left-0 right-0 z-30 bg-muted md:hidden pb-(--sz-safe-bottom)",
      )}
      data-visible={visible}
      inert={!visible}
      aria-label={T("components.MobileBottomNav.mobileNavigation")}
    >
      <div
        className="grid h-16 px-1"
        style={{ gridTemplateColumns: `repeat(${personalizedItems.length}, minmax(0, 1fr))` }}
      >
        {personalizedItems.map((item) => {
          if (item.type === "action") {
            const Icon = item.icon;
            const active = /\/issues\/new(?:\/|$)/.test(location.pathname);
            return (
              <button
                key={item.id ?? item.label}
                type="button"
                onClick={item.onClick}
                className={cn(
                  "relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-md text-(length:--text-nano) font-medium transition-colors",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-(--sz-18px) w-(--sz-18px)" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          }

          const Icon = item.icon;
          return (
            <NavLink
              key={item.id ?? item.label}
              to={item.to}
              state={SIDEBAR_SCROLL_RESET_STATE}
              className={({ isActive }) =>
                cn(
                  "relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-md text-(length:--text-nano) font-medium transition-colors",
                  isActive
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span className="relative inline-flex items-center justify-center">
                    <Icon className={cn("h-(--sz-18px) w-(--sz-18px)", isActive && "stroke-(length:--sw-2_3)")} />
                    {item.slot ? (
                      <PageCount slot={item.slot} fallback={item.badge ?? 0} companyId={selectedCompanyId}>
                        {(count) => <MobileNavBadge count={count} />}
                      </PageCount>
                    ) : item.useBadge ? (
                      <PluginNavBadge useBadge={item.useBadge} companyId={selectedCompanyId} />
                    ) : (
                      <MobileNavBadge count={item.badge} />
                    )}
                  </span>
                  <span className="truncate">{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
