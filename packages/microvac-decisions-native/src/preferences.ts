import { useCallback, useState } from "react";

/**
 * Choices the native Decisions page remembers in this browser (V1 of
 * `docs/microvac/decisions.md`; instance and user defaults come later).
 */
export const GROUPING_STORAGE_KEY = "microvac.decisions.grouping";
export const SORT_STORAGE_KEY = "microvac.decisions.sort";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredChoice<T extends string>(key: string, choices: readonly T[], fallback: T): T {
  const value = storage()?.getItem(key);
  return value && (choices as readonly string[]).includes(value) ? (value as T) : fallback;
}

export function writeStoredChoice(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // Private mode or a full quota: the choice lasts for this page only.
  }
}

/** A choice read from, and written back to, the browser's storage. */
export function useStoredChoice<T extends string>(key: string, choices: readonly T[], fallback: T): [T, (next: T) => void] {
  const [value, setValue] = useState<T>(() => readStoredChoice(key, choices, fallback));
  const update = useCallback((next: T) => {
    setValue(next);
    writeStoredChoice(key, next);
  }, [key]);
  return [value, update];
}
