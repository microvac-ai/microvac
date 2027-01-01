import { Context, Service } from "@deepseek-ai/cordis";
import type { ComponentType } from "react";

/**
 * Page slots (ADR 0009): a route shows the component of the page plugin that
 * occupies its slot, rendered inside the host React tree (router, query
 * client, company context), or the upstream page when no plugin does.
 *
 * Client plugins inject `pages` and call `ctx.pages.provide(slot, occupant)`;
 * the occupant is removed with the plugin. A slot shows one occupant: the
 * latest provider, and the previous one again when it leaves. Choosing which
 * plugin occupies a slot is a setting (enabling one disables the other).
 */

/**
 * Slots the host reads: route pages (`decisions`, `blocked`, `sales`) and components
 * placed inside upstream pages (`interaction-card`, the card of an agent
 * interaction, in the issue thread and on the Decisions page). Plugins may
 * provide others; nothing shows them yet.
 */
export type PageSlotName =
  | "dashboard"
  | "home"
  | "home-all-companies"
  | "decisions"
  | "blocked"
  | "sales"
  | "archify"
  | "floorplan"
  | "publications"
  | "planning"
  | "interaction-card"
  | (string & {});

export interface PageCountContext {
  /** The selected company, `null` while none is selected. */
  companyId: string | null;
  /**
   * Whether the host is in the « All companies » mode (ADR 0026): the count
   * should cover every accessible company instead of `companyId` alone.
   * Absent or `false` outside that mode.
   */
  allCompanies?: boolean;
}

/**
 * A navigation label: a string, or (Microvac UI 1.5) a function the host
 * calls at render so a plugin's label follows the UI language.
 */
export type NavigationLabel = string | (() => string);

/** The label to show now. */
export function resolveNavigationLabel(label: NavigationLabel): string {
  return typeof label === "function" ? label() : label;
}

/** The sidebar entry of a route page, shown while its plugin occupies the slot. */
export interface PageNavigation {
  label: NavigationLabel;
  icon: ComponentType<{ className?: string }>;
  /** Company-relative path, e.g. `/blocked`. */
  to: string;
}

export interface PageOccupant {
  /** The providing plugin, for diagnostics (e.g. its package name). */
  id: string;
  /**
   * The page, rendered inside the host React tree: with no props for a route
   * page, with the upstream component's props for a component slot. Typed
   * with `never` props so any slot's component fits; `<PageSlot>` gives them.
   */
  component: ComponentType<never>;
  /**
   * React hook giving the count the navigation shows for this page (sidebar
   * and bottom bar badges), so a badge always agrees with its page. Returns
   * `undefined` while unknown; the host then shows the upstream count.
   */
  useCount?: (context: PageCountContext) => number | undefined;
  /**
   * The sidebar entry of a route page the upstream sidebar does not list
   * (e.g. Blocked), with `useCount` as its badge. Hosts place it with
   * `<PageNavEntry>`; without it the page has no sidebar entry.
   */
  navigation?: PageNavigation;
}

type Listener = () => void;

const occupants = new Map<string, PageOccupant[]>();
const listeners = new Set<Listener>();
/** Plugins the selected company switched off (ADR 0044): their pages and entries do not show. */
let switchedOff: ReadonlySet<string> = new Set();

function notify() {
  for (const listener of [...listeners]) listener();
}

/** Subscribes to occupant changes (for `useSyncExternalStore`); returns the unsubscriber. */
export function subscribePageSlots(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Sets the plugins (package names) that are off for the selected company. */
export function setSwitchedOffPlugins(names: readonly string[]): void {
  if (names.length === switchedOff.size && names.every((name) => switchedOff.has(name))) return;
  switchedOff = new Set(names);
  notify();
}

/** The occupant a slot shows now, or `undefined` when the upstream page applies. */
export function pageOccupant(slot: PageSlotName): PageOccupant | undefined {
  return occupants.get(slot)?.findLast((occupant) => !switchedOff.has(occupant.id));
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    pages: PageRegistry;
  }
}

/** Kernel service behind the page slots. */
export class PageRegistry extends Service {
  constructor(ctx: Context) {
    super(ctx, "pages");
    ctx.effect(
      () => () => {
        occupants.clear();
        notify();
      },
      "microvac/pages",
    );
  }

  /** Makes `occupant` the page of `slot` while the calling plugin runs; returns a function that removes it. */
  provide(slot: PageSlotName, occupant: PageOccupant): () => void {
    if (typeof occupant?.component !== "function" && typeof occupant?.component !== "object") {
      throw new TypeError(`pages.provide("${slot}"): the occupant needs a component`);
    }
    const entry = { ...occupant };
    const dispose = this.ctx.effect(() => {
      const stack = occupants.get(slot) ?? [];
      stack.push(entry);
      occupants.set(slot, stack);
      notify();
      return () => {
        const current = occupants.get(slot);
        if (!current) return;
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
        if (current.length === 0) occupants.delete(slot);
        notify();
      };
    }, `pages/${slot}`);
    return () => void dispose();
  }
}
