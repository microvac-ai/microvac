import { useMemo } from "react";
import { MICROVAC_TASK_MODE_TAB_SLOT, type TaskModeTabContext } from "@paperclipai/shared";
import type { SidePanelTabRecord } from "@/components/side-panel";
import { useActiveCompanyPrefix, useNavigate } from "@/lib/router";
import type { TaskSidePanelTabPayload } from "@/lib/task-side-panel-state";
import { MicrovacSlotHost } from "../kernel/paperclip-slots";
import { usePluginTaskModes } from "./store";

/**
 * The tab a plugin task mode adds to its tasks' page (ADR 0018), for example
 * Wayfinder's Map. The mode declares the tab (`tab` in its definition); a
 * client plugin fills the `microvac.task-mode-tab` slot. The task side panel
 * offers it in its launcher and renders it (hook point in `TaskSidePanel`).
 */
export const TASK_MODE_TAB_VALUE = "mode-tab";

export function taskPanelModeTab(label: string): SidePanelTabRecord<TaskSidePanelTabPayload> {
  return { id: TASK_MODE_TAB_VALUE, type: "mode-tab", label, closable: true, contentMode: "padded", payload: { kind: "mode-tab" } };
}

export function useTaskModeTab(
  companyId: string | null | undefined,
  workMode: string | null | undefined,
): { value: string; label: string } | null {
  const modes = usePluginTaskModes(companyId);
  const tab = workMode ? modes.find((mode) => mode.id === workMode)?.tab : null;
  return tab ? { value: TASK_MODE_TAB_VALUE, label: tab.label } : null;
}

export function TaskModeTabPanel({
  companyId,
  issueId,
  identifier,
  workMode,
  className,
}: {
  companyId: string;
  issueId: string;
  identifier: string | null;
  workMode: string;
  className?: string;
}) {
  // Router hooks are not bridged into slot portals: hand the occupant navigation.
  const navigate = useNavigate();
  const prefix = useActiveCompanyPrefix();
  const context = useMemo<TaskModeTabContext>(
    () => ({
      companyId,
      issueId,
      identifier,
      workMode,
      taskHref: (ref) => `${prefix ? `/${prefix}` : ""}/issues/${encodeURIComponent(ref)}`,
      openTask: (ref) => navigate(`/issues/${encodeURIComponent(ref)}`),
    }),
    [companyId, issueId, identifier, workMode, navigate, prefix],
  );
  return <MicrovacSlotHost slotKey={MICROVAC_TASK_MODE_TAB_SLOT} context={context} className={className} />;
}
