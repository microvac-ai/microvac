import { Component, Suspense, useSyncExternalStore, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "@/i18n";
import { isKernelSettled, subscribeKernelReadiness } from "../kernel/readiness";
import {
  pageOccupant,
  resolveNavigationLabel,
  subscribePageSlots,
  type PageCountContext,
  type PageNavigation,
  type PageOccupant,
  type PageSlotName,
} from "./registry";

/**
 * Host side of the page slots (ADR 0009). Upstream routes call these through
 * one small hook each: `<PageSlot>` for the page a route shows, `<PageCount>`
 * for the count its navigation badge shows, `<PageNavEntry>` for the sidebar
 * entry of a page only a plugin lists.
 */

/** The occupant `slot` shows now; re-renders when plugins come and go. */
export function usePageOccupant(slot: PageSlotName): PageOccupant | undefined {
  return useSyncExternalStore(subscribePageSlots, () => pageOccupant(slot), () => undefined);
}

function useKernelSettled(): boolean {
  return useSyncExternalStore(subscribeKernelReadiness, isKernelSettled, () => true);
}

interface BoundaryProps {
  occupant: string;
  fallback: ReactNode;
  children: ReactNode;
}

/** Shows the upstream fallback instead of a page plugin that throws while rendering. */
class OccupantBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("microvac: page plugin failed; showing the upstream page", this.props.occupant, error, info.componentStack);
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export interface PageSlotProps {
  slot: PageSlotName;
  /** The upstream page: shown when no plugin occupies the slot, or when its page fails. */
  fallback: ReactNode;
  /** Props handed to the occupant (a component slot passes the upstream component's props). */
  props?: object;
}

/**
 * The page a route shows: the occupant's component, rendered in the host
 * React tree, else `fallback`. While the browser kernel is still starting
 * nothing is shown, so the upstream page does not flash before the plugin's.
 * The same holds while a lazy occupant loads: several routes pass a redirect as
 * `fallback`, and rendering it here would leave the page before it appears.
 */
export function PageSlot({ slot, fallback, props }: PageSlotProps) {
  const occupant = usePageOccupant(slot);
  const settled = useKernelSettled();
  if (occupant) {
    const Page = occupant.component as ComponentType<object>;
    return (
      <OccupantBoundary key={occupant.id} occupant={occupant.id} fallback={fallback}>
        <Suspense fallback={null}>
          <Page {...props} />
        </Suspense>
      </OccupantBoundary>
    );
  }
  return settled ? <>{fallback}</> : null;
}

export interface PageCountProps extends PageCountContext {
  slot: PageSlotName;
  /** The upstream count, used when the occupant gives none (or no plugin occupies the slot). */
  fallback: number;
  children: (count: number) => ReactNode;
}

function CountProbe({ useCount, fallback, companyId, allCompanies, children }: Omit<PageCountProps, "slot"> & { useCount: NonNullable<PageOccupant["useCount"]> }) {
  return <>{children(useCount({ companyId, allCompanies }) ?? fallback)}</>;
}

/**
 * The count hook point: renders `children` with the count of the page that
 * `slot` shows, so a navigation badge always matches its page. The probe is
 * keyed by occupant, so swapping plugins remounts it (a hook list never changes
 * within one component instance).
 */
export function PageCount({ slot, fallback, companyId, allCompanies, children }: PageCountProps) {
  const occupant = usePageOccupant(slot);
  if (!occupant?.useCount) return <>{children(fallback)}</>;
  return (
    <OccupantBoundary key={occupant.id} occupant={occupant.id} fallback={children(fallback)}>
      <CountProbe useCount={occupant.useCount} fallback={fallback} companyId={companyId} allCompanies={allCompanies}>
        {children}
      </CountProbe>
    </OccupantBoundary>
  );
}

export interface PageNavEntryProps extends PageCountContext {
  slot: PageSlotName;
  /** Renders the entry the occupant gives, with its page's count (0 when it gives none). */
  children: (navigation: PageNavigation & { label: string }, count: number) => ReactNode;
}

/**
 * The sidebar entry a page plugin gives for its slot (`navigation`), with the
 * page's count; nothing while no plugin, or one without an entry, occupies it.
 */
export function PageNavEntry({ slot, companyId, allCompanies, children }: PageNavEntryProps) {
  // Re-renders on a language change, so a label function gives the new text.
  useTranslation();
  const navigation = usePageOccupant(slot)?.navigation;
  if (!navigation) return null;
  const entry = { ...navigation, label: resolveNavigationLabel(navigation.label) };
  return (
    <PageCount slot={slot} fallback={0} companyId={companyId} allCompanies={allCompanies}>
      {(count) => children(entry, count)}
    </PageCount>
  );
}
