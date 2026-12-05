import { t as T } from "@/i18n";
import type { ToolCatalogEntry } from "@paperclipai/shared";

export type ActionPermissionSummary = {
  allowedCount: number;
  askFirstCount: number;
  offCount: number;
};

export function summarizeActionPermissions(
  entries: ToolCatalogEntry[],
  enabledIds: Set<string>,
  askFirstIds: Set<string>,
): ActionPermissionSummary {
  let allowedCount = 0;
  let askFirstCount = 0;
  let offCount = 0;

  for (const entry of entries) {
    if (!enabledIds.has(entry.id)) {
      offCount += 1;
    } else if (askFirstIds.has(entry.id)) {
      askFirstCount += 1;
    } else {
      allowedCount += 1;
    }
  }

  return { allowedCount, askFirstCount, offCount };
}

function summaryCount(label: string, count: number): string {
  return `${label} ${count}${count === 1 ? " action" : ""}`;
}

export function formatActionPermissionSummary(summary: ActionPermissionSummary): string {
  return [
    summaryCount(T("pages.apps.appDetail.actionPermissionSummary.allowedFor"), summary.allowedCount),
    summaryCount(T("pages.apps.appDetail.actionPermissionSummary.askFirstFor"), summary.askFirstCount),
    summaryCount(T("pages.apps.appDetail.actionPermissionSummary.offFor"), summary.offCount),
  ].join(" · ");
}
