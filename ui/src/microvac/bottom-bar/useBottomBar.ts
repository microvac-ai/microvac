import { useMemo, useSyncExternalStore } from "react";
import {
  bottomBarSnapshot,
  parseBottomBarLayout,
  subscribeBottomBar,
  type BottomBarEntry,
  type BottomBarLayoutSource,
} from "./registry";

const noLayout: BottomBarLayoutSource = { get: () => undefined };
const ignore = () => () => {};

export interface BottomBarLayout {
  /** Ordered entry ids, `undefined` for the upstream bar. */
  ids: string[] | undefined;
  /** Entries page plugins added. */
  entries: readonly BottomBarEntry[];
}

/** The bottom bar registry state, re-rendering when a plugin or the instance layout changes. */
export function useBottomBarLayout(): BottomBarLayout {
  const { entries, layout } = useSyncExternalStore(subscribeBottomBar, bottomBarSnapshot, bottomBarSnapshot);
  const source = layout ?? noLayout;
  const subscribe = useMemo(() => (source.subscribe ? source.subscribe.bind(source) : ignore), [source]);
  const value = useSyncExternalStore(subscribe, () => source.get(), () => source.get());
  const key = typeof value === "string" ? value : JSON.stringify(value ?? null);
  // `key` is the value's identity: a synced list is a new array on each change.
  const ids = useMemo(() => parseBottomBarLayout(value), [key]);
  return useMemo(() => ({ ids, entries }), [ids, entries]);
}
