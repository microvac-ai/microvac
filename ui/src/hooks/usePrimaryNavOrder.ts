import { t as T } from "@/i18n";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

const UPDATED = "paperclip:primary-nav-order-updated";
const EMPTY = "[]";

function read(key: string | null) {
  try { return key ? localStorage.getItem(key) ?? EMPTY : EMPTY; }
  catch { return EMPTY; }
}

function parse(value: string): string[] {
  try {
    const entries: unknown = JSON.parse(value);
    return Array.isArray(entries) ? entries.filter((entry): entry is string => typeof entry === "string") : [];
  } catch { return []; }
}

/**
 * Personal browser preference for the order of the sidebar's primary
 * (always-on) navigation rows — Dashboard, Chat, Tasks, Inbox, Blocked.
 * Stores route keys, never work data. Unlike `usePinnedNavigation`, every
 * known id is always present: this controls order only, never visibility.
 */
export function usePrimaryNavOrder(userId: string | null | undefined, defaultOrder: readonly string[], namespace = "coordinator") {
  const key = userId ? `paperclip.${namespace}.primary-nav-order.v1:${encodeURIComponent(userId)}` : null;
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) notify(); };
    const updated = (event: Event) => { if ((event as CustomEvent<string>).detail === key) notify(); };
    window.addEventListener("storage", storage);
    window.addEventListener(UPDATED, updated);
    return () => { window.removeEventListener("storage", storage); window.removeEventListener(UPDATED, updated); };
  }, [key]);
  const snapshot = useSyncExternalStore(subscribe, () => read(key), () => EMPTY);
  const stored = useMemo(() => parse(snapshot), [snapshot]);

  const order = useMemo(() => {
    const known = new Set(defaultOrder);
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const id of stored) {
      if (known.has(id) && !seen.has(id)) { ordered.push(id); seen.add(id); }
    }
    for (const id of defaultOrder) {
      if (!seen.has(id)) { ordered.push(id); seen.add(id); }
    }
    return ordered;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- defaultOrder is a stable module-level constant at every call site.
  }, [stored]);

  function reorder(nextOrder: readonly string[]) {
    if (!key) return;
    const known = new Set(defaultOrder);
    const deduped = [...new Set(nextOrder)].filter(id => known.has(id));
    for (const id of defaultOrder) if (!deduped.includes(id)) deduped.push(id);
    try {
      localStorage.setItem(key, JSON.stringify(deduped));
      setFailure(null);
      window.dispatchEvent(new CustomEvent(UPDATED, { detail: key }));
    } catch {
      setFailure({ key, message: T("hooks.usePrimaryNavOrder.couldnTSaveThe") });
    }
  }

  function reset() {
    if (!key) return;
    try {
      localStorage.removeItem(key);
      setFailure(null);
      window.dispatchEvent(new CustomEvent(UPDATED, { detail: key }));
    } catch {
      setFailure({ key, message: T("hooks.usePrimaryNavOrder.couldnTResetThe") });
    }
  }

  return { order, reorder, reset, canCustomize: !!key, error: failure?.key === key ? failure.message : null };
}
