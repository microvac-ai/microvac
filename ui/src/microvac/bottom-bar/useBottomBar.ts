import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "@/i18n";
import { resolveNavigationLabel } from "../pages/registry";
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
  /** Entries page plugins added, labels resolved in the current UI language. */
  entries: readonly (BottomBarEntry & { label: string })[];
}

/** The bottom bar registry state, re-rendering when a plugin or the instance layout changes. */
export function useBottomBarLayout(): BottomBarLayout {
  const { i18n } = useTranslation();
  const { entries: provided, layout } = useSyncExternalStore(subscribeBottomBar, bottomBarSnapshot, bottomBarSnapshot);
  const source = layout ?? noLayout;
  const subscribe = useMemo(() => (source.subscribe ? source.subscribe.bind(source) : ignore), [source]);
  const value = useSyncExternalStore(subscribe, () => source.get(), () => source.get());
  const key = typeof value === "string" ? value : JSON.stringify(value ?? null);
  // `key` is the value's identity: a synced list is a new array on each change.
  const ids = useMemo(() => parseBottomBarLayout(value), [key]);
  const language = i18n.language;
  const entries = useMemo(
    () => provided.map((entry) => ({ ...entry, label: resolveNavigationLabel(entry.label) })),
    // `language`: a label function gives new text when the UI language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provided, language],
  );
  return useMemo(() => ({ ids, entries }), [ids, entries]);
}
