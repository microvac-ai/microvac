import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { MicrovacUpdateRun, MicrovacUpdateStatus } from "@paperclipai/shared";
import { accessApi } from "@/api/access";
import { queryKeys } from "@/lib/queryKeys";
import { microvacUpdatesApi } from "./api";

export const CORE_UPDATES_QUERY_KEY = ["microvac", "core-updates"] as const;
/** Progress refresh while an update runs. The server restarts in the middle; the last status stays shown until it answers again. */
const LIVE_REFRESH_MS = 3_000;
const IDLE_REFRESH_MS = 15 * 60 * 1000;

export function isLiveRun(run: MicrovacUpdateRun | null | undefined): boolean {
  return run?.state === "draining" || run?.state === "drain_timeout" || run?.state === "running";
}

/** Instance admins only: whether the board user may see and run core updates. */
export function useIsInstanceAdmin(): boolean {
  const access = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    staleTime: 5 * 60 * 1000,
  });
  return access.data?.source === "local_implicit" || access.data?.isInstanceAdmin === true;
}

export function useCoreUpdates() {
  const isAdmin = useIsInstanceAdmin();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: CORE_UPDATES_QUERY_KEY,
    queryFn: () => microvacUpdatesApi.status(),
    enabled: isAdmin,
    refetchInterval: (current) => (isLiveRun(current.state.data?.run) ? LIVE_REFRESH_MS : IDLE_REFRESH_MS),
  });
  const store = (status: MicrovacUpdateStatus) => queryClient.setQueryData(CORE_UPDATES_QUERY_KEY, status);
  return { isAdmin, query, status: isAdmin ? query.data ?? null : null, store };
}

/** A notice is worth showing: a newer version, or an update that did not complete. */
export function needsAttention(status: MicrovacUpdateStatus | null): boolean {
  if (!status || status.installMode !== "managed") return false;
  if (status.updateAvailable) return true;
  const state = status.run?.state;
  return state === "failed" || state === "rolled_back" || state === "drain_timeout";
}

/** Sidebar badge props for the settings entries: one pending notice, or none. */
export function useCoreUpdateBadge(): { badge?: number; badgeTone?: "warning"; badgeLabel?: string } {
  const { status } = useCoreUpdates();
  return needsAttention(status) ? { badge: 1, badgeTone: "warning", badgeLabel: "core update notice" } : {};
}
