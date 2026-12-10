import type { Project } from "@paperclipai/shared";
import { t } from "@/i18n";
import { formatDate } from "@/lib/utils";
import { manualPauseState } from "./state";

/** Sidebar badge of a manually paused or snoozed project (ADR 0030). */
export function ProjectPauseSidebarMarker({ project }: { project: Pick<Project, "pausedAt" | "pauseReason" | "resumeAt" | "pauseNote"> }) {
  const state = manualPauseState(project);
  if (!state) return null;
  const label = state.kind === "snoozed"
    ? t("microvac.projectPause.badgeSnoozed", { date: formatDate(state.resumeAt) })
    : t("microvac.projectPause.badgePaused");
  return (
    <span
      title={state.note ? `${label} — ${state.note}` : label}
      data-project-pause={state.kind}
      className="ml-auto max-w-[60%] shrink truncate rounded-full bg-muted px-1.5 py-0.5 text-(length:--text-micro) font-medium leading-none text-muted-foreground"
    >
      {label}
    </span>
  );
}
