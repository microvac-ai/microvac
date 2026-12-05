import { Context, Service } from "@deepseek-ai/cordis";
import type { ComponentType } from "react";
import type { NavigationLabel, PageCountContext, PageSlotName } from "../pages/registry";

/**
 * Mobile bottom bar registry (`docs/microvac/decisions.md`, "Bottom bar").
 * The host registers the upstream destinations; page plugins add theirs; an
 * instance layout, when a plugin sets one, picks which entries show and in
 * what order. Without a layout the upstream bar shows unchanged.
 */

/** A destination a plugin adds to the bottom bar. */
export interface BottomBarEntry {
  /** Id the layout lists, e.g. `blocked`. */
  id: string;
  /** A string, or (Microvac UI 1.5) a function called at render so it follows the UI language. */
  label: NavigationLabel;
  icon: ComponentType<{ className?: string }>;
  /** Company-relative path, e.g. `/blocked`. */
  to: string;
  /** Page slot whose active plugin gives the badge count. */
  slot?: PageSlotName;
  /** Badge count hook, when the entry has no page slot. */
  useBadge?: (context: PageCountContext) => number | undefined;
}

/** Ordered entry ids; a synced plugin config reference fits it as is. */
export interface BottomBarLayoutSource {
  get(): readonly string[] | string | undefined;
  subscribe?(listener: () => void): () => void;
}

interface Contribution<T> {
  value: T;
  order: number;
}

let entries: Contribution<BottomBarEntry>[] = [];
let layouts: Contribution<BottomBarLayoutSource>[] = [];
let sequence = 0;
let snapshot: BottomBarSnapshot = { entries: [], layout: undefined };
const listeners = new Set<() => void>();

export interface BottomBarSnapshot {
  /** Plugin entries; for one id, the latest provider wins. */
  entries: readonly BottomBarEntry[];
  /** The latest layout source, `undefined` for the upstream bar. */
  layout: BottomBarLayoutSource | undefined;
}

function publish() {
  const byId = new Map<string, BottomBarEntry>();
  for (const { value } of [...entries].sort((a, b) => a.order - b.order)) byId.set(value.id, value);
  const latest = [...layouts].sort((a, b) => b.order - a.order)[0];
  snapshot = { entries: [...byId.values()], layout: latest?.value };
  for (const listener of [...listeners]) listener();
}

function contribute<T>(list: () => Contribution<T>[], set: (next: Contribution<T>[]) => void, value: T): () => void {
  const row = { value, order: ++sequence };
  set([...list(), row]);
  publish();
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    set(list().filter((item) => item !== row));
    publish();
  };
}

export function bottomBarSnapshot(): BottomBarSnapshot {
  return snapshot;
}

export function subscribeBottomBar(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Reads a layout value: an id list, or the ids separated by commas or spaces
 * (the plugin settings form edits a text field). Duplicates keep their first
 * place; an empty list means no layout.
 */
export function parseBottomBarLayout(value: readonly string[] | string | undefined): string[] | undefined {
  const raw = typeof value === "string" ? value.split(/[\s,]+/) : value ?? [];
  const ids = [...new Set(raw.map((id) => id.trim()).filter(Boolean))];
  return ids.length > 0 ? ids : undefined;
}

/**
 * Picks the bar from the layout: each id becomes its entry, unknown ids are
 * skipped. Without a layout, or when no id of it is known, `fallback` (the
 * upstream bar) is returned.
 */
export function arrangeBottomBar<T>(layout: readonly string[] | undefined, catalog: ReadonlyMap<string, T>, fallback: T[]): T[] {
  if (!layout) return fallback;
  const picked = layout.flatMap((id) => (catalog.has(id) ? [catalog.get(id)!] : []));
  return picked.length > 0 ? picked : fallback;
}

/** Browser kernel service `bottomBar`. Contributions leave with their plugin. */
export class BottomBarRegistry extends Service {
  constructor(ctx: Context) {
    super(ctx, "bottomBar");
    ctx.effect(
      () => () => {
        entries = [];
        layouts = [];
        publish();
      },
      "microvac/bottom-bar",
    );
  }

  /** Adds an entry the layout can list. */
  provide(entry: BottomBarEntry): () => void {
    if (!entry || typeof entry.id !== "string" || !entry.id) throw new TypeError("a bottom bar entry needs an id");
    if (typeof entry.to !== "string" || (typeof entry.label !== "string" && typeof entry.label !== "function") || !entry.icon) {
      throw new TypeError(`bottom bar entry ${entry.id} needs a label, an icon and a path`);
    }
    const dispose = this.ctx.effect(() => contribute(() => entries, (next) => (entries = next), entry), `bottom-bar/${entry.id}`);
    return () => void dispose();
  }

  /** Sets the instance layout; the latest source wins while its plugin runs. */
  arrange(source: BottomBarLayoutSource): () => void {
    if (!source || typeof source.get !== "function") throw new TypeError("a bottom bar layout needs a get() source");
    const dispose = this.ctx.effect(() => contribute(() => layouts, (next) => (layouts = next), source), "bottom-bar/layout");
    return () => void dispose();
  }
}

declare module "@deepseek-ai/cordis" {
  interface Context {
    bottomBar: BottomBarRegistry;
  }
}
