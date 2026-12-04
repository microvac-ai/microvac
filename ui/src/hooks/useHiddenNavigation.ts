import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

const UPDATED = "paperclip:hidden-navigation-updated";
const EMPTY = "[]";

function read(key: string | null) {
  try { return key ? localStorage.getItem(key) ?? EMPTY : EMPTY; }
  catch { return EMPTY; }
}

function parse(value: string): string[] {
  try {
    const entries: unknown = JSON.parse(value);
    return Array.isArray(entries) ? [...new Set(entries.filter((entry): entry is string => typeof entry === "string"))] : [];
  } catch { return []; }
}

/**
 * Personal browser preference for which left-menu entries (primary rows and
 * "more" pages) a person has chosen to hide. Hiding is presentation-only: it
 * never removes the route, so a hidden entry stays reachable by its URL and
 * can be brought back from Settings at any time.
 */
export function useHiddenNavigation(userId: string | null | undefined) {
  const key = userId ? `paperclip.coordinator.hidden-nav.v1:${encodeURIComponent(userId)}` : null;
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    const storage = (event: StorageEvent) => { if (event.key === key || event.key === null) notify(); };
    const updated = (event: Event) => { if ((event as CustomEvent<string>).detail === key) notify(); };
    window.addEventListener("storage", storage);
    window.addEventListener(UPDATED, updated);
    return () => { window.removeEventListener("storage", storage); window.removeEventListener(UPDATED, updated); };
  }, [key]);
  const snapshot = useSyncExternalStore(subscribe, () => read(key), () => EMPTY);
  const hiddenList = useMemo(() => parse(snapshot), [snapshot]);
  const hidden = useMemo(() => new Set(hiddenList), [hiddenList]);

  function save(next: string[]) {
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setFailure(null);
      window.dispatchEvent(new CustomEvent(UPDATED, { detail: key }));
    } catch {
      setFailure({ key, message: "Couldn’t save hidden menu items. Allow browser storage and try again." });
    }
  }

  function toggle(id: string) {
    if (!key) return;
    const current = parse(read(key));
    save(current.includes(id) ? current.filter(entry => entry !== id) : [...current, id]);
  }

  function reset() {
    if (!key) return;
    try {
      localStorage.removeItem(key);
      setFailure(null);
      window.dispatchEvent(new CustomEvent(UPDATED, { detail: key }));
    } catch {
      setFailure({ key, message: "Couldn’t reset hidden menu items. Allow browser storage and try again." });
    }
  }

  return { hidden, toggle, reset, canHide: !!key, error: failure?.key === key ? failure.message : null };
}
