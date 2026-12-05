import { useEffect, useMemo, useSyncExternalStore } from "react";
import { isPluginTaskModeId, localizeTaskMode, type TaskModeListing } from "@paperclipai/shared";
import { api } from "@/api/client";
import { useTranslation } from "@/i18n";

/**
 * The task modes of each company (ADR 0018), fetched once per company and
 * shared by the new-task picker and the mode badges. A failed fetch leaves
 * the core modes only; badges then show a label made from the mode id.
 */

const modesByCompany = new Map<string, TaskModeListing[]>();
const loading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version += 1;
  for (const listener of listeners) listener();
}

export const taskModesApi = {
  list: (companyId: string) =>
    api.get<{ modes: TaskModeListing[] }>(`/microvac/task-modes/companies/${encodeURIComponent(companyId)}`),
};

export function loadTaskModes(companyId: string, fetcher = taskModesApi.list): Promise<void> {
  const pending = loading.get(companyId);
  if (pending) return pending;
  const next = fetcher(companyId)
    .then(({ modes }) => {
      modesByCompany.set(companyId, modes);
      notify();
    })
    .catch(() => {
      // Keep the core modes; a later mount retries.
      loading.delete(companyId);
    });
  loading.set(companyId, next);
  return next;
}

/** Store setter for tests and stories. */
export function setTaskModesForCompany(companyId: string, modes: TaskModeListing[]): void {
  modesByCompany.set(companyId, modes);
  loading.set(companyId, Promise.resolve());
  notify();
}

export function resetTaskModeStore(): void {
  modesByCompany.clear();
  loading.clear();
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The plugin modes a new task of the company can take, in the UI language when the plugin translates them. */
export function usePluginTaskModes(companyId: string | null | undefined): TaskModeListing[] {
  const current = useSyncExternalStore(subscribe, () => version, () => version);
  const { i18n } = useTranslation();
  const language = i18n.language;
  useEffect(() => {
    if (companyId) void loadTaskModes(companyId);
  }, [companyId]);
  return useMemo(() => {
    if (!companyId) return [];
    return (modesByCompany.get(companyId) ?? [])
      .filter((mode) => isPluginTaskModeId(mode.id))
      .map((mode) => localizeTaskMode(mode, language));
  }, [companyId, current, language]);
}

/** `wayfinder.grilling` → `Grilling`, when the plugin's label is unknown. */
export function fallbackTaskModeLabel(id: string): string {
  const name = id.slice(id.indexOf(".") + 1).replace(/[-_]+/g, " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export function useTaskModeLabel(companyId: string | null | undefined, id: string): string {
  const modes = usePluginTaskModes(companyId);
  return modes.find((mode) => mode.id === id)?.label ?? fallbackTaskModeLabel(id);
}
