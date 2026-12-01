import { Fragment, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Context } from "@deepseek-ai/cordis";
import { PLUGIN_UI_SLOT_TYPES, type PluginUiSlotType } from "@paperclipai/shared";

/**
 * Paperclip's slot outlets as `dsh-client-ui-slots` slots. The slot registry
 * of the browser kernel is the only one: this plugin occupies its `root` slot
 * and declares one `list` slot per Paperclip slot type (`paperclip.<type>`).
 * Paperclip renders its pages in its own React root, so each mounted
 * `PluginSlotOutlet` publishes a host element here and the root occupant
 * renders the matching slot into it through a portal.
 */

/** The `dsh-client-ui-slots` key of a Paperclip slot type. */
export function paperclipSlotKey(slotType: PluginUiSlotType): string {
  return `paperclip.${slotType}`;
}

/** Owner props a client plugin component receives in a Paperclip slot. */
export interface PaperclipSlotOwner {
  context: unknown;
}

export interface PaperclipRootProps {
  renderSlot(key: string, owner: PaperclipSlotOwner): ReactNode;
}

interface OutletHost {
  id: number;
  slotTypes: readonly PluginUiSlotType[];
  context: unknown;
  element: HTMLElement;
}

let nextHostId = 0;
let hosts: readonly OutletHost[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly OutletHost[]): void {
  hosts = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): readonly OutletHost[] {
  return hosts;
}

export interface KernelSlotHostProps {
  slotTypes: readonly PluginUiSlotType[];
  context: unknown;
  className?: string;
}

/** Where a Paperclip outlet shows what client plugins put in its slot types. */
export function KernelSlotHost({ slotTypes, context, className }: KernelSlotHostProps) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [id] = useState(() => ++nextHostId);
  // Callers pass slotTypes as fresh arrays: rebuild the list from its content
  // so the host is only republished when the slot types really change.
  const slotTypesKey = slotTypes.join("\n");
  const stableSlotTypes = useMemo(
    () => (slotTypesKey === "" ? [] : (slotTypesKey.split("\n") as PluginUiSlotType[])),
    [slotTypesKey],
  );
  useLayoutEffect(() => {
    if (element === null) return;
    const host: OutletHost = { id, slotTypes: stableSlotTypes, context, element };
    publish([...hosts.filter((entry) => entry.id !== id), host]);
    return () => publish(hosts.filter((entry) => entry !== host));
  }, [element, id, stableSlotTypes, context]);
  return <div ref={setElement} className={className} style={className ? undefined : { display: "contents" }} />;
}

function PaperclipRoot({ renderSlot }: PaperclipRootProps) {
  const mounted = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <>
      {mounted.map((host) =>
        createPortal(
          host.slotTypes.map((slotType) => (
            <Fragment key={slotType}>{renderSlot(paperclipSlotKey(slotType), { context: host.context })}</Fragment>
          )),
          host.element,
          String(host.id),
        ),
      )}
    </>
  );
}

interface Observable<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

interface StandardSourceBinding {
  key: string | undefined;
  hooks: Record<string, never>;
  keyedHooks: Record<string, never>;
  props: Record<string, never>;
}

interface SlotScopeAdapter {
  current: Observable<StandardSourceBinding>;
  bindingSource(target: unknown): Observable<StandardSourceBinding>;
}

interface SlotsService {
  register(
    options: { name: string; children: Record<string, { kind: "list"; scope: "root" }> },
    component: (props: PaperclipRootProps) => ReactNode,
  ): () => void;
  installScope(scope: "session", adapter: SlotScopeAdapter): void;
}

/**
 * The slot renderer always renders `root` inside the `session-maybe` scope,
 * which resolves through the `session` scope adapter. Paperclip pages keep
 * their own state, so the browser kernel has no session: the adapter always
 * yields the absent binding.
 */
const NO_SESSION: Observable<StandardSourceBinding> = {
  getSnapshot: (() => {
    const binding: StandardSourceBinding = Object.freeze({ key: undefined, hooks: {}, keyedHooks: {}, props: {} });
    return () => binding;
  })(),
  subscribe: () => () => {},
};

const noSessionScope: SlotScopeAdapter = {
  current: NO_SESSION,
  bindingSource: () => NO_SESSION,
};

export const PaperclipSlotsPlugin = {
  name: "microvac-paperclip-slots",
  inject: ["slots"],
  apply(ctx: Context) {
    const children = Object.fromEntries(
      PLUGIN_UI_SLOT_TYPES.map((slotType) => [paperclipSlotKey(slotType), { kind: "list", scope: "root" } as const]),
    );
    const slots = ctx.get("slots") as SlotsService;
    slots.installScope("session", noSessionScope);
    ctx.effect(
      () => slots.register({ name: "root", children }, PaperclipRoot),
      "microvac: Paperclip slots in the root slot",
    );
  },
};
