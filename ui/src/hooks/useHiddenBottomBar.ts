import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

const UPDATED = "paperclip:hidden-bottom-bar-updated";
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
 * Personal browser preference for which mobile bottom bar entries a person
 * has chosen to hide (MON-1202, `docs/microvac/decisions.md`, "Bottom
 * bar"). Hiding is presentation-only: it never removes the route, so a
 * hidden entry stays reachable by its URL and can be brought back from
 * Settings at any time. `MobileBottomNav` falls back to the full bar if
 * hiding would leave it empty.
 */
export function useHiddenBottomBar(userId: string | null | undefined) {
  const key = userId ? `paperclip.coordinator.hidden-bottom-bar.v1:${encodeURIComponent(userId)}` : null;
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
      setFailure({ key, message: "Couldn’t save hidden bottom bar entries. Allow browser storage and try again." });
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
      setFailure({ key, message: "Couldn’t reset hidden bottom bar entries. Allow browser storage and try again." });
    }
  }

  return { hidden, toggle, reset, canHide: !!key, error: failure?.key === key ? failure.message : null };
}
